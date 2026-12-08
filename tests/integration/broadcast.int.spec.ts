/**
 * Runs against a real Redis 7 when REDIS_TEST_URL is set (CI sets it): start `redis:7-alpine` with
 * `docker compose up -d redis` and point REDIS_TEST_URL at it. Each test deletes the broadcast keys. The tests step through runs and crashes one after another, so they await in loops.
 */
/* eslint-disable no-await-in-loop, no-loop-func, sonarjs/pseudo-random */
import { randomUUID } from 'node:crypto';

import { GrammyError } from 'grammy';

import { createClient } from 'redis';

import type { BroadcastSleep } from '@services/broadcast/broadcast.sender';
import { sendBroadcastMessage } from '@services/broadcast/broadcast.sender';
import { startBroadcast } from '@services/broadcast/broadcast.service';
import type { BroadcastMode, BroadcastOutcome } from '@services/broadcast/broadcast.store';
import { broadcastKeys, BroadcastStore } from '@services/broadcast/broadcast.store';
import { BroadcastWorker } from '@services/broadcast/broadcast.worker';

const { mockChatBatches } = vi.hoisted(() => ({ mockChatBatches: vi.fn() }));

vi.mock('@db/redis.client', () => ({
  client: {},
  /**
   * Yields the sessions that the test sets.
   * @yields {unknown[]} One batch
   */
  async *iterateUniqueChatRecords() {
    yield* (mockChatBatches() as unknown[][]) ?? [];
  },
}));

vi.mock('@utils/logger.util', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const redisUrl = process.env.REDIS_TEST_URL;
const BOT_ID = 1001;
const CREATOR = 42;
const LEASE = 400;
const RENEW = 100;

type RedisClient = ReturnType<typeof createClient>;

const clients: RedisClient[] = [];

const connect = async (): Promise<RedisClient> => {
  const redis = createClient({ url: redisUrl });

  redis.on('error', () => {});
  await redis.connect();
  clients.push(redis);

  return redis;
};

const sessions = (supergroups: number, privates: number) => [
  ...Array.from({ length: supergroups }, (_, index) => ({ id: String(-1_000_000 - index), payload: { chatType: 'supergroup' } })),
  ...Array.from({ length: privates }, (_, index) => ({ id: String(5000 + index), payload: { chatType: 'private' } })),
  { id: '-77', payload: { chatType: 'supergroup', botRemoved: true } },
  { id: '-88', payload: { chatType: 'group' } },
];

const setChats = (list: unknown[]) => {
  mockChatBatches.mockImplementation(() => [list.slice(0, Math.ceil(list.length / 2)), [], list.slice(Math.ceil(list.length / 2))]);
};

interface Harness {
  worker: BroadcastWorker;
  store: BroadcastStore;
  redis: RedisClient;
}

const delivered: { chatId: string; worker: string }[] = [];
const notes: { key: string; parameters?: Record<string, number | string> }[] = [];

const texts = (_locale: string, key: string, parameters?: Record<string, number | string>) => {
  notes.push({ key, parameters });

  return key;
};

const makeWorker = async (
  name: string,
  send?: (chatId: string, sleep: BroadcastSleep) => Promise<BroadcastOutcome>,
  extra: Partial<ConstructorParameters<typeof BroadcastWorker>[0]> = {},
): Promise<Harness> => {
  const redis = await connect();
  const store = new BroadcastStore(redis, `${name}-${randomUUID()}`, LEASE);

  const worker = new BroadcastWorker({
    store,
    botId: BOT_ID,
    send: (chatId, _text, _entities, sleep) =>
      send
        ? send(chatId, sleep)
        : Promise.resolve().then(() => {
            delivered.push({ chatId, worker: name });

            return 'sent' as const;
          }),
    notify: () => Promise.resolve(),
    texts,
    paceMs: 0,
    pollMs: 50,
    renewMs: RENEW,
    ...extra,
  });

  return { worker, store, redis };
};

const start = async (mode: BroadcastMode, list: unknown[], botId = BOT_ID) => {
  setChats(list);
  const redis = await connect();

  return startBroadcast({
    store: new BroadcastStore(redis, `starter-${randomUUID()}`, LEASE),
    botId,
    mode,
    creatorChatId: CREATOR,
    locale: 'uk',
    text: 'Hello',
    entities: [],
    testTargets: { supergroup: ['-555'], private: [String(CREATOR)] },
    renewMs: RENEW,
  });
};

const waitFor = async (check: () => Promise<boolean> | boolean, timeoutMs = 10_000) => {
  const started = Date.now();

  while (!(await check())) {
    if (Date.now() - started > timeoutMs) {
      throw new Error('Timed out');
    }

    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
  }
};

const jobGone = (redis: RedisClient) => async () => (await redis.exists(broadcastKeys.job)) === 0;

const ids = () => delivered.map((entry) => entry.chatId);

describe.skipIf(!redisUrl)('broadcast with Redis', () => {
  let admin: RedisClient;
  const workers: BroadcastWorker[] = [];

  const track = (harness: Harness) => {
    workers.push(harness.worker);

    return harness;
  };

  beforeAll(async () => {
    admin = await connect();
  });

  beforeEach(async () => {
    await admin.del(Object.values(broadcastKeys));
    delivered.length = 0;
    notes.length = 0;
  });

  afterEach(async () => {
    await Promise.all(workers.splice(0).map((worker) => worker.stop()));
  });

  afterAll(async () => {
    await Promise.all(clients.map((redis) => redis.quit().catch(() => {})));
  });

  it('should send to every supergroup, then every private chat, once', async () => {
    const list = sessions(5, 4);

    expect(await start('live', list)).toEqual({ result: 'started', total: 9 });

    const { worker } = track(await makeWorker('a'));

    worker.start();
    await waitFor(jobGone(admin));

    expect(ids()).toEqual([...list.slice(0, 5), ...list.slice(5, 9)].map((session) => session.id));
    expect(notes.at(-1)).toMatchObject({ key: 'updates-summary', parameters: { sent: 9, total: 9, status: 'finished' } });
    // Fewer than 10 targets: no progress messages
    expect(notes.map((note) => note.key)).not.toContain('updates-progress');
    expect(await admin.exists(broadcastKeys.lock)).toBe(0);
  });

  it('should never send in a dry run', async () => {
    const send = vi.fn();

    await start('dry', sessions(30, 30));
    const { worker } = track(await makeWorker('dry', send));

    worker.start();
    await waitFor(jobGone(admin));

    expect(send).not.toHaveBeenCalled();
    expect(notes.at(-1)).toMatchObject({ key: 'updates-summary', parameters: { mode: 'dry', sent: 60, total: 60 } });
  });

  it('should send a test run only to the test chats', async () => {
    expect(await start('test', sessions(30, 30))).toEqual({ result: 'started', total: 2 });
    const { worker } = track(await makeWorker('test'));

    worker.start();
    await waitFor(jobGone(admin));

    expect(ids()).toEqual(['-555', String(CREATOR)]);
  });

  it('should refuse a second job while one exists', async () => {
    await start('live', sessions(2, 2));

    expect(await start('live', sessions(2, 2))).toEqual({ result: 'busy' });
  });

  it('should delete the job and send nothing when preparation fails', async () => {
    mockChatBatches.mockImplementation(() => {
      throw new Error('Redis read failed');
    });

    const redis = await connect();

    const result = await startBroadcast({
      store: new BroadcastStore(redis, 'starter', LEASE),
      botId: BOT_ID,
      mode: 'live',
      creatorChatId: CREATOR,
      locale: 'uk',
      text: 'Hello',
      entities: [],
      testTargets: { supergroup: [], private: [] },
    });

    expect(result.result).toBe('failed');
    expect(await admin.exists(Object.values(broadcastKeys))).toBe(0);
  });

  it('should delete a job left in preparation by a dead process and send nothing', async () => {
    const dead = new BroadcastStore(await connect(), 'dead', LEASE);

    await dead.acquireLease();

    await dead.createJob({
      id: 'j1',
      botId: BOT_ID,
      mode: 'live',
      creatorChatId: CREATOR,
      locale: 'uk',
      text: 'x',
      entities: [],
      now: Date.now(),
    });

    await dead.pushTargets('j1', 'private', ['1', '2']);
    // The dead process does not renew; its lease runs out
    const { worker } = track(await makeWorker('a'));

    worker.start();
    await waitFor(jobGone(admin));

    expect(delivered).toEqual([]);
    expect(notes.map((note) => note.key)).toContain('updates-prepare-failed');
  });

  it('should resume after crashes at random points without sending any chat twice', async () => {
    const list = sessions(150, 150);
    const runs = 25;

    for (let run = 0; run < runs; run += 1) {
      await admin.del(Object.values(broadcastKeys));
      delivered.length = 0;
      notes.length = 0;
      await start('live', list);

      let crashes = 0;
      let crashedHarness: Harness | null = null;

      // Up to three crashes per run, each at a random send, delivered or not before the crash
      while ((await admin.exists(broadcastKeys.job)) === 1) {
        const crashAt = crashes < 3 ? Math.floor(Math.random() * 60) + 1 : Infinity;
        let calls = 0;

        const harness: Harness = await makeWorker(`w${crashes}`, async (chatId) => {
          calls += 1;

          if (calls === crashAt) {
            if (Math.random() < 0.5) {
              delivered.push({ chatId, worker: `w${crashes}` });
            }

            // The process dies: its Redis connection drops and the send never returns
            harness.redis.destroy();

            return new Promise<BroadcastOutcome>(() => {});
          }

          delivered.push({ chatId, worker: `w${crashes}` });

          return 'sent';
        });

        crashedHarness = harness;
        harness.worker.start();

        await waitFor(async () => (await admin.exists(broadcastKeys.job)) === 0 || harness.redis.isOpen === false, 20_000);

        if (harness.redis.isOpen === false) {
          crashes += 1;
          // A dead process sends nothing more; stop() also clears its timers
          harness.worker.stop().catch(() => {});
        } else {
          await harness.worker.stop();
        }
      }

      const sentIds = ids();
      const unique = new Set(sentIds);

      const expected = list.filter(
        (session) => ['supergroup', 'private'].includes(session.payload.chatType) && !('botRemoved' in session.payload),
      );

      expect(unique.size, `run ${run}`).toBe(sentIds.length);
      expect(expected.length - unique.size, `run ${run} missed`).toBeLessThanOrEqual(crashes);
      expect(crashedHarness).not.toBeNull();
    }
  }, 120_000);

  it('should let only one of two live processes send', async () => {
    await start('live', sessions(40, 40));
    const first = track(await makeWorker('first'));
    const second = track(await makeWorker('second'));

    first.worker.start();
    second.worker.start();
    await waitFor(jobGone(admin));

    expect(new Set(ids()).size).toBe(80);
    expect(ids()).toHaveLength(80);
  });

  it('should stop sending when the lease is lost and let another process finish without repeats', async () => {
    await start('live', sessions(30, 30));
    let calls = 0;

    const first = track(
      await makeWorker('first', async (chatId) => {
        calls += 1;

        if (calls === 10) {
          // Another process took the lease after this one stalled
          await admin.set(broadcastKeys.lock, 'intruder', { expiration: { type: 'PX', value: LEASE } });
        }

        delivered.push({ chatId, worker: 'first' });

        return 'sent';
      }),
    );

    first.worker.start();
    await waitFor(async () => calls >= 10);
    await first.worker.idle();

    const sentByFirst = ids().length;

    expect(sentByFirst).toBeLessThanOrEqual(11);

    const second = track(await makeWorker('second'));

    second.worker.start();
    await waitFor(jobGone(admin));

    expect(new Set(ids()).size).toBe(ids().length);
    expect(ids().length).toBeGreaterThanOrEqual(59);
  });

  it('should pause a stale job and send nothing', async () => {
    await start('live', sessions(3, 3));
    await admin.hSet(broadcastKeys.job, 'heartbeatAt', String(Date.now() - 16 * 60 * 1000));
    const { worker } = track(await makeWorker('a'));

    worker.start();
    await waitFor(async () => (await admin.hGet(broadcastKeys.job, 'status')) === 'paused');
    await worker.idle();

    expect(delivered).toEqual([]);
    expect(notes.map((note) => note.key)).toContain('updates-paused-stale');
  });

  it('should send nothing for an unknown mode', async () => {
    await start('live', sessions(3, 3));
    await admin.hSet(broadcastKeys.job, 'mode', 'everyone');
    const { worker } = track(await makeWorker('a'));

    worker.start();

    await new Promise((resolve) => {
      setTimeout(resolve, 300);
    });

    expect(delivered).toEqual([]);
  });

  it('should send nothing for a job of another bot, and not cancel it', async () => {
    await start('live', sessions(3, 3), 999);
    const { worker, store } = track(await makeWorker('a'));
    const job = await store.getJob();

    worker.start();

    await new Promise((resolve) => {
      setTimeout(resolve, 300);
    });

    expect(delivered).toEqual([]);
    expect(await store.cancel(job!.id, BOT_ID)).toBe(false);
  });

  it('should stop when the job disappears during the run', async () => {
    await start('live', sessions(30, 30));
    let calls = 0;

    const { worker } = track(
      await makeWorker('a', async (chatId) => {
        calls += 1;

        if (calls === 5) {
          await admin.del(broadcastKeys.job);
        }

        delivered.push({ chatId, worker: 'a' });

        return 'sent';
      }),
    );

    worker.start();
    await waitFor(async () => calls >= 5);
    await worker.idle();

    expect(ids()).toHaveLength(5);
  });

  it('should cancel a running job from the creator command and finish with a summary', async () => {
    await start('live', sessions(50, 50));
    let calls = 0;

    const { worker, store } = track(
      await makeWorker('a', async (chatId) => {
        calls += 1;
        delivered.push({ chatId, worker: 'a' });

        await new Promise((resolve) => {
          setTimeout(resolve, 5);
        });

        return 'sent';
      }),
    );

    worker.start();
    await waitFor(async () => calls >= 3);
    const job = await store.getJob();

    expect(await store.cancel(job!.id, BOT_ID)).toBe(true);
    await waitFor(jobGone(admin));

    expect(ids().length).toBeLessThan(100);
    expect(notes.at(-1)).toMatchObject({ key: 'updates-summary', parameters: { status: 'cancelled' } });
  });

  it('should finish a cancelled job that a crash left with a chat in flight', async () => {
    await start('live', sessions(3, 3));
    // A crashed process took a chat and never recorded it
    const chatId = await admin.lPop(broadcastKeys.supergroupQueue);

    await admin.hSet(broadcastKeys.job, 'inflight', chatId!);
    const { worker, store } = track(await makeWorker('a'));
    const job = await store.getJob();

    expect(await store.cancel(job!.id, BOT_ID)).toBe(true);
    worker.start();
    await waitFor(jobGone(admin));

    expect(delivered).toEqual([]);
    expect(notes.at(-1)).toMatchObject({ key: 'updates-summary', parameters: { status: 'cancelled', unknown: 1 } });
  });

  it('should tell about a resume once per job, not on every pass', async () => {
    await start('live', sessions(3, 3));
    await admin.hSet(broadcastKeys.job, 'sent', '1');
    const { worker } = track(await makeWorker('a'));

    worker.wake();
    await worker.idle();

    expect(notes.filter((note) => note.key === 'updates-resumed')).toHaveLength(1);
  });

  it('should stop during a 429 wait within 2 s and keep the chat in the queue', async () => {
    await start('live', sessions(3, 3));

    const api = {
      sendMessage: vi
        .fn()
        .mockRejectedValue(
          new GrammyError(
            'Too Many Requests',
            { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 30 } },
            'sendMessage',
            {},
          ),
        ),
    };

    const { worker } = await makeWorker('a', (chatId, sleep) => sendBroadcastMessage(api as never, chatId, 'Hello', [], sleep));

    worker.start();
    await waitFor(() => api.sendMessage.mock.calls.length > 0);

    const stopStarted = Date.now();

    await worker.stop();

    expect(Date.now() - stopStarted).toBeLessThan(2000);
    expect(await admin.lLen(broadcastKeys.supergroupQueue)).toBe(3);
    expect(await admin.lLen(broadcastKeys.privateQueue)).toBe(3);
    expect(await admin.hGet(broadcastKeys.job, 'inflight')).toBe('');
    expect(await admin.exists(broadcastKeys.lock)).toBe(0);
  });

  it('should resume a paused job only after /updates_resume', async () => {
    await start('live', sessions(2, 2));
    await admin.hSet(broadcastKeys.job, 'status', 'paused');
    const { worker, store } = track(await makeWorker('a'));

    worker.start();

    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });

    expect(delivered).toEqual([]);

    const job = await store.getJob();

    expect(await store.resume(job!.id, BOT_ID, Date.now())).toBe(true);
    await waitFor(jobGone(admin));

    expect(ids()).toHaveLength(4);
  });
});
