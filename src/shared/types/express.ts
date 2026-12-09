import type { DatasetKeys } from '@dataset/dataset';

import type { NsfwTensorResult } from './nsfw';
import type { SwindlersResult, SwindlerTensorResult } from './swindlers';

/**
 * Process
 */
export interface ProcessResponseBody {
  result: string | null;
  time: number;
  expressStartTime: string;
}

export interface ProcessRequestBody {
  message: string;
  datasetPath: DatasetKeys;
  strict: boolean;
}

/**
 * Tensor
 */
export interface TensorResponseBody {
  result: SwindlerTensorResult;
  time: number;
  expressStartTime: string;
}

export interface TensorRequestBody {
  message: string;
  rate: number;
}

/**
 * Swindler
 */
export interface SwindlerResponseBody {
  result: SwindlersResult;
  time: number;
  expressStartTime: string;
}

export interface SwindlerRequestBody {
  message: string;
}

/**
 * Parse video
 */
export interface ParseVideoSuccessResponseBody {
  screenshots: ReturnType<Buffer['toJSON']>[];
  time: number;
  expressStartTime: string;
}

export interface ParseVideoErrorResponseBody {
  error: string;
}

export type ParseVideoResponseBody = ParseVideoErrorResponseBody | ParseVideoSuccessResponseBody;

export interface ParseVideoRequestBody {
  duration?: string;
}

/**
 * Video check: frame selection and NSFW inference in one call
 */
export interface VideoCheckSuccessResponseBody {
  result: NsfwTensorResult;
  /** Frames the model checked. */
  frames: number;
  /** Check time in milliseconds. */
  ms: number;
  /** Full decode with the full frame budget. Absent from older backends. */
  complete?: boolean;
  time: number;
  expressStartTime: string;
}

export interface VideoCheckErrorResponseBody {
  error: string;
}

export type VideoCheckResponseBody = VideoCheckErrorResponseBody | VideoCheckSuccessResponseBody;
