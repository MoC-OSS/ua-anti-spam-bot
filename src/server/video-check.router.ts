/**
 * @module video-check.router
 * @description `POST /video-check`: frame selection and NSFW inference for one uploaded video.
 */

import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import multer from 'multer';

import { MAX_VIDEO_SIZE } from '@const/telegram.const';

import type { NsfwPredictor } from '@app-types/nsfw';

import { compactError } from '@utils/compact-error.util';
import { logger } from '@utils/logger.util';

import { checkVideo } from '@video/video-check.service';

/** More checks in flight get 503, so the bot checks the video itself. */
export const VIDEO_CHECK_CONCURRENCY = 2;

/**
 * Builds the video check router.
 * @param predictor - NSFW predictor
 * @param expressStartTime - Server start time, echoed in responses
 * @param check - Video check (for tests)
 * @returns The router
 */
export function createVideoCheckRouter(predictor: NsfwPredictor, expressStartTime: string, check = checkVideo) {
  const router = Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_VIDEO_SIZE } });
  let inFlight = 0;

  const gate = (_request: Request, response: Response, next: NextFunction) => {
    if (inFlight >= VIDEO_CHECK_CONCURRENCY) {
      response.status(503).json({ error: 'busy' });

      return;
    }

    inFlight += 1;

    response.once('close', () => {
      inFlight -= 1;
    });

    next();
  };

  router.post('/video-check', gate, upload.single('video'), async (request: Request, response: Response) => {
    const startTime = performance.now();
    const video = request.file;

    if (!video) {
      response.status(400).json({ error: 'no video' });

      return;
    }

    const controller = new AbortController();

    response.once('close', () => {
      if (!response.writableFinished) {
        controller.abort();
      }
    });

    try {
      const { result, frames, ms, complete } = await check(predictor, video.buffer, video.originalname, { signal: controller.signal });

      if (!controller.signal.aborted) {
        response.json({ result, frames, ms, complete, time: performance.now() - startTime, expressStartTime });
      }
    } catch (error) {
      logger.error({ reason: 'VIDEO_CHECK', ...compactError(error) }, 'Video check failed');
      response.status(500).json({ error: 'video check failed' });
    }
  });

  return router;
}
