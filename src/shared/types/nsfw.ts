import type { PredictionType } from 'nsfwjs/core';

export interface NsfwTensorNegativeResult {
  isSpam: false;
  predictions: PredictionType[] | PredictionType[][];
  highestPrediction: PredictionType;
}

export interface NsfwTensorPositiveResult {
  isSpam: true;
  predictions: PredictionType[] | PredictionType[][];
  deletePrediction: PredictionType;
  deleteRank: number;
}

export type NsfwTensorResult = NsfwTensorNegativeResult | NsfwTensorPositiveResult;

/**
 * Minimal interface required by the NSFW filter composer and any
 * NSFW predictor implementation (direct or worker-based).
 */
export interface NsfwPredictor {
  /** Classifies encoded images (JPEG, PNG) one by one with early stop. */
  predictVideo(imageArray: Buffer[]): Promise<NsfwTensorResult>;
  /** Classifies raw rgb24 square frames of `size` px one by one with early stop. */
  predictFrames(frames: Buffer[], size: number): Promise<NsfwTensorResult>;
  /** Inference requests that have not finished yet. */
  pendingCount(): number;
}
