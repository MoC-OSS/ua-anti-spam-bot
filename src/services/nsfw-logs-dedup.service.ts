/**
 * @module nsfw-logs-dedup.service
 * @description Decides whether an NSFW logs-chat entry posts media (first occurrence) or text (repeat within 30 days).
 * Keys: `nsfw:log:fu:<file_unique_id>` and `nsfw:log:ph:<pHash hex>`. Value: `pending:<claim id>` while the first entry
 * is sent, then the link to it. Only the claim that wrote a pending value may confirm or release it. Fails open.
 */

import { randomUUID } from 'node:crypto';

import ms from 'ms';

import { client } from '@db/redis.client';

import { compactError } from '@utils/compact-error.util';
import { logger } from '@utils/logger.util';

const FILE_PREFIX = 'nsfw:log:fu:';
const HASH_PREFIX = 'nsfw:log:ph:';
const PENDING_PREFIX = 'pending:';
const TTL_SECONDS = ms('30d') / 1000;

const scripts = {
  /** Sets KEYS[1] to ARGV[2] (keeping the TTL) only while it holds ARGV[1]. */
  confirm: "if redis.call('get', KEYS[1]) == ARGV[1] then redis.call('set', KEYS[1], ARGV[2], 'KEEPTTL') return 1 end return 0",
  /** Deletes KEYS[1] only while it holds ARGV[1]. */
  release: "if redis.call('get', KEYS[1]) == ARGV[1] then redis.call('del', KEYS[1]) return 1 end return 0",
};

export interface NsfwLogClaim {
  isRepeat: boolean;
  /** Link to the first entry; absent while the first entry is still being sent. */
  firstLink?: string;
  /** Keys this claim owns; confirmed with the link or released on failure. */
  keys: string[];
  /** Claim id stored in the pending value of owned keys. */
  token: string;
}

/**
 * Builds a link to a message in a forum topic of a private supergroup.
 * @param chatId - Supergroup id (`-100…`)
 * @param threadId - Topic id
 * @param messageId - Message id
 * @returns The t.me link
 */
export const buildMessageLink = (chatId: number, threadId: number, messageId: number) =>
  `https://t.me/c/${String(chatId).replace(/^-100/, '')}/${threadId}/${messageId}`;

const readLink = (value: string | null) => (value && !value.startsWith(PENDING_PREFIX) ? value : undefined);

const warn = (message: string) => (error: unknown) => {
  logger.warn({ reason: 'NSFW_LOGS_DEDUP', ...compactError(error) }, message);
};

export class NsfwLogsDedup {
  /**
   * Claims the media keys. A key that exists already marks a repeat.
   * @param fileUniqueId - Telegram file_unique_id
   * @param hash - pHash hex, or null for flat or missing images
   * @returns The claim; on a Redis error, a first-entry claim with the keys owned so far
   */
  async claim(fileUniqueId: string, hash: string | null): Promise<NsfwLogClaim> {
    const token = randomUUID();
    const pending = `${PENDING_PREFIX}${token}`;
    const fileKey = `${FILE_PREFIX}${fileUniqueId}`;
    const hashKey = hash ? `${HASH_PREFIX}${hash}` : null;
    const owned: string[] = [];
    const claimKey = async (key: string) => (await client.set(key, pending, { NX: true, EX: TTL_SECONDS })) === 'OK';

    try {
      if (!(await claimKey(fileKey))) {
        return { isRepeat: true, firstLink: readLink(await client.get(fileKey)), keys: [], token };
      }

      owned.push(fileKey);

      if (hashKey && !(await claimKey(hashKey))) {
        const firstLink = readLink(await client.get(hashKey));

        // Same image as an earlier entry: point this file id at it, or drop the key while that entry is pending
        await (firstLink
          ? this.confirm({ isRepeat: true, keys: owned, token }, firstLink)
          : this.release({ isRepeat: true, keys: owned, token }));

        return { isRepeat: true, firstLink, keys: [], token };
      }

      if (hashKey) {
        owned.push(hashKey);
      }

      return { isRepeat: false, keys: owned, token };
    } catch (error) {
      warn('NSFW logs dedup failed, posting media')(error);

      return { isRepeat: false, keys: owned, token };
    }
  }

  /**
   * Stores the link of the first entry in the keys this claim still owns.
   * @param claim - Claim of a first entry
   * @param link - Link to the posted entry
   */
  async confirm(claim: NsfwLogClaim, link: string): Promise<void> {
    const pending = `${PENDING_PREFIX}${claim.token}`;

    await Promise.all(claim.keys.map((key) => client.eval(scripts.confirm, { keys: [key], arguments: [pending, link] }))).catch(
      warn('NSFW logs dedup confirm failed'),
    );
  }

  /**
   * Releases the keys this claim still owns, so the next copy posts media.
   * @param claim - Claim of a first entry
   */
  async release(claim: NsfwLogClaim): Promise<void> {
    const pending = `${PENDING_PREFIX}${claim.token}`;

    await Promise.all(claim.keys.map((key) => client.eval(scripts.release, { keys: [key], arguments: [pending] }))).catch(
      warn('NSFW logs dedup release failed'),
    );
  }
}

export const nsfwLogsDedup = new NsfwLogsDedup();
