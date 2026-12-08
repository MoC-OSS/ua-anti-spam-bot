import type { BroadcastJob, BroadcastStep, BroadcastStore } from '@services/broadcast/broadcast.store';
import { BroadcastWorker, getBroadcastResult, MIN_PROGRESS_TARGETS } from '@services/broadcast/broadcast.worker';

vi.mock('@utils/logger.util', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const BOT_ID = 1001;

const createJob = (total: number, status: BroadcastJob['status'] = 'running'): BroadcastJob => ({
  id: 'job-1',
  botId: BOT_ID,
  mode: 'dry',
  status,
  creatorChatId: 42,
  locale: 'en',
  text: 'Hello',
  entities: [],
  inflight: '',
  total,
  sent: 0,
  blocked: 0,
  failed: 0,
  unknown: 0,
  startedAt: 0,
  heartbeatAt: 0,
  supergroupsLeft: total,
  privateLeft: 0,
});

/**
 * An in-memory store with one job, enough for the worker's send loop.
 * @param initial - The job
 * @returns The store
 */
const createStore = (initial: BroadcastJob) => {
  let job: BroadcastJob | null = { ...initial };

  const store = {
    getJob: () => Promise.resolve(job && { ...job }),
    acquireLease: () => Promise.resolve(true),
    renewLease: () => Promise.resolve(true),
    releaseLease: () => Promise.resolve(),
    skipInflight: () => Promise.resolve(false),
    next: (): Promise<BroadcastStep> => {
      if (!job || job.supergroupsLeft === 0) {
        return Promise.resolve({ kind: 'done' });
      }

      job.supergroupsLeft -= 1;
      job.inflight = String(-job.supergroupsLeft);

      return Promise.resolve({ kind: 'send', chatId: job.inflight, queue: 'supergroup' });
    },
    record: () => {
      if (!job) {
        return Promise.resolve(null);
      }

      job.sent += 1;
      job.inflight = '';

      return Promise.resolve(job.sent);
    },
    remove: () => {
      const didExist = !!job;

      job = null;

      return Promise.resolve(didExist);
    },
  };

  return store as unknown as BroadcastStore;
};

const run = async (job: BroadcastJob) => {
  const notes: { key: string; parameters?: Record<string, number | string> }[] = [];

  const worker = new BroadcastWorker({
    store: createStore(job),
    botId: BOT_ID,
    send: vi.fn(),
    notify: () => Promise.resolve(),
    texts: (_locale, key, parameters) => {
      notes.push({ key, parameters });

      return key;
    },
    dryPaceMs: 0,
    now: () => 0,
  });

  worker.wake();
  await worker.idle();
  await worker.stop();

  return notes;
};

describe('BroadcastWorker texts', () => {
  it('should send no progress message for a job with fewer than 10 targets', async () => {
    const notes = await run(createJob(MIN_PROGRESS_TARGETS - 1));

    expect(notes.map((note) => note.key)).toEqual(['updates-summary']);
  });

  it('should send progress every 10 % for a job with 10 targets', async () => {
    const notes = await run(createJob(MIN_PROGRESS_TARGETS));
    const progress = notes.filter((note) => note.key === 'updates-progress');

    expect(progress.map((note) => note.parameters?.finished)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(notes.at(-1)?.key).toBe('updates-summary');
  });

  it('should report a finished job as finished', async () => {
    const notes = await run(createJob(3));

    expect(notes.at(-1)).toMatchObject({ key: 'updates-summary', parameters: { status: 'finished', sent: 3, total: 3 } });
  });

  it('should report a cancelled job as cancelled', async () => {
    const notes = await run(createJob(3, 'cancelled'));

    expect(notes.at(-1)).toMatchObject({ key: 'updates-summary', parameters: { status: 'cancelled', sent: 0 } });
  });
});

describe('getBroadcastResult', () => {
  it('should map every job state to finished or cancelled', () => {
    expect(getBroadcastResult({ status: 'running' })).toBe('finished');
    expect(getBroadcastResult({ status: 'cancelled' })).toBe('cancelled');
  });
});
