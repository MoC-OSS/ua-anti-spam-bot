/**
 * @module broadcast.service
 * @description Starts `/updates` broadcast jobs and connects the command with the worker of this process.
 */

import { randomUUID } from 'node:crypto';

import { client, iterateUniqueChatRecords } from '@db/redis.client';

import type { ChatSession } from '@app-types/session';

import type { BroadcastMode, BroadcastStore } from './broadcast.store';
import { BroadcastStore as Store } from './broadcast.store';
import type { BroadcastWorker } from './broadcast.worker';

/** One lease owner id per process. */
export const broadcastStore = new Store(client, randomUUID());

let worker: BroadcastWorker | null = null;

/**
 * Connects the worker of this process, so a new job starts at once.
 * @param value - The worker, or null on stop
 */
export function setBroadcastWorker(value: BroadcastWorker | null): void {
  worker = value;
}

/** Asks the worker of this process to check the job now. */
export function wakeBroadcastWorker(): void {
  worker?.wake();
}

/**
 * Tells whether a chat receives the live broadcast: a private chat or a supergroup that still has the bot.
 * @param session - The chat session
 * @returns The queue of the chat, or null when it gets no broadcast
 */
export function broadcastQueueOf(session: ChatSession): 'private' | 'supergroup' | null {
  if (session.payload.botRemoved) {
    return null;
  }

  if (session.payload.chatType === 'supergroup') {
    return 'supergroup';
  }

  return session.payload.chatType === 'private' ? 'private' : null;
}

/**
 * Counts the chats that a live broadcast reaches.
 * @returns The number of target chats
 */
export async function countBroadcastTargets(): Promise<number> {
  let count = 0;

  for await (const batch of iterateUniqueChatRecords()) {
    count += batch.filter((session) => broadcastQueueOf(session) !== null).length;
  }

  return count;
}

export interface StartBroadcastOptionsTestTarget {
  supergroup: string[];
  private: string[];
}

export interface StartBroadcastOptions {
  store?: BroadcastStore;
  botId: number;
  mode: BroadcastMode;
  creatorChatId: number;
  locale: string;
  text: string;
  entities: unknown[];
  /** Chats of a test run: the creator's private chat and, on production, the logs chat */
  testTargets: StartBroadcastOptionsTestTarget;
  now?: () => number;
  renewMs?: number;
}

export type StartBroadcastResult = { result: 'busy' } | { result: 'failed'; error: unknown } | { result: 'started'; total: number };

/**
 * Creates a job and fills its queues under the lease; the worker sends it.
 * @param options - What to send, to whom, and how
 * @returns 'started' with the number of target chats, 'busy' when a job exists, or 'failed' when nothing was started
 */
export async function startBroadcast(options: StartBroadcastOptions): Promise<StartBroadcastResult> {
  const store = options.store ?? broadcastStore;
  const now = options.now ?? Date.now;

  if ((await store.getJob()) || !(await store.acquireLease())) {
    return { result: 'busy' };
  }

  const id = randomUUID();
  let isCreated = false;

  const renewTimer = setInterval(() => {
    store.renewLease().catch(() => {});
  }, options.renewMs ?? 20_000);

  try {
    const creation = await store.createJob({ ...options, id, now: now() });

    if (creation !== 'created') {
      return { result: 'busy' };
    }

    isCreated = true;

    const push = async (queue: 'private' | 'supergroup', chatIds: string[]) => {
      if (!(await store.pushTargets(id, queue, chatIds))) {
        throw new Error('Broadcast lease lost while preparing');
      }
    };

    if (options.mode === 'test') {
      await push('supergroup', options.testTargets.supergroup);
      await push('private', options.testTargets.private);
    } else {
      for await (const batch of iterateUniqueChatRecords()) {
        const supergroups = batch.filter((session) => broadcastQueueOf(session) === 'supergroup').map((session) => session.id);
        const privates = batch.filter((session) => broadcastQueueOf(session) === 'private').map((session) => session.id);

        await push('supergroup', supergroups);
        await push('private', privates);
      }
    }

    const total = await store.startJob(id, now());

    if (total === null) {
      throw new Error('Broadcast job could not start');
    }

    return { result: 'started', total };
  } catch (error) {
    if (isCreated) {
      await store.remove(id).catch(() => false);
    }

    return { result: 'failed', error };
  } finally {
    clearInterval(renewTimer);
    await store.releaseLease().catch(() => {});
  }
}
