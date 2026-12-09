import express from 'express';
import request from 'supertest';

import { createVideoCheckRouter } from '@server/video-check.router';

import type { VideoCheckResult } from '@video/video-check.service';

const predictor = { predictVideo: vi.fn(), predictFrames: vi.fn(), pendingCount: vi.fn() };

const checkResult: VideoCheckResult = {
  result: { isSpam: false, predictions: [] } as never,
  frames: 3,
  selected: 4,
  ms: 12,
  complete: true,
};

const buildApp = (check: ReturnType<typeof vi.fn>) => {
  const app = express();

  app.use(createVideoCheckRouter(predictor, 'start', check as never));

  return app;
};

describe('createVideoCheckRouter', () => {
  it('returns the verdict, frames, ms and completeness', async () => {
    const check = vi.fn().mockResolvedValue(checkResult);

    const response = await request(buildApp(check)).post('/video-check').attach('video', Buffer.from('video'), 'a.mp4');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ frames: 3, ms: 12, complete: true, expressStartTime: 'start', result: { isSpam: false } });
    expect(check).toHaveBeenCalledWith(predictor, Buffer.from('video'), 'a.mp4', { signal: expect.any(AbortSignal) });
  });

  it('rejects a request without a video', async () => {
    const response = await request(buildApp(vi.fn())).post('/video-check');

    expect(response.status).toBe(400);
  });

  it('returns 500 when the check throws', async () => {
    const response = await request(buildApp(vi.fn().mockRejectedValue(new Error('boom'))))
      .post('/video-check')
      .attach('video', Buffer.from('video'), 'a.mp4');

    expect(response.status).toBe(500);
  });

  it('answers 503 while two checks are running', async () => {
    const releases: (() => void)[] = [];

    const check = vi.fn(
      () =>
        new Promise<VideoCheckResult>((resolve) => {
          releases.push(() => resolve(checkResult));
        }),
    );

    const app = buildApp(check);
    const send = () => request(app).post('/video-check').attach('video', Buffer.from('video'), 'a.mp4');
    const running = Promise.all([send(), send()]);

    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(2));

    const third = await send();

    expect(third.status).toBe(503);

    releases.forEach((release) => release());

    const statuses = await running;

    expect(statuses.map((response) => response.status)).toEqual([200, 200]);

    const fourth = send().then((response) => response);

    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(3));
    releases.at(-1)?.();

    const fourthResponse = await fourth;

    expect(fourthResponse.status).toBe(200);
  });

  it('rejects files over 20 MB', async () => {
    const response = await request(buildApp(vi.fn().mockResolvedValue(checkResult)))
      .post('/video-check')
      .attach('video', Buffer.alloc(20_000_001), 'big.mp4');

    expect(response.status).toBeGreaterThanOrEqual(400);
  });
});
