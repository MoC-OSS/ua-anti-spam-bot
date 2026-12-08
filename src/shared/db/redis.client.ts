/**
 * @module redis.client
 * @description Low-level Redis client wrapper. Manages the connection lifecycle,
 * provides typed selector constants, and exposes get/set helpers for sessions and JSON data.
 */

import * as redis from 'redis';
import type { JsonObject, Primitive } from 'type-fest';

import { environmentConfig } from '@shared/config';

import type { CustomJsonValue } from '@app-types/object';
import type { ChatSession, ChatSessionData, Session } from '@app-types/session';

import { logger } from '@utils/logger.util';

export const redisSelectors = {
  isBotDeactivated: 'isBotDeactivated',
  botTensorPercent: 'botTensorPercent',
  swindlersStatistic: 'swindlersStatistic',
  positives: 'training:positives',
  negatives: 'training:negatives',
  trainingChatWhitelist: 'training:chatWhiteList',
  trainingStartRank: 'training:startRank',
  trainingTempMessages: 'training:tempMessages',
  trainingBots: 'training:bots',
  userSessions: /^-?\d+:-?\d+$/,
  chatSessions: /^-?\d+$/,
};

export const client = redis.createClient({ url: environmentConfig.REDIS_URL });

/**
 * Retrieves and parses a raw JSON value from Redis by key, returning null on failure.
 * @param key - The Redis key to fetch
 * @returns The parsed value of type T, or null if the key is missing or parsing fails
 */
export async function getRawValue<T>(key: string | null | undefined): Promise<T | null> {
  if (!key) {
    return {} as T;
  }

  try {
    const sourceSession = await client.get(key);

    return JSON.parse(sourceSession || '{}') as T;
  } catch {
    return null;
  }
}

/**
 * Retrieves and parses a JSON value from Redis by key, returning an empty object on failure.
 * @param key - The Redis key to fetch
 * @returns The parsed value of type T, or an empty object if the key is missing or parsing fails
 */
export async function getValue<T>(key: string): Promise<T> {
  if (!key) {
    return {} as T;
  }

  try {
    const sourceSession = await client.get(key);

    return (JSON.parse(sourceSession || '{}') || {}) as T;
  } catch (error) {
    logger.error(error);

    return {} as T;
  }
}

/**
 * Serializes and stores a raw value in Redis under the given key.
 * @param key - The Redis key to set
 * @param value - The value to serialize and store
 * @returns A promise that resolves when the value has been stored
 */
export function setRawValue(key: string, value: ChatSessionData | CustomJsonValue | Primitive | Session) {
  return client.set(key, JSON.stringify(value));
}

/**
 * Serializes and stores a JSON object in Redis under the given key, skipping empty inputs.
 * @param key - The Redis key to set
 * @param value - The JSON object to serialize and store
 * @returns A promise that resolves when the value has been stored, or undefined if inputs are empty
 */
export function setValue(key: string, value: JsonObject) {
  if (!key || !value) {
    // eslint-disable-next-line unicorn/no-useless-undefined
    return undefined;
  }

  return client.set(key, JSON.stringify(value));
}

/**
 * Deletes a Redis key.
 * @param key - The Redis key to remove
 * @returns A promise resolving to the number of keys deleted, or null if no key was provided
 */
export function removeKey(key: string) {
  if (!key) {
    return null;
  }

  return client.del(key);
}

/**
 * Returns all Redis keys that match the user session key pattern (userId:chatId).
 * @returns A promise resolving to an array of matching user session key strings
 */
export async function getAllUserKeys(): Promise<string[]> {
  const keys = await client.keys('*:*');

  if (keys.length === 0) {
    return [];
  }

  return keys.filter((key) => redisSelectors.userSessions.test(key));
}

/**
 * Retrieves all user session records from Redis as parsed Session objects.
 * @returns A promise resolving to an array of Session objects for all user sessions
 */
export async function getAllUserRecords(): Promise<Session[]> {
  const filteredKeys = await getAllUserKeys();
  const values = await client.mGet(filteredKeys);

  return values
    .map((value, index) => {
      try {
        return {
          // eslint-disable-next-line security/detect-object-injection
          id: filteredKeys[index],
          payload: JSON.parse(value || '{}') as Session['payload'],
        } as unknown as Session;
      } catch {
        return null;
      }
    })
    .filter(Boolean) as Session[];
}

const CHAT_SCAN_COUNT = 1000;

const CHAT_MGET_LIMIT = 1000;

export interface ChatRecordsBatch {
  records: ChatSession[];
  scannedKeys: number;
}

/**
 * Parses raw chat session values, skipping missing values and values that are not JSON objects.
 * @param keys - The chat session keys
 * @param values - The raw values in the same order as the keys
 * @returns The parsed chat sessions
 */
function parseChatRecords(keys: string[], values: (string | null)[]): ChatSession[] {
  const records: ChatSession[] = [];

  values.forEach((value, index) => {
    if (!value) {
      return;
    }

    try {
      const payload = JSON.parse(value) as unknown;

      if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
        records.push({ id: keys.at(index), payload } as unknown as ChatSession);
      }
    } catch {
      // A malformed value is not a chat session
    }
  });

  return records;
}

/**
 * Yields chat session records batch by batch with SCAN and MGET, so Redis and the event loop stay free between batches.
 * @param count - SCAN COUNT hint per batch
 * @yields {ChatRecordsBatch} The chat sessions of one SCAN reply, and the number of keys it scanned
 */
export async function* iterateChatRecords(count = CHAT_SCAN_COUNT): AsyncGenerator<ChatRecordsBatch> {
  for await (const keys of client.scanIterator({ COUNT: count })) {
    const chatKeys = keys.filter((key) => redisSelectors.chatSessions.test(key));

    // COUNT is only a hint, so a large SCAN reply is split before MGET
    const chunks: string[][] = [];

    for (let start = 0; start < chatKeys.length; start += CHAT_MGET_LIMIT) {
      chunks.push(chatKeys.slice(start, start + CHAT_MGET_LIMIT));
    }

    const values = await Promise.all(chunks.map((chunk) => client.mGet(chunk)));
    const records = chunks.flatMap((chunk, index) => parseChatRecords(chunk, values.at(index) ?? []));

    yield { records, scannedKeys: keys.length };
  }
}

/**
 * Yields chat sessions batch by batch, each chat at most once per run, because SCAN can return a key twice.
 * @yields {ChatSession[]} The chat sessions of one SCAN reply that this run has not yielded yet
 */
export async function* iterateUniqueChatRecords(): AsyncGenerator<ChatSession[]> {
  const seenIds = new Set<string>();

  for await (const { records } of iterateChatRecords()) {
    const unique = records.filter((record) => {
      if (seenIds.has(record.id)) {
        return false;
      }

      seenIds.add(record.id);

      return true;
    });

    yield unique;
  }
}

let chatRecordsInFlight: Promise<ChatSession[]> | null = null;

/**
 * Collects every chat session, one per chat id.
 * @returns The chat sessions
 */
async function collectChatRecords(): Promise<ChatSession[]> {
  const records: ChatSession[] = [];

  for await (const batch of iterateUniqueChatRecords()) {
    records.push(...batch);
  }

  return records;
}

/**
 * Retrieves all chat session records; concurrent callers share the scan that is already running.
 * @returns A promise resolving to an array of ChatSession objects for all chat sessions
 */
export function getAllChatRecords(): Promise<ChatSession[]> {
  chatRecordsInFlight ??= collectChatRecords().finally(() => {
    chatRecordsInFlight = null;
  });

  // Each caller gets its own array, so one caller's changes do not reach another
  return chatRecordsInFlight.then((records) => [...records]);
}
