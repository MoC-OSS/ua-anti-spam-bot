/**
 * @module nsfw-verdict-cache.service
 * @description Redis cache of video NSFW verdicts, keyed by Telegram `file_unique_id`.
 */

import ms from 'ms';

import { client } from '@db/redis.client';

import type { NsfwTensorNegativeResult, NsfwTensorPositiveResult, NsfwTensorResult } from '@app-types/nsfw';

import { compactError } from '@utils/compact-error.util';
import { logger } from '@utils/logger.util';

const KEY_PREFIX = 'nsfw:verdict:v1:';
const TTL_SECONDS = ms('7d') / 1000;

export interface NsfwVerdict {
  isSpam: boolean;
  className?: string;
  probability?: number;
  deleteRank?: number;
}

/**
 * Builds the compact verdict stored in the cache.
 * @param result - Full prediction result
 * @returns The verdict with the top prediction only
 */
export const toVerdict = (result: NsfwTensorResult): NsfwVerdict => {
  const top = result.isSpam ? result.deletePrediction : result.highestPrediction;

  return {
    isSpam: result.isSpam,
    className: top?.className,
    probability: top?.probability,
    deleteRank: result.isSpam ? result.deleteRank : undefined,
  };
};

/**
 * Rebuilds a prediction result from a cached verdict.
 * @param verdict - Cached verdict
 * @returns A result without per-frame predictions
 */
export const fromVerdict = (verdict: NsfwVerdict): NsfwTensorResult => {
  const prediction = { className: verdict.className, probability: verdict.probability ?? 0 };

  if (verdict.isSpam) {
    return { isSpam: true, predictions: [], deletePrediction: prediction, deleteRank: verdict.deleteRank ?? 0 } as NsfwTensorPositiveResult;
  }

  return { isSpam: false, predictions: [], highestPrediction: prediction } as NsfwTensorNegativeResult;
};

export class NsfwVerdictCache {
  /**
   * Reads a verdict. Any error counts as a miss.
   * @param fileUniqueId - Telegram file_unique_id
   * @returns The verdict or null
   */
  async get(fileUniqueId: string): Promise<NsfwVerdict | null> {
    try {
      const value = await client.get(`${KEY_PREFIX}${fileUniqueId}`);

      return value ? (JSON.parse(value) as NsfwVerdict) : null;
    } catch (error) {
      logger.warn({ reason: 'NSFW_CACHE', ...compactError(error) }, 'NSFW verdict cache read failed');

      return null;
    }
  }

  /**
   * Stores a verdict for 7 days. Errors are logged and ignored.
   * @param fileUniqueId - Telegram file_unique_id
   * @param result - Prediction result to store
   */
  async set(fileUniqueId: string, result: NsfwTensorResult): Promise<void> {
    try {
      await client.set(`${KEY_PREFIX}${fileUniqueId}`, JSON.stringify(toVerdict(result)), { EX: TTL_SECONDS });
    } catch (error) {
      logger.warn({ reason: 'NSFW_CACHE', ...compactError(error) }, 'NSFW verdict cache write failed');
    }
  }
}

export const nsfwVerdictCache = new NsfwVerdictCache();
