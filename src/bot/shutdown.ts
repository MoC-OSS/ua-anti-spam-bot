/**
 * @module shutdown
 * @description Stops the bot process on a termination signal: runs the steps in order, then exits.
 */

import type { Server } from 'node:http';

import { logger } from '@utils/logger.util';

export const SHUTDOWN_TIMEOUT_MS = 10_000;

export interface ShutdownStep {
  name: string;
  run: () => unknown;
}

export interface ShutdownResourcesRunner {
  isRunning: () => boolean;
  stop: () => Promise<void>;
}

export interface ShutdownResourcesBroadcastWorker {
  stop: () => Promise<void>;
}

/** What the bot process has started so far; startup fills it in as each part becomes available. */
export interface ShutdownResources {
  runner?: ShutdownResourcesRunner;
  broadcastWorker?: ShutdownResourcesBroadcastWorker;
  server?: Server;
}

export interface ShutdownDependenciesRedis {
  isOpen: boolean;
  isReady: boolean;
  close: () => Promise<void>;
  destroy: () => void;
}

export interface ShutdownDependencies {
  resources: ShutdownResources;
  isAlarmEnabled: boolean;
  disableAlarm: () => Promise<void>;
  redis: ShutdownDependenciesRedis;
}

/**
 * Stops accepting connections and resolves when the requests in flight end.
 * @param server - The HTTP server to close
 * @returns A promise that resolves when the server is closed
 */
export const closeServer = (server: Server): Promise<void> =>
  new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });

/**
 * The shutdown steps of the bot process. Each step reads the resources when it runs and skips what never started.
 * @param dependencies - The resources and clients to stop
 * @param dependencies.resources - What the process started so far
 * @param dependencies.isAlarmEnabled - False when DISABLE_ALARM_API switches the alarm subscriber off
 * @param dependencies.disableAlarm - Closes the alarm subscriber
 * @param dependencies.redis - The main Redis client
 * @returns The steps in order
 */
export function buildShutdownSteps({ resources, isAlarmEnabled, disableAlarm, redis }: ShutdownDependencies): ShutdownStep[] {
  const steps: ShutdownStep[] = [
    {
      // In parallel, so a runner that waits for its fetch does not take the worker's time to release the lease
      name: 'runner and broadcast worker',
      run: async () => {
        const { runner, broadcastWorker } = resources;

        const results = await Promise.allSettled([
          runner?.isRunning() ? runner.stop() : undefined,
          broadcastWorker ? broadcastWorker.stop() : undefined,
        ]);

        const errors = results.filter((result) => result.status === 'rejected').map((result) => result.reason as unknown);

        if (errors.length > 0) {
          throw new AggregateError(errors, 'Runner or broadcast worker stop failed');
        }
      },
    },
    {
      name: 'http server',
      run: () => (resources.server?.listening ? closeServer(resources.server) : undefined),
    },
  ];

  if (isAlarmEnabled) {
    steps.push({ name: 'alarm service', run: disableAlarm });
  }

  steps.push({
    name: 'redis',
    // close() waits for pending commands; a client that is not ready would wait in its offline queue
    run: async () => {
      if (redis.isReady) {
        await redis.close();
      } else if (redis.isOpen) {
        redis.destroy();
      }
    },
  });

  return steps;
}

export interface CreateShutdownOptions {
  steps: ShutdownStep[];
  timeoutMs?: number;
  exit?: (code: number) => void;
}

/**
 * Creates the shutdown handler of one process.
 * @param options - Shutdown options
 * @param options.steps - The steps, run one after another
 * @param options.timeoutMs - The time limit; past it the process exits with code 1
 * @param options.exit - Ends the process with an exit code
 * @returns A handler that runs the steps once, however often it is called
 */
export function createShutdown({ steps, timeoutMs = SHUTDOWN_TIMEOUT_MS, exit = process.exit }: CreateShutdownOptions) {
  let running: Promise<void> | null = null;

  const runSteps = async (signal: string) => {
    logger.info(`Received ${signal}, shutting down...`);

    let isTimedOut = false;

    const timer = setTimeout(() => {
      isTimedOut = true;
      logger.error(`Shutdown did not end in ${timeoutMs} ms, exiting with code 1`);
      exit(1);
    }, timeoutMs);

    const runFrom = async (index: number): Promise<void> => {
      const step = steps.at(index);

      if (!step) {
        return;
      }

      logger.info(`Shutdown step "${step.name}"...`);

      try {
        await step.run();
      } catch (error) {
        logger.error({ err: error }, `Shutdown step "${step.name}" failed`);
      }

      await runFrom(index + 1);
    };

    await runFrom(0);

    clearTimeout(timer);

    if (isTimedOut) {
      return;
    }

    logger.info('Shutdown complete');
    exit(0);
  };

  return (signal: string): Promise<void> => {
    if (running) {
      logger.info(`Received ${signal} during shutdown, ignored`);
    } else {
      running = runSteps(signal);
    }

    return running;
  };
}
