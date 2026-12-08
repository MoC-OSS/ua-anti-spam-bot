/**
 * @module broadcast.store
 * @description Redis state of the creator's `/updates` broadcast job. Every write of the job owner runs in a Lua
 * script that checks the lease and the job id first, so a process that lost the lease cannot change the job.
 */

import type { createClient } from 'redis';

export type BroadcastRedis = Pick<ReturnType<typeof createClient>, 'eval' | 'hGetAll' | 'lLen' | 'set'>;

export const broadcastKeys = {
  job: 'broadcast:job',
  supergroupQueue: 'broadcast:queue:supergroup',
  privateQueue: 'broadcast:queue:private',
  lock: 'broadcast:lock',
} as const;

export const broadcastModes = ['live', 'test', 'dry'] as const;

export type BroadcastMode = (typeof broadcastModes)[number];

export type BroadcastStatus = 'cancelled' | 'paused' | 'preparing' | 'running';

export type BroadcastOutcome = 'blocked' | 'failed' | 'sent' | 'unknown';

export type BroadcastQueue = 'private' | 'supergroup';

export const LEASE_MS = 60_000;

/** Keys of a job expire 3 days after its last step, so a forgotten job never resumes later. */
const JOB_TTL_SECONDS = 3 * 86_400;

export interface BroadcastJob {
  id: string;
  botId: number;
  mode: BroadcastMode;
  status: BroadcastStatus;
  creatorChatId: number;
  locale: string;
  text: string;
  entities: unknown[];
  inflight: string;
  total: number;
  sent: number;
  blocked: number;
  failed: number;
  unknown: number;
  startedAt: number;
  heartbeatAt: number;
  supergroupsLeft: number;
  privateLeft: number;
}

export interface NewBroadcastJob {
  id: string;
  botId: number;
  mode: BroadcastMode;
  creatorChatId: number;
  locale: string;
  text: string;
  entities: unknown[];
  now: number;
}

export type BroadcastStep = { kind: 'done' } | { kind: 'send'; chatId: string; queue: BroadcastQueue } | { kind: 'stop' };

const allKeys = [broadcastKeys.lock, broadcastKeys.job, broadcastKeys.supergroupQueue, broadcastKeys.privateQueue];

/** Fails with -1 when this process does not hold the lease, -2 when the job is another one; refreshes the TTL. */
const GUARD = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return -1 end
if redis.call('HGET', KEYS[2], 'id') ~= ARGV[2] then return -2 end
for i = 2, 4 do redis.call('EXPIRE', KEYS[i], ${JOB_TTL_SECONDS}) end
`;

const scripts = {
  renew: "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) end return 0",
  release: "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0",
  create: `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return -1 end
if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
redis.call('HSET', KEYS[2], 'id', ARGV[2], 'botId', ARGV[3], 'mode', ARGV[4], 'status', 'preparing',
  'creatorChatId', ARGV[5], 'locale', ARGV[6], 'text', ARGV[7], 'entities', ARGV[8], 'inflight', '',
  'total', 0, 'sent', 0, 'blocked', 0, 'failed', 0, 'unknown', 0, 'startedAt', ARGV[9], 'heartbeatAt', ARGV[9])
redis.call('EXPIRE', KEYS[2], ${JOB_TTL_SECONDS})
return 1`,
  push: `${GUARD}
if redis.call('HGET', KEYS[2], 'status') ~= 'preparing' then return -3 end
local queue = KEYS[3]
if ARGV[3] == 'private' then queue = KEYS[4] end
for i = 4, #ARGV do redis.call('RPUSH', queue, ARGV[i]) end
redis.call('EXPIRE', queue, ${JOB_TTL_SECONDS})
return 1`,
  start: `${GUARD}
if redis.call('HGET', KEYS[2], 'status') ~= 'preparing' then return -3 end
local total = redis.call('LLEN', KEYS[3]) + redis.call('LLEN', KEYS[4])
redis.call('HSET', KEYS[2], 'status', 'running', 'total', total, 'heartbeatAt', ARGV[3])
return total`,
  next: `${GUARD}
if redis.call('HGET', KEYS[2], 'status') ~= 'running' then return {'stop'} end
local mode = redis.call('HGET', KEYS[2], 'mode')
if mode ~= 'live' and mode ~= 'test' and mode ~= 'dry' then return {'stop'} end
if redis.call('HGET', KEYS[2], 'inflight') ~= '' then return {'stop'} end
local queue = 'supergroup'
local chatId = redis.call('LPOP', KEYS[3])
if not chatId then
  queue = 'private'
  chatId = redis.call('LPOP', KEYS[4])
end
if not chatId then return {'done'} end
redis.call('HSET', KEYS[2], 'inflight', chatId, 'heartbeatAt', ARGV[3])
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return {'send', chatId, queue}`,
  record: `${GUARD}
if redis.call('HGET', KEYS[2], 'inflight') == '' then return -3 end
redis.call('HSET', KEYS[2], 'inflight', '', 'heartbeatAt', ARGV[4])
redis.call('HINCRBY', KEYS[2], ARGV[3], 1)
local counts = redis.call('HMGET', KEYS[2], 'sent', 'blocked', 'failed', 'unknown')
return tonumber(counts[1]) + tonumber(counts[2]) + tonumber(counts[3]) + tonumber(counts[4])`,
  requeue: `${GUARD}
local chatId = redis.call('HGET', KEYS[2], 'inflight')
if chatId == '' then return 0 end
local queue = KEYS[3]
if ARGV[3] == 'private' then queue = KEYS[4] end
redis.call('LPUSH', queue, chatId)
redis.call('HSET', KEYS[2], 'inflight', '')
return 1`,
  skipInflight: `${GUARD}
if redis.call('HGET', KEYS[2], 'inflight') == '' then return 0 end
redis.call('HSET', KEYS[2], 'inflight', '')
redis.call('HINCRBY', KEYS[2], 'unknown', 1)
return 1`,
  pause: `${GUARD}
if redis.call('HGET', KEYS[2], 'status') ~= 'running' then return 0 end
redis.call('HSET', KEYS[2], 'status', 'paused')
return 1`,
  remove: `${GUARD}
redis.call('DEL', KEYS[2], KEYS[3], KEYS[4])
return 1`,
  cancel: `
if redis.call('HGET', KEYS[2], 'id') ~= ARGV[1] then return 0 end
if redis.call('HGET', KEYS[2], 'botId') ~= ARGV[2] then return 0 end
redis.call('HSET', KEYS[2], 'status', 'cancelled')
redis.call('DEL', KEYS[3], KEYS[4])
return 1`,
  resume: `
if redis.call('HGET', KEYS[2], 'id') ~= ARGV[1] then return 0 end
if redis.call('HGET', KEYS[2], 'botId') ~= ARGV[2] then return 0 end
if redis.call('HGET', KEYS[2], 'status') ~= 'paused' then return 0 end
redis.call('HSET', KEYS[2], 'status', 'running', 'heartbeatAt', ARGV[3])
return 1`,
};

/**
 * Converts a Redis hash of the job into a typed job, or null when the hash is empty or incomplete.
 * @param hash - The raw `broadcast:job` hash
 * @param supergroupsLeft - Length of the supergroup queue
 * @param privateLeft - Length of the private queue
 * @returns The job or null
 */
function parseJob(hash: Record<string, string>, supergroupsLeft: number, privateLeft: number): BroadcastJob | null {
  if (!hash.id || !hash.status) {
    return null;
  }

  let entities: unknown[];

  try {
    entities = JSON.parse(hash.entities || '[]') as unknown[];
  } catch {
    entities = [];
  }

  return {
    id: hash.id,
    botId: Number(hash.botId),
    mode: hash.mode as BroadcastMode,
    status: hash.status as BroadcastStatus,
    creatorChatId: Number(hash.creatorChatId),
    locale: hash.locale || 'uk',
    text: hash.text ?? '',
    entities,
    inflight: hash.inflight ?? '',
    total: Number(hash.total ?? 0),
    sent: Number(hash.sent ?? 0),
    blocked: Number(hash.blocked ?? 0),
    failed: Number(hash.failed ?? 0),
    unknown: Number(hash.unknown ?? 0),
    startedAt: Number(hash.startedAt ?? 0),
    heartbeatAt: Number(hash.heartbeatAt ?? 0),
    supergroupsLeft,
    privateLeft,
  };
}

export class BroadcastStore {
  /**
   * Creates the store of one process.
   * @param redis - The Redis client
   * @param owner - The lease owner id of this process
   * @param leaseMs - Lease length; tests use a short one
   */
  constructor(
    private readonly redis: BroadcastRedis,
    readonly owner: string,
    private readonly leaseMs = LEASE_MS,
  ) {}

  /**
   * Runs a lease-checked script for the given job.
   * @param script - The script source
   * @param jobId - The job id
   * @param extra - Extra arguments after the owner and the job id
   * @returns The script reply
   */
  private guarded(script: string, jobId: string, extra: string[] = []) {
    return this.redis.eval(script, { keys: allKeys, arguments: [this.owner, jobId, ...extra] });
  }

  /**
   * Takes the lease when it is free.
   * @returns True when this process holds the lease now
   */
  async acquireLease(): Promise<boolean> {
    const reply = await this.redis.set(broadcastKeys.lock, this.owner, {
      condition: 'NX',
      expiration: { type: 'PX', value: this.leaseMs },
    });

    return reply === 'OK';
  }

  /**
   * Extends the lease when this process holds it.
   * @returns True when the lease is still held
   */
  async renewLease(): Promise<boolean> {
    return (await this.redis.eval(scripts.renew, { keys: [broadcastKeys.lock], arguments: [this.owner, String(this.leaseMs)] })) === 1;
  }

  /** Releases the lease when this process holds it. */
  async releaseLease(): Promise<void> {
    await this.redis.eval(scripts.release, { keys: [broadcastKeys.lock], arguments: [this.owner] });
  }

  /**
   * Reads the job and the queue lengths.
   * @returns The job, or null when there is none
   */
  async getJob(): Promise<BroadcastJob | null> {
    const [hash, supergroupsLeft, privateLeft] = await Promise.all([
      this.redis.hGetAll(broadcastKeys.job),
      this.redis.lLen(broadcastKeys.supergroupQueue),
      this.redis.lLen(broadcastKeys.privateQueue),
    ]);

    return parseJob(hash as Record<string, string>, supergroupsLeft, privateLeft);
  }

  /**
   * Creates a job in the preparing state; needs the lease.
   * @param job - The new job
   * @returns 'created', 'exists' when a job is already stored, or 'no-lease'
   */
  async createJob(job: NewBroadcastJob): Promise<'created' | 'exists' | 'no-lease'> {
    const reply = await this.redis.eval(scripts.create, {
      keys: allKeys,
      arguments: [
        this.owner,
        job.id,
        String(job.botId),
        job.mode,
        String(job.creatorChatId),
        job.locale,
        job.text,
        JSON.stringify(job.entities),
        String(job.now),
      ],
    });

    if (reply === 1) {
      return 'created';
    }

    return reply === 0 ? 'exists' : 'no-lease';
  }

  /**
   * Appends chat ids to a queue of a preparing job.
   * @param jobId - The job id
   * @param queue - The queue
   * @param chatIds - The chat ids
   * @returns True on success
   */
  async pushTargets(jobId: string, queue: BroadcastQueue, chatIds: string[]): Promise<boolean> {
    if (chatIds.length === 0) {
      return true;
    }

    return (await this.guarded(scripts.push, jobId, [queue, ...chatIds])) === 1;
  }

  /**
   * Moves a preparing job to running.
   * @param jobId - The job id
   * @param now - The current time in ms
   * @returns The number of target chats, or null when the job could not start
   */
  async startJob(jobId: string, now: number): Promise<number | null> {
    const reply = await this.guarded(scripts.start, jobId, [String(now)]);

    return typeof reply === 'number' && reply >= 0 ? reply : null;
  }

  /**
   * Takes the next chat, marks it in flight and resets the lease to its full length.
   * @param jobId - The job id
   * @param now - The current time in ms
   * @returns What the worker does next
   */
  async next(jobId: string, now: number): Promise<BroadcastStep> {
    const reply = await this.guarded(scripts.next, jobId, [String(now), String(this.leaseMs)]);

    if (Array.isArray(reply) && reply[0] === 'send') {
      return { kind: 'send', chatId: String(reply[1]), queue: reply[2] === 'private' ? 'private' : 'supergroup' };
    }

    if (Array.isArray(reply) && reply[0] === 'done') {
      return { kind: 'done' };
    }

    return { kind: 'stop' };
  }

  /**
   * Records the outcome of the chat in flight.
   * @param jobId - The job id
   * @param outcome - The outcome
   * @param now - The current time in ms
   * @returns The number of processed chats, or null when the write was refused
   */
  async record(jobId: string, outcome: BroadcastOutcome, now: number): Promise<number | null> {
    const reply = await this.guarded(scripts.record, jobId, [outcome, String(now)]);

    return typeof reply === 'number' && reply >= 0 ? reply : null;
  }

  /**
   * Puts the chat in flight back to the front of its queue; used when a send was not attempted to the end.
   * @param jobId - The job id
   * @param queue - The queue the chat came from
   */
  async requeue(jobId: string, queue: BroadcastQueue): Promise<void> {
    await this.guarded(scripts.requeue, jobId, [queue]);
  }

  /**
   * Counts a chat left in flight by a crash as unknown and clears it.
   * @param jobId - The job id
   * @returns True when a chat was in flight
   */
  async skipInflight(jobId: string): Promise<boolean> {
    return (await this.guarded(scripts.skipInflight, jobId)) === 1;
  }

  /**
   * Pauses a running job.
   * @param jobId - The job id
   * @returns True when the job is paused now
   */
  async pause(jobId: string): Promise<boolean> {
    return (await this.guarded(scripts.pause, jobId)) === 1;
  }

  /**
   * Deletes the job and its queues; needs the lease.
   * @param jobId - The job id
   * @returns True when deleted
   */
  async remove(jobId: string): Promise<boolean> {
    return (await this.guarded(scripts.remove, jobId)) === 1;
  }

  /**
   * Cancels a job of this bot and drops its queues; works without the lease.
   * @param jobId - The job id
   * @param botId - The bot id
   * @returns True when cancelled
   */
  async cancel(jobId: string, botId: number): Promise<boolean> {
    return (await this.redis.eval(scripts.cancel, { keys: allKeys, arguments: [jobId, String(botId)] })) === 1;
  }

  /**
   * Moves a paused job of this bot back to running; works without the lease.
   * @param jobId - The job id
   * @param botId - The bot id
   * @param now - The current time in ms
   * @returns True when resumed
   */
  async resume(jobId: string, botId: number, now: number): Promise<boolean> {
    return (await this.redis.eval(scripts.resume, { keys: allKeys, arguments: [jobId, String(botId), String(now)] })) === 1;
  }
}
