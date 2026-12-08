/**
 * @module broadcast.sender
 * @description Sends one broadcast message and maps the Telegram reply to an outcome.
 */

import type { Api, RawApi } from 'grammy';
import { GrammyError } from 'grammy';
import type { MessageEntity } from 'grammy/types';

import type { BroadcastOutcome } from './broadcast.store';

export const MAX_429_RETRIES = 5;

const MAX_RETRY_WAIT_MS = 60_000;

/** Thrown by a sleep that was interrupted by a stop. */
export class BroadcastAbortedError extends Error {
  constructor() {
    super('Broadcast stopped');
    this.name = 'BroadcastAbortedError';
  }
}

export type BroadcastSleep = (ms: number) => Promise<void>;

/**
 * Maps a Telegram error to an outcome; 429 is handled by the caller.
 * @param error - The error from the send
 * @returns The outcome
 */
export function classifyBroadcastError(error: unknown): Exclude<BroadcastOutcome, 'sent' | 'unknown'> {
  if (error instanceof GrammyError) {
    if (error.error_code === 403) {
      return 'blocked';
    }

    if (error.error_code === 400 && /chat not found/i.test(error.description)) {
      return 'blocked';
    }
  }

  // Other 400, 5xx and network errors are not retried: the message may have reached Telegram
  return 'failed';
}

/**
 * Sends the broadcast text to one chat, waiting out 429 replies.
 * @param api - The Telegram API used for the broadcast
 * @param chatId - The target chat id
 * @param text - The message text
 * @param entities - The message entities
 * @param sleep - Interruptible sleep; throws BroadcastAbortedError on stop
 * @returns The outcome
 */
export async function sendBroadcastMessage(
  api: Api<RawApi>,
  chatId: string,
  text: string,
  entities: MessageEntity[],
  sleep: BroadcastSleep,
): Promise<BroadcastOutcome> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await api.sendMessage(chatId, text, { entities });

      return 'sent';
    } catch (error) {
      if (!(error instanceof GrammyError) || error.error_code !== 429) {
        return classifyBroadcastError(error);
      }

      if (attempt >= MAX_429_RETRIES) {
        return 'failed';
      }

      const retryAfterMs = (error.parameters.retry_after ?? 1) * 1000;

      // eslint-disable-next-line no-await-in-loop
      await sleep(Math.min(retryAfterMs, MAX_RETRY_WAIT_MS));
    }
  }
}
