import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import ffmpegPath from 'ffmpeg-static';

import { logger } from '@utils/logger.util';

import { VideoService } from '@video/video.service';

const run = promisify(execFile);

let folder: string;

const makeClip = async (name: string, source: string, extra: string[] = []) => {
  const file = path.join(folder, name);

  await run(ffmpegPath as unknown as string, ['-v', 'error', '-y', '-f', 'lavfi', '-i', source, ...extra, file]);

  return fsp.readFile(file);
};

describe('VideoService with the real ffmpeg', () => {
  const service = new VideoService();

  beforeAll(async () => {
    folder = await fsp.mkdtemp(path.join(os.tmpdir(), 'video-frames-'));
  });

  afterAll(async () => {
    await fsp.rm(folder, { recursive: true, force: true });
  });

  it('selects frames from a 2.4 s clip and measures its duration', async () => {
    const clip = await makeClip('note.mp4', 'testsrc=duration=2.4:size=240x240:rate=30', ['-pix_fmt', 'yuv420p']);

    const result = await service.selectFrames(clip, 'note.mp4');

    expect(result.complete).toBe(true);
    expect(result.frames.length).toBeGreaterThan(0);
    expect(result.duration).toBeGreaterThan(2);
    expect(result.duration).toBeLessThan(2.6);
    expect(result.frames[0].pixels).toHaveLength(299 * 299 * 3);
  });

  it('selects frames from a 1 s clip', async () => {
    const clip = await makeClip('short.mp4', 'testsrc=duration=1:size=320x240:rate=25', ['-pix_fmt', 'yuv420p']);

    const result = await service.selectFrames(clip, 'short.mp4');

    expect(result.frames.length).toBeGreaterThan(0);
  });

  it('puts a transparent VP9 sticker on white', async () => {
    const clip = await makeClip('sticker.webm', ['color=c=black@0.0', 's=128x128', 'd=1,format=yuva420p'].join(':'), [
      '-c:v',
      'libvpx-vp9',
    ]);

    const result = await service.selectFrames(clip, 'sticker.webm');

    expect(result.frames.length).toBeGreaterThan(0);
    expect(result.frames[0].pixels[0]).toBe(255);
  });

  it('returns no frames for a file that is not a video and logs no temp path', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined as never);

    const result = await service.selectFrames(Buffer.from('not a video'), 'broken.mp4');

    expect(result).toMatchObject({ frames: [], complete: false });
    expect(warnSpy).toHaveBeenCalledOnce();

    const logged = JSON.stringify(warnSpy.mock.calls[0][0]);

    expect(logged).toContain('<input>');
    expect(logged).not.toContain('broken.mp4');
    expect(logged).not.toContain(fileURLToPath(service.saveFolderPath));

    warnSpy.mockRestore();
  });
});
