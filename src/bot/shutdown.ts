/**
 * @module shutdown
 * @description Stops the bot process on a termination signal: runs the steps in order, then exits.
 */

import { logger } from '@utils/logger.util';

export const SHUTDOWN_TIMEOUT_MS = 10_000;

export interface ShutdownStep {
  name: string;
  run: () => unknown;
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
