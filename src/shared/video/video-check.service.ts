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
  /** Full decode with the full frame budget; only then a clean verdict may be cached. */
  complete: boolean;
}

export interface CheckVideoOptions {
  service?: Pick<VideoService, 'selectFrames'>;
  /** Stops decoding and skips inference when aborted (client gone). */
  signal?: AbortSignal;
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
 * @param options - Video service (for tests) and abort signal
 * @param options.service - Video service (for tests)
 * @param options.signal - Abort signal
 * @returns Verdict, frame counts, time spent and completeness
 */
export async function checkVideo(
  predictor: NsfwPredictor,
  video: Buffer,
  fileName: string,
  { service = videoService, signal }: CheckVideoOptions = {},
): Promise<VideoCheckResult> {
  const start = performance.now();
  const selection = await service.selectFrames(video, fileName, () => getFrameBudget(predictor), signal);
  const { frames } = selection;

  const result: NsfwTensorResult =
    frames.length > 0 && !signal?.aborted
      ? await predictor.predictFrames(
          frames.map((frame) => frame.pixels),
          FRAME_SIZE,
        )
      : ({ isSpam: false, predictions: [] } as unknown as NsfwTensorNegativeResult);

  return {
    result,
    frames: result.predictions.length,
    selected: frames.length,
    ms: Math.round(performance.now() - start),
    complete: selection.complete && selection.budget === MAX_FRAMES && !signal?.aborted,
  };
}
