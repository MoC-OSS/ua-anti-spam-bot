import fsp from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { ffmpegCommandMock, ffmpegFactoryMock } = vi.hoisted(() => {
  const commandMock = {
    aspect: vi.fn(),
    autopad: vi.fn(),
    ffprobe: vi.fn(),
    input: vi.fn(),
    on: vi.fn(),
    output: vi.fn(),
    run: vi.fn(),
    setFfmpegPath: vi.fn(),
    setFfprobePath: vi.fn(),
    size: vi.fn(),
  };

  return {
    ffmpegCommandMock: commandMock,
    ffmpegFactoryMock: vi.fn(() => commandMock),
  };
});

vi.mock('ffmpeg-static', () => ({
  default: '/usr/bin/ffmpeg',
}));

vi.mock('ffprobe-static', () => ({
  path: '/usr/bin/ffprobe',
}));

vi.mock('fluent-ffmpeg', () => ({
  default: ffmpegFactoryMock,
}));

const { VideoService } = await import('@video/video.service');

type VideoServiceInstance = InstanceType<typeof VideoService>;

describe('VideoService', () => {
  let service: VideoServiceInstance;

  beforeEach(() => {
    service = new VideoService();
    vi.restoreAllMocks();
    ffmpegFactoryMock.mockClear();
    ffmpegCommandMock.aspect.mockReturnThis();
    ffmpegCommandMock.autopad.mockReturnThis();
    ffmpegCommandMock.ffprobe.mockReset();
    ffmpegCommandMock.input.mockReturnThis();
    ffmpegCommandMock.on.mockReturnThis();
    ffmpegCommandMock.output.mockReturnThis();
    ffmpegCommandMock.run.mockReset();
    ffmpegCommandMock.setFfmpegPath.mockReset();
    ffmpegCommandMock.setFfprobePath.mockReset();
    ffmpegCommandMock.size.mockReturnThis();
  });

  describe('spawnCommand', () => {
    describe('positive cases', () => {
      it('configures ffmpeg and ffprobe paths on the command', () => {
        const command = service.spawnCommand();

        expect(command).toBe(ffmpegCommandMock);
        expect(ffmpegFactoryMock).toHaveBeenCalledOnce();
        expect(ffmpegCommandMock.setFfmpegPath).toHaveBeenCalledWith('/usr/bin/ffmpeg');
        expect(ffmpegCommandMock.setFfprobePath).toHaveBeenCalledWith('/usr/bin/ffprobe');
      });
    });
  });

  describe('getVideoProbe', () => {
    describe('positive cases', () => {
      it('resolves metadata from ffprobe', async () => {
        const probeData = {
          format: { duration: 10 },
        };

        ffmpegCommandMock.ffprobe.mockImplementation((callback: (error: undefined, data: typeof probeData) => void) => {
          callback(undefined, probeData);
        });

        const result = await service.getVideoProbe(new URL('probe.mp4', service.saveFolderPath));

        expect(result).toEqual(probeData);
        expect(ffmpegCommandMock.input).toHaveBeenCalled();
      });
    });
  });

  describe('buildTempFileName', () => {
    describe('positive cases', () => {
      it('sanitizes the file name and keeps it unique', () => {
        const temporaryFileName = service.buildTempFileName('clip name?.mp4');

        expect(temporaryFileName).not.toBe('clip name?.mp4');
        expect(temporaryFileName).toMatch(/clip_name_\.mp4$/);
      });
    });
  });

  describe('removeTempFile', () => {
    describe('negative cases', () => {
      it('ignores missing files during cleanup', async () => {
        vi.spyOn(fsp, 'unlink').mockRejectedValue(Object.assign(new Error('missing file'), { code: 'ENOENT' }));

        await expect(service.removeTempFile(new URL('missing.mp4', service.saveFolderPath))).resolves.toBeUndefined();
      });

      it('rethrows permission errors during cleanup', async () => {
        vi.spyOn(fsp, 'unlink').mockRejectedValue(Object.assign(new Error('permission denied'), { code: 'EACCES' }));

        await expect(service.removeTempFile(new URL('denied.mp4', service.saveFolderPath))).rejects.toThrow('permission denied');
      });
    });
  });

  describe('ensureSaveFolder', () => {
    describe('positive cases', () => {
      it('creates the temp folder recursively', async () => {
        const mkdirSpy = vi.spyOn(fsp, 'mkdir').mockResolvedValue(undefined as never);

        await service.ensureSaveFolder();

        expect(mkdirSpy).toHaveBeenCalledWith(service.saveFolderPath, { recursive: true });
      });
    });
  });

  describe('selectFrames', () => {
    it('writes a unique temp file, passes the codec and removes the file', async () => {
      const writeFileSpy = vi.spyOn(fsp, 'writeFile').mockResolvedValue();
      const unlinkSpy = vi.spyOn(fsp, 'unlink').mockResolvedValue();

      vi.spyOn(service, 'ensureSaveFolder').mockResolvedValue();
      vi.spyOn(service, 'probeVideo').mockResolvedValue({ duration: 2, codec: 'vp9' });

      const decodeSpy = vi.spyOn(service, 'decodeFrames').mockImplementation((_file, _isVp9, onFrame) => {
        onFrame(Buffer.alloc(299 * 299 * 3));

        return Promise.resolve({ complete: true });
      });

      const result = await service.selectFrames(Buffer.from('video'), 'clip.webm');
      const writtenFile = writeFileSpy.mock.calls[0]?.[0];

      expect(fileURLToPath(writtenFile as URL)).not.toMatch(/\/clip\.webm$/);
      expect(decodeSpy.mock.calls[0]?.[1]).toBe(true);
      expect(result).toMatchObject({ decoded: 1, duration: 0.125, budget: 32, complete: true });
      expect(result.frames).toHaveLength(1);
      expect(unlinkSpy).toHaveBeenCalledWith(writtenFile);
    });

    it('still decodes when ffprobe gives nothing and reports an incomplete decode', async () => {
      vi.spyOn(fsp, 'writeFile').mockResolvedValue();
      vi.spyOn(fsp, 'unlink').mockResolvedValue();
      vi.spyOn(service, 'ensureSaveFolder').mockResolvedValue();
      vi.spyOn(service, 'probeVideo').mockResolvedValue({});

      const decodeSpy = vi.spyOn(service, 'decodeFrames').mockResolvedValue({ complete: false });

      await expect(service.selectFrames(Buffer.from('video'), 'clip.mp4', () => 16)).resolves.toMatchObject({
        frames: [],
        decoded: 0,
        budget: 16,
        complete: false,
      });

      expect(decodeSpy.mock.calls[0]?.[1]).toBe(false);
    });
  });

  describe('probeVideo', () => {
    it('returns empty fields when ffprobe cannot run', async () => {
      await expect(service.probeVideo(new URL('probe.mp4', service.saveFolderPath))).resolves.toEqual({});
    });
  });

  describe('extractFrames', () => {
    it('caps more than 10 selected candidates at 10 JPEG frames', async () => {
      vi.spyOn(fsp, 'writeFile').mockResolvedValue();
      vi.spyOn(fsp, 'unlink').mockResolvedValue();
      vi.spyOn(service, 'ensureSaveFolder').mockResolvedValue();
      vi.spyOn(service, 'probeVideo').mockResolvedValue({ duration: 5 });

      // 40 frames at 8 fps that alternate black and white: a drift take every 0.25 s gives 20 candidates
      vi.spyOn(service, 'decodeFrames').mockImplementation((_file, _isVp9, onFrame) => {
        for (let index = 0; index < 40; index += 1) {
          onFrame(Buffer.alloc(299 * 299 * 3, index % 2 === 0 ? 0 : 255));
        }

        return Promise.resolve({ complete: true });
      });

      const selection = await service.selectFrames(Buffer.from('video'), 'clip.mp4', () => 100);
      const result = await service.extractFrames(Buffer.from('video'), 'clip.mp4');

      expect(selection.frames.length).toBeGreaterThan(10);
      expect(result).toHaveLength(10);
      expect(result[0].subarray(0, 2)).toEqual(Buffer.from('ffd8', 'hex'));
    });

    it('returns no frames when selection fails', async () => {
      vi.spyOn(service, 'selectFrames').mockRejectedValue(new Error('disk full'));

      await expect(service.extractFrames(Buffer.from('video'), 'clip.mp4')).resolves.toEqual([]);
    });
  });

  describe('convertToVideoNote', () => {
    describe('positive cases', () => {
      it('uses unique temp input and output file names for buffer conversions', async () => {
        let endCallback: (() => void) | undefined;

        const writeFileSpy = vi.spyOn(fsp, 'writeFile').mockResolvedValue();
        const readFileSpy = vi.spyOn(fsp, 'readFile').mockResolvedValue(Buffer.from('video-note'));
        const unlinkSpy = vi.spyOn(fsp, 'unlink').mockResolvedValue();

        vi.spyOn(service, 'ensureSaveFolder').mockResolvedValue();

        vi.spyOn(service, 'spawnCommand').mockReturnValue({
          input: vi.fn().mockReturnThis(),
          size: vi.fn().mockReturnThis(),
          aspect: vi.fn().mockReturnThis(),
          autopad: vi.fn().mockReturnThis(),
          output: vi.fn().mockReturnThis(),
          on(event: string, callback: () => void) {
            if (event === 'end') {
              endCallback = callback;
            }

            return this;
          },
          run() {
            endCallback?.();
          },
        } as never);

        const result = await service.convertToVideoNote(Buffer.from('video'), '14_2024_.gif');

        const inputPath = writeFileSpy.mock.calls[0]?.[0];
        const outputPath = readFileSpy.mock.calls[0]?.[0];

        expect(result).toEqual(Buffer.from('video-note'));
        expect(inputPath).toBeInstanceOf(URL);
        expect(outputPath).toBeInstanceOf(URL);
        expect(fileURLToPath(inputPath as URL)).not.toMatch(/\/14_2024_\.gif\.mp4$/);
        expect(fileURLToPath(inputPath as URL)).toMatch(/14_2024_\.gif\.mp4$/);
        expect(fileURLToPath(outputPath as URL)).toMatch(/video-note\.mp4$/);
        expect(unlinkSpy).toHaveBeenCalledWith(inputPath);
        expect(unlinkSpy).toHaveBeenCalledWith(outputPath);
      });

      it('keeps source URL files and only cleans up the generated output file', async () => {
        let endCallback: (() => void) | undefined;

        const readFileSpy = vi.spyOn(fsp, 'readFile').mockResolvedValue(Buffer.from('video-note'));
        const unlinkSpy = vi.spyOn(fsp, 'unlink').mockResolvedValue();
        const sourceVideoPath = new URL('source.mp4', service.saveFolderPath);

        vi.spyOn(service, 'ensureSaveFolder').mockResolvedValue();

        vi.spyOn(service, 'spawnCommand').mockReturnValue({
          input: vi.fn().mockReturnThis(),
          size: vi.fn().mockReturnThis(),
          aspect: vi.fn().mockReturnThis(),
          autopad: vi.fn().mockReturnThis(),
          output: vi.fn().mockReturnThis(),
          on(event: string, callback: () => void) {
            if (event === 'end') {
              endCallback = callback;
            }

            return this;
          },
          run() {
            endCallback?.();
          },
        } as never);

        await service.convertToVideoNote(sourceVideoPath, undefined as never);

        const outputPath = readFileSpy.mock.calls[0]?.[0];

        expect(unlinkSpy).not.toHaveBeenCalledWith(sourceVideoPath);
        expect(unlinkSpy).toHaveBeenCalledWith(outputPath);
      });
    });

    describe('negative cases', () => {
      it('cleans up temp files when ffmpeg conversion fails', async () => {
        let errorCallback: ((error: Error) => void) | undefined;

        const writeFileSpy = vi.spyOn(fsp, 'writeFile').mockResolvedValue();
        const unlinkSpy = vi.spyOn(fsp, 'unlink').mockResolvedValue();

        vi.spyOn(service, 'ensureSaveFolder').mockResolvedValue();

        vi.spyOn(service, 'spawnCommand').mockReturnValue({
          input: vi.fn().mockReturnThis(),
          size: vi.fn().mockReturnThis(),
          aspect: vi.fn().mockReturnThis(),
          autopad: vi.fn().mockReturnThis(),
          output: vi.fn().mockReturnThis(),
          on(event: string, callback: (error: Error) => void) {
            if (event === 'error') {
              errorCallback = callback;
            }

            return this;
          },
          run() {
            errorCallback?.(new Error('ffmpeg failed'));
          },
        } as never);

        await expect(service.convertToVideoNote(Buffer.from('video'), 'broken.gif')).rejects.toThrow('ffmpeg failed');

        const inputPath = writeFileSpy.mock.calls[0]?.[0];

        expect(unlinkSpy).toHaveBeenCalledWith(inputPath);
      });
    });
  });
});
