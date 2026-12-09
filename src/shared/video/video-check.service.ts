/**
 * @module video-check.service
 * @description One NSFW check of a video file: frame selection, check order and inference. Used by the backend and the bot fallback.
 */

import type { NsfwPredictor, NsfwTensorNegativeResult, NsfwTensorResult } from '@app-types/nsfw';

import { FRAME_SIZE, MAX_FRAMES, REDUCED_MAX_FRAMES } from './frame-selection';
import type { VideoService } from './video.service';
import { videoService } from './video.service';

/** Above this many pending inference requests the frame budget drops to 16. */
export const BUSY_PENDING_REQUESTS = 2;

export interface VideoCheckResult {
  result: NsfwTensorResult;
  /** Frames the model checked (early stop included). */
  frames: number;
  /** Frames selected for the check. */
  selected: number;
  ms: number;
}

/**
 * Frame budget for the current inference load.
 * @param predictor - Predictor whose queue is checked
 * @returns 16 when busy, else 32
 */
export const getFrameBudget = (predictor: Pick<NsfwPredictor, 'pendingCount'>): number =>
  predictor.pendingCount() > BUSY_PENDING_REQUESTS ? REDUCED_MAX_FRAMES : MAX_FRAMES;

/**
 * Selects frames from the video and classifies them in check order with early stop.
 * @param predictor - NSFW predictor
 * @param video - Video file bytes
 * @param fileName - Logical file name
 * @param service - Video service (for tests)
 * @returns Verdict, frame counts and time spent
 */
export async function checkVideo(
  predictor: NsfwPredictor,
  video: Buffer,
  fileName: string,
  service: Pick<VideoService, 'selectFrames'> = videoService,
): Promise<VideoCheckResult> {
  const start = performance.now();
  const { frames } = await service.selectFrames(video, fileName, () => getFrameBudget(predictor));

  const result: NsfwTensorResult =
    frames.length > 0
      ? await predictor.predictFrames(
          frames.map((frame) => frame.pixels),
          FRAME_SIZE,
        )
      : ({ isSpam: false, predictions: [] } as unknown as NsfwTensorNegativeResult);

  return { result, frames: result.predictions.length, selected: frames.length, ms: Math.round(performance.now() - start) };
}
