import { randomUUID } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import ffmpegPath from 'ffmpeg-static';
import { path as ffprobePath } from 'ffprobe-static';
import type { FfprobeData } from 'fluent-ffmpeg';
import ffmpeg from 'fluent-ffmpeg';
import sharp from 'sharp';

import { logger } from '@utils/logger.util';

import type { SelectedFrame } from './frame-selection';
import { DECODE_FPS, FRAME_SIZE, FrameSelector, MAX_FRAMES } from './frame-selection';
import { runProcess } from './run-process';

/** Frame cap of the `/parse-video` response; its callers upload frames to `/image`, which takes 10. */
const SCREENSHOT_LIMIT = 10;
const DECODE_TIMEOUT_MS = 45_000;
const PROBE_TIMEOUT_MS = 10_000;
const FRAME_BYTES = FRAME_SIZE * FRAME_SIZE * 3;

export interface FrameSelection {
  /** Raw rgb24 frames of FRAME_SIZE x FRAME_SIZE, in check order. */
  frames: SelectedFrame[];
  decoded: number;
  /** Seconds, measured from decoded frames. */
  duration: number;
  /** Frame budget the selection used. */
  budget: number;
  /** ffmpeg exited 0 without a timeout, abort or decode error. */
  complete: boolean;
}

export interface DecodeResult {
  complete: boolean;
}

interface VideoProbe {
  duration?: number;
  codec?: string;
}

/**
 * Service that helps to work with video content
 */
export class VideoService {
  readonly saveFolderPath = new URL('temp/', import.meta.url);

  /**
   * Ensures the temp folder exists before writing transient video artifacts.
   * @returns A promise that resolves when the temp folder is ready
   */
  async ensureSaveFolder(): Promise<void> {
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    await fsp.mkdir(this.saveFolderPath, { recursive: true });
  }

  /**
   * Builds a unique temp file name so concurrent or repeated requests never reuse stale files.
   * @param fileName - original logical file name
   * @returns A randomized safe file name for temp storage
   */
  buildTempFileName(fileName: string): string {
    const safeFileName = fileName.replaceAll(/[^a-zA-Z0-9._-]/g, '_') || 'video.tmp';

    return `${randomUUID()}-${safeFileName}`;
  }

  /**
   * Removes a temp file if it exists.
   * @param filePath - file to remove
   * @returns A promise that resolves when cleanup is complete
   */
  async removeTempFile(filePath: URL): Promise<void> {
    try {
      // eslint-disable-next-line security/detect-non-literal-fs-filename
      await fsp.unlink(filePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
  }

  /**
   * Create a `ffmpeg` command with specified `ffmpeg` and `ffprobe` binaries
   * @returns A configured fluent-ffmpeg command instance
   */
  spawnCommand() {
    if (!ffmpegPath || !ffprobePath) {
      throw new Error('No ffmpeg');
    }

    const command = ffmpeg();

    command.setFfmpegPath(ffmpegPath);
    command.setFfprobePath(ffprobePath);

    return command;
  }

  /**
   * Selects frames for `/parse-video` and encodes them as JPEG.
   * @param video - Video file bytes
   * @param filename - Logical file name, used for the temp file
   * @returns JPEG frames in check order, or an empty array
   */
  async extractFrames(video: Buffer, filename: string): Promise<Buffer[]> {
    try {
      const { frames } = await this.selectFrames(video, filename, () => SCREENSHOT_LIMIT);

      return await Promise.all(
        frames.map((frame) =>
          sharp(frame.pixels, { raw: { width: FRAME_SIZE, height: FRAME_SIZE, channels: 3 } })
            .jpeg()
            .toBuffer(),
        ),
      );
    } catch {
      return [];
    }
  }

  /**
   * Decodes the video once and selects frames by drift. Never trusts an external duration.
   * @param video - Video file bytes
   * @param filename - Logical file name, used for the temp file
   * @param getBudget - Returns the frame budget once decoding ends
   * @param signal - Stops ffprobe and ffmpeg when aborted
   * @returns Selected raw frames in check order
   */
  async selectFrames(
    video: Buffer,
    filename: string,
    getBudget: () => number = () => MAX_FRAMES,
    signal?: AbortSignal,
  ): Promise<FrameSelection> {
    await this.ensureSaveFolder();

    const videoFile = new URL(this.buildTempFileName(filename), this.saveFolderPath);

    // eslint-disable-next-line security/detect-non-literal-fs-filename
    await fsp.writeFile(videoFile, video);

    try {
      const { duration, codec } = await this.probeVideo(videoFile, signal);
      const selector = new FrameSelector({ duration });
      const { complete } = await this.decodeFrames(videoFile, codec === 'vp9', (frame) => selector.push(frame), signal);
      const budget = getBudget();

      return { frames: selector.result(budget), decoded: selector.decoded, duration: selector.measuredDuration, budget, complete };
    } finally {
      await this.removeTempFile(videoFile);
    }
  }

  /**
   * Reads container duration and video codec within 10 s. Returns empty fields when ffprobe fails or times out.
   * @param videoFile - Video file
   * @param signal - Stops ffprobe when aborted
   * @returns Duration in seconds and codec name
   */
  async probeVideo(videoFile: URL, signal?: AbortSignal): Promise<VideoProbe> {
    if (!ffprobePath) {
      return {};
    }

    const chunks: Buffer[] = [];
    const parameters = ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', fileURLToPath(videoFile)];

    const { code } = await runProcess(ffprobePath, parameters, {
      timeoutMs: PROBE_TIMEOUT_MS,
      signal,
      onStdout: (chunk) => chunks.push(chunk),
    });

    if (code !== 0) {
      return {};
    }

    try {
      const probe = JSON.parse(Buffer.concat(chunks).toString()) as FfprobeData;
      const stream = probe.streams.find((item) => item.codec_type === 'video');
      const duration = Number(probe.format.duration);

      return { duration: Number.isFinite(duration) && duration > 0 ? duration : undefined, codec: stream?.codec_name };
    } catch {
      return {};
    }
  }

  /**
   * Streams raw rgb24 frames (8 fps, 299x299) from one ffmpeg pass within 45 s. Keeps the frames decoded before an error.
   * @param videoFile - Video file
   * @param isVp9 - Decode with libvpx-vp9 and put transparency on white (video stickers)
   * @param onFrame - Receives each frame; the buffer is reused after the call
   * @param signal - Stops ffmpeg when aborted
   * @returns Whether the decode was complete
   */
  async decodeFrames(videoFile: URL, isVp9: boolean, onFrame: (frame: Buffer) => void, signal?: AbortSignal): Promise<DecodeResult> {
    if (!ffmpegPath) {
      throw new Error('No ffmpeg');
    }

    const scale = `fps=${DECODE_FPS},scale=${FRAME_SIZE}:${FRAME_SIZE}:flags=bilinear`;
    const filter = isVp9 ? `format=rgba,split[a][b];[a]drawbox=c=white:t=fill[bg];[bg][b]overlay=format=auto,format=rgb24,${scale}` : scale;
    const decoder = isVp9 ? ['-c:v', 'libvpx-vp9'] : [];
    const input = fileURLToPath(videoFile);
    const parameters = ['-v', 'error', '-threads', '1', '-filter_threads', '1', ...decoder, '-i', input, '-an', '-vf', filter];
    const pending = Buffer.alloc(FRAME_BYTES);
    let filled = 0;

    const result = await runProcess(ffmpegPath, [...parameters, '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], {
      timeoutMs: DECODE_TIMEOUT_MS,
      signal,
      onStdout: (chunk) => {
        let offset = 0;

        while (offset < chunk.length) {
          const length = Math.min(FRAME_BYTES - filled, chunk.length - offset);

          chunk.copy(pending, filled, offset, offset + length);
          filled += length;
          offset += length;

          if (filled === FRAME_BYTES) {
            onFrame(pending);
            filled = 0;
          }
        }
      },
    });

    const isComplete = result.code === 0 && !result.timedOut && !result.aborted && result.stderr.trim() === '';

    if (!isComplete && !result.aborted) {
      logger.warn(
        {
          reason: 'FFMPEG_DECODE',
          code: result.code,
          timedOut: result.timedOut,
          stderr: result.stderr.replaceAll(input, '<input>').replaceAll(path.basename(input), '<input>'),
        },
        'ffmpeg decode incomplete, keeping decoded frames',
      );
    }

    return { complete: isComplete };
  }

  /**
   * Returns video stats such as duration, width, height, and other meta
   * @param videoFile - video to get meta
   * @returns A promise resolving to an FfprobeData object with video metadata
   */
  getVideoProbe(videoFile: URL): Promise<FfprobeData> {
    const command = this.spawnCommand();

    return promisify<FfprobeData>((callback) => command.input(fileURLToPath(videoFile)).ffprobe(callback))();
  }

  /**
   * Convert a video into a round video note square video.
   * Resizes it to 512x512 with auto paddings.
   */
  async convertToVideoNote(videoFile: URL, fileName: never): Promise<Buffer>;

  async convertToVideoNote(videoFile: Buffer, fileName: string): Promise<Buffer>;

  async convertToVideoNote(videoFile: Buffer | URL, fileName: string): Promise<Buffer> {
    await this.ensureSaveFolder();

    let videoPath: URL;
    let shouldRemoveInputFile = false;

    if (videoFile instanceof URL) {
      /**
       * A regular file, just read it
       */
      videoPath = videoFile;
    } else {
      /**
       * Passed buffer, need to be saved and deleted after the operation
       */
      videoPath = new URL(this.buildTempFileName(`${fileName}.mp4`), this.saveFolderPath);
      shouldRemoveInputFile = true;
      // eslint-disable-next-line security/detect-non-literal-fs-filename
      await fsp.writeFile(videoPath, videoFile);
    }

    const outputVideoName = this.buildTempFileName(`${path.basename(fileURLToPath(videoPath))}-video-note.mp4`);
    const outputVideoPath = new URL(outputVideoName, this.saveFolderPath);

    const command = this.spawnCommand();

    try {
      await new Promise<void>((resolve, reject) => {
        command
          .input(fileURLToPath(videoPath))
          .size('512x?')
          .aspect('1:1')
          .autopad()
          .output(fileURLToPath(outputVideoPath))
          .on('end', () => {
            resolve();
          })
          .on('error', (error) => {
            reject(error);
          })
          .run();
      });

      // eslint-disable-next-line security/detect-non-literal-fs-filename
      return await fsp.readFile(outputVideoPath);
    } finally {
      if (shouldRemoveInputFile) {
        await this.removeTempFile(videoPath);
      }

      await this.removeTempFile(outputVideoPath);
    }
  }
}

export const videoService = new VideoService();
