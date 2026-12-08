/**
 * @module broadcast.worker
 * @description Sends the `/updates` broadcast job from its Redis queues outside the update handlers, one process at a
 * time, and continues it after a restart.
 */

import type { MessageEntity } from 'grammy/types';

import { logger } from '@utils/logger.util';

import type { BroadcastSleep } from './broadcast.sender';
import { BroadcastAbortedError } from './broadcast.sender';
import type { BroadcastJob, BroadcastOutcome, BroadcastQueue, BroadcastStore } from './broadcast.store';

export const LIVE_PACE_MS = 200;

export const STALE_AFTER_MS = 15 * 60 * 1000;

/** A dry run sends nothing; the short pause keeps its Redis calls from crowding out the bot's own. */
export const DRY_PACE_MS = 10;

/** Below this many targets every 10 % step is about one chat, so progress messages would only add noise. */
export const MIN_PROGRESS_TARGETS = 10;

export type BroadcastResult = 'cancelled' | 'finished';

/**
 * The result that the summary shows.
 * @param job - The job that ends
 * @returns Cancelled for a cancelled job, finished otherwise
 */
export const getBroadcastResult = (job: Pick<BroadcastJob, 'status'>): BroadcastResult =>
  job.status === 'cancelled' ? 'cancelled' : 'finished';

export type BroadcastTexts = (locale: string, key: string, parameters?: Record<string, number | string>) => string;

export interface BroadcastWorkerOptions {
  store: BroadcastStore;
  botId: number;
  /** Sends one message for live and test jobs; dry jobs never call it */
  send: (chatId: string, text: string, entities: MessageEntity[], sleep: BroadcastSleep) => Promise<BroadcastOutcome>;
  notify: (chatId: number, text: string) => Promise<unknown>;
  texts: BroadcastTexts;
  now?: () => number;
  paceMs?: number;
  dryPaceMs?: number;
  pollMs?: number;
  renewMs?: number;
}

export interface BroadcastWorkerSendOneStep {
  chatId: string;
  queue: BroadcastQueue;
}

export class BroadcastWorker {
  private stopped = false;

  private active: Promise<void> | null = null;

  private pollTimer: ReturnType<typeof setInterval> | null = null;

  private renewTimer: ReturnType<typeof setInterval> | null = null;

  private leaseHeld = false;

  private abort = new AbortController();

  private warnedForeignJob = false;

  private readonly announcedJobIds = new Set<string>();

  private readonly now: () => number;

  /**
   * Creates the worker of one process.
   * @param options - Dependencies and timings
   */
  constructor(private readonly options: BroadcastWorkerOptions) {
    this.now = options.now ?? Date.now;
  }

  /** Checks for a job now and then every poll interval. */
  start(): void {
    this.wake();
    this.pollTimer = setInterval(() => this.wake(), this.options.pollMs ?? 30_000);
    this.pollTimer.unref?.();
  }

  /** Runs one pass unless one runs already; never throws. */
  wake(): void {
    if (this.stopped || this.active) {
      return;
    }

    this.active = this.runOnce()
      .catch((error: unknown) => {
        logger.error({ err: error }, 'Broadcast worker failed');
      })
      .finally(() => {
        this.active = null;
      });
  }

  /**
   * Stops after the current send and releases the lease; the queue stays.
   */
  async stop(): Promise<void> {
    this.stopped = true;
    this.abort.abort();

    if (this.pollTimer) {
      clearInterval(this.pollTimer);
    }

    await this.active;
  }

  /** Resolves when the current pass ends; for tests. */
  async idle(): Promise<void> {
    await this.active;
  }

  /**
   * Waits without blocking the stop.
   * @param ms - Milliseconds to wait
   */
  private readonly sleep: BroadcastSleep = (ms) =>
    new Promise<void>((resolve, reject) => {
      if (this.abort.signal.aborted) {
        reject(new BroadcastAbortedError());

        return;
      }

      let timer: ReturnType<typeof setTimeout> | undefined;

      const onAbort = () => {
        clearTimeout(timer);
        reject(new BroadcastAbortedError());
      };

      timer = setTimeout(() => {
        this.abort.signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);

      this.abort.signal.addEventListener('abort', onAbort, { once: true });
    });

  /**
   * Sends a message to the creator; a failure is logged only.
   * @param job - The job
   * @param key - The text key
   * @param parameters - The text parameters
   */
  private async tell(job: BroadcastJob, key: string, parameters?: Record<string, number | string>): Promise<void> {
    try {
      await this.options.notify(job.creatorChatId, this.options.texts(job.locale, key, parameters));
    } catch (error) {
      logger.error({ err: error }, 'Broadcast worker could not message the creator');
    }
  }

  /** Renews the lease on a timer while this process holds it. */
  private keepLease(): void {
    this.leaseHeld = true;

    this.renewTimer = setInterval(() => {
      this.options.store
        .renewLease()
        .then((held) => {
          this.leaseHeld = held && this.leaseHeld;
        })
        .catch(() => {
          this.leaseHeld = false;
        });
    }, this.options.renewMs ?? 20_000);

    this.renewTimer.unref?.();
  }

  /** Stops the renewal and releases the lease. */
  private async dropLease(): Promise<void> {
    if (this.renewTimer) {
      clearInterval(this.renewTimer);
      this.renewTimer = null;
    }

    this.leaseHeld = false;
    await this.options.store.releaseLease();
  }

  /** One pass: take the lease, check the job, send until done, stopped or paused. */
  private async runOnce(): Promise<void> {
    const { store, botId } = this.options;
    const found = await store.getJob();

    if (!found) {
      return;
    }

    if (found.botId !== botId) {
      if (!this.warnedForeignJob) {
        this.warnedForeignJob = true;
        logger.warn({ jobBotId: found.botId }, 'Broadcast job belongs to another bot; it is ignored');
      }

      return;
    }

    if (!(await store.acquireLease())) {
      return;
    }

    this.keepLease();

    try {
      // Read again under the lease: the job may have changed between the read and the lock
      const job = await store.getJob();

      if (!job || job.botId !== botId) {
        return;
      }

      await this.handle(job);
    } finally {
      await this.dropLease();
    }
  }

  /**
   * Acts on the job by its state.
   * @param job - The job, read under the lease
   */
  private async handle(job: BroadcastJob): Promise<void> {
    const { store } = this.options;

    if (job.status === 'preparing') {
      // The preparing process lost its lease, so it died before the job started
      await store.remove(job.id);
      await this.tell(job, 'updates-prepare-failed');

      return;
    }

    if (job.status === 'paused') {
      return;
    }

    if (job.status === 'running' && this.now() - job.heartbeatAt > STALE_AFTER_MS) {
      if (await store.pause(job.id)) {
        await this.tell(job, 'updates-paused-stale', {
          since: new Date(job.heartbeatAt).toISOString(),
          sent: job.sent,
          left: job.supergroupsLeft + job.privateLeft,
        });
      }

      return;
    }

    if (job.status === 'cancelled') {
      // A crash can leave a chat in flight; count it, so the cancelled job can finish
      await store.skipInflight(job.id);
    }

    if (job.status === 'running') {
      await this.continueRunning(job);
    }

    const after = await store.getJob();

    if (after && after.id === job.id && this.isFinished(after)) {
      await this.finish(after);
    }
  }

  /**
   * Counts a chat left in flight, tells the creator once about a resume, and sends.
   * @param job - The running job
   */
  private async continueRunning(job: BroadcastJob): Promise<void> {
    const isSkipped = await this.options.store.skipInflight(job.id);
    const processed = job.sent + job.blocked + job.failed + job.unknown;

    // Once per job in this process: a later pass after a lost lease renewal is not a restart
    if ((isSkipped || processed > 0) && !this.announcedJobIds.has(job.id)) {
      this.announcedJobIds.add(job.id);

      await this.tell(job, 'updates-resumed', {
        left: job.supergroupsLeft + job.privateLeft,
        unknown: job.unknown + (isSkipped ? 1 : 0),
      });
    }

    await this.send(job);
  }

  /**
   * Tells whether the job has nothing more to do.
   * @param job - The job
   * @returns True for a cancelled job, or a running job with empty queues and nothing in flight
   */
  private isFinished(job: BroadcastJob): boolean {
    if (job.status === 'cancelled') {
      return !job.inflight;
    }

    return job.status === 'running' && job.supergroupsLeft + job.privateLeft === 0 && !job.inflight;
  }

  /**
   * Sends to one chat; a stop during a 429 wait puts the chat back and returns null.
   * @param job - The running job
   * @param step - The chat to send to
   * @returns The outcome, or null when the worker stopped
   */
  private async sendOne(job: BroadcastJob, step: BroadcastWorkerSendOneStep): Promise<BroadcastOutcome | null> {
    if (job.mode === 'dry') {
      return 'sent';
    }

    try {
      return await this.options.send(step.chatId, job.text, job.entities as MessageEntity[], this.sleep);
    } catch (error) {
      if (error instanceof BroadcastAbortedError) {
        // Stopped during a 429 wait: the message was not sent, so the chat goes back to the queue
        await this.options.store.requeue(job.id, step.queue);

        return null;
      }

      logger.error({ err: error }, 'Broadcast send failed');

      return 'failed';
    }
  }

  /**
   * Waits until the next send may start; false when the worker stopped.
   * @param job - The running job
   * @param startedAt - When the last send started
   * @returns True when the loop continues
   */
  private async pace(job: BroadcastJob, startedAt: number): Promise<boolean> {
    const paceMs = job.mode === 'dry' ? (this.options.dryPaceMs ?? DRY_PACE_MS) : (this.options.paceMs ?? LIVE_PACE_MS);

    try {
      await this.sleep(Math.max(0, paceMs - (this.now() - startedAt)));

      return true;
    } catch {
      return false;
    }
  }

  /**
   * The send loop.
   * @param job - The running job
   */
  private async send(job: BroadcastJob): Promise<void> {
    const { store } = this.options;
    let lastDecile = job.total > 0 ? Math.floor(((job.sent + job.blocked + job.failed + job.unknown) * 10) / job.total) : 10;

    while (!this.stopped && this.leaseHeld) {
      const startedAt = this.now();
      // eslint-disable-next-line no-await-in-loop
      const step = await store.next(job.id, startedAt);

      if (step.kind !== 'send') {
        return;
      }

      // eslint-disable-next-line no-await-in-loop
      const outcome = await this.sendOne(job, step);
      // eslint-disable-next-line no-await-in-loop
      const processed = outcome === null ? null : await store.record(job.id, outcome, this.now());

      if (processed === null) {
        return;
      }

      const decile = Math.floor((processed * 10) / job.total);

      if (job.total >= MIN_PROGRESS_TARGETS && decile > lastDecile && decile < 10) {
        lastDecile = decile;
        // eslint-disable-next-line no-await-in-loop
        await this.tell(job, 'updates-progress', { finished: processed, total: job.total, type: job.mode });
      }

      // eslint-disable-next-line no-await-in-loop
      if (!(await this.pace(job, startedAt))) {
        return;
      }
    }
  }

  /**
   * Sends the summary and deletes the job.
   * @param job - The finished job
   */
  private async finish(job: BroadcastJob): Promise<void> {
    if (!(await this.options.store.remove(job.id))) {
      return;
    }

    await this.tell(job, 'updates-summary', {
      mode: job.mode,
      status: getBroadcastResult(job),
      total: job.total,
      sent: job.sent,
      blocked: job.blocked,
      failed: job.failed,
      unknown: job.unknown,
      minutes: Math.round((this.now() - job.startedAt) / 60_000),
      liveMinutes: Math.ceil((job.total * LIVE_PACE_MS) / 60_000),
    });
  }
}
