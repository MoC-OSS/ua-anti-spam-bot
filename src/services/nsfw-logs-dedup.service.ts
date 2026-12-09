/**
 * @module nsfw-logs-dedup.service
 * @description Decides whether an NSFW logs-chat entry posts media (first occurrence) or text (repeat within 30 days).
 * Keys: `nsfw:log:fu:<file_unique_id>` and `nsfw:log:ph:<pHash hex>`; value: link to the first entry. Fails open.
 */

import ms from 'ms';

import { client } from '@db/redis.client';

import { compactError } from '@utils/compact-error.util';
import { logger } from '@utils/logger.util';

const FILE_PREFIX = 'nsfw:log:fu:';
const HASH_PREFIX = 'nsfw:log:ph:';
const TTL_SECONDS = ms('30d') / 1000;
const PENDING = 'pending';

export interface NsfwLogClaim {
  isRepeat: boolean;
  /** Link to the first entry; absent while the first entry is still being sent. */
  firstLink?: string;
  /** Keys this entry claimed; confirmed with the link or released on failure. */
  keys: string[];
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

const readLink = (value: string | null) => (value && value !== PENDING ? value : undefined);

const claimKey = async (key: string) => (await client.set(key, PENDING, { NX: true, EX: TTL_SECONDS })) === 'OK';

export class NsfwLogsDedup {
  /**
   * Claims the media keys. A key that exists already marks a repeat.
   * @param fileUniqueId - Telegram file_unique_id
   * @param hash - pHash hex, or null for flat or missing images
   * @returns The claim
   */
  async claim(fileUniqueId: string, hash: string | null): Promise<NsfwLogClaim> {
    const fileKey = `${FILE_PREFIX}${fileUniqueId}`;
    const hashKey = hash ? `${HASH_PREFIX}${hash}` : null;

    try {
      if (!(await claimKey(fileKey))) {
        return { isRepeat: true, firstLink: readLink(await client.get(fileKey)), keys: [] };
      }

      if (hashKey && !(await claimKey(hashKey))) {
        const firstLink = readLink(await client.get(hashKey));

        // This file id now points to the first entry of the same image
        await client.set(fileKey, firstLink ?? PENDING, { EX: TTL_SECONDS });

        return { isRepeat: true, firstLink, keys: [] };
      }

      return { isRepeat: false, keys: hashKey ? [fileKey, hashKey] : [fileKey] };
    } catch (error) {
      logger.warn({ reason: 'NSFW_LOGS_DEDUP', ...compactError(error) }, 'NSFW logs dedup failed, posting media');

      return { isRepeat: false, keys: [] };
    }
  }

  /**
   * Stores the link of the first entry in the claimed keys.
   * @param claim - Claim of a first entry
   * @param link - Link to the posted entry
   */
  async confirm(claim: NsfwLogClaim, link: string): Promise<void> {
    await Promise.all(claim.keys.map((key) => client.set(key, link, { XX: true, EX: TTL_SECONDS }))).catch((error: unknown) => {
      logger.warn({ reason: 'NSFW_LOGS_DEDUP', ...compactError(error) }, 'NSFW logs dedup confirm failed');
    });
  }

  /**
   * Releases the claimed keys after a failed media send, so the next copy posts media.
   * @param claim - Claim of a first entry
   */
  async release(claim: NsfwLogClaim): Promise<void> {
    if (claim.keys.length === 0) {
      return;
    }

    await client.del(claim.keys).catch((error: unknown) => {
      logger.warn({ reason: 'NSFW_LOGS_DEDUP', ...compactError(error) }, 'NSFW logs dedup release failed');
    });
  }
}

export const nsfwLogsDedup = new NsfwLogsDedup();
