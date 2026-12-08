import type { Server } from 'node:http';

import type { ShutdownDependencies, ShutdownResources } from '@bot/shutdown';
import { buildShutdownSteps, createShutdown, SHUTDOWN_TIMEOUT_MS } from '@bot/shutdown';

import { logger } from '@utils/logger.util';

vi.mock('@utils/logger.util', () => ({ logger: { info: vi.fn(), error: vi.fn() } }));

describe('createShutdown', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should run the steps in order and then exit with code 0', async () => {
    const calls: string[] = [];
    const exit = vi.fn((code: number) => calls.push(`exit ${code}`));

    const step = (name: string) => ({
      name,
      run: () =>
        new Promise<void>((resolve) => {
          setTimeout(() => {
            calls.push(name);
            resolve();
          }, 10);
        }),
    });

    const shutdown = createShutdown({ steps: [step('runner'), step('worker'), step('server'), step('redis')], exit });
    const done = shutdown('SIGTERM');

    await vi.runAllTimersAsync();
    await done;

    expect(calls).toEqual(['runner', 'worker', 'server', 'redis', 'exit 0']);
    expect(logger.info).toHaveBeenCalledWith('Shutdown step "runner"...');
    expect(logger.info).toHaveBeenCalledWith('Shutdown step "redis"...');
  });

  it('should run the next steps after a failed step', async () => {
    const exit = vi.fn();
    const last = vi.fn();

    const shutdown = createShutdown({
      steps: [
        {
          name: 'fails',
          run: () => {
            throw new Error('boom');
          },
        },
        { name: 'rejects', run: () => Promise.reject(new Error('boom')) },
        { name: 'last', run: last },
      ],
      exit,
    });

    await shutdown('SIGTERM');

    expect(last).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  it('should run the steps once when a second signal comes', async () => {
    const exit = vi.fn();
    const run = vi.fn(() => Promise.resolve());
    const shutdown = createShutdown({ steps: [{ name: 'runner', run }], exit });

    const first = shutdown('SIGINT');
    const second = shutdown('SIGTERM');

    expect(second).toBe(first);
    await Promise.all([first, second]);
    await shutdown('SIGTERM');

    expect(run).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  it('should exit with code 1 when a step hangs past the time limit', async () => {
    const exit = vi.fn();
    const after = vi.fn();

    let release: (() => void) | undefined;

    const shutdown = createShutdown({
      steps: [
        {
          name: 'hangs',
          run: () =>
            new Promise<void>((resolve) => {
              release = resolve;
            }),
        },
        { name: 'after', run: after },
      ],
      exit,
    });

    const done = shutdown('SIGTERM');

    await vi.advanceTimersByTimeAsync(SHUTDOWN_TIMEOUT_MS - 1);
    expect(exit).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);

    // A step that ends after the time limit does not exit a second time
    release?.();
    await done;

    expect(after).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('should use a custom time limit', async () => {
    const exit = vi.fn();

    createShutdown({ steps: [{ name: 'hangs', run: () => new Promise(() => {}) }], timeoutMs: 50, exit })('SIGTERM');

    await vi.advanceTimersByTimeAsync(50);

    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });
});

const createDependencies = (overrides: Partial<ShutdownDependencies> = {}) => {
  const calls: string[] = [];

  const redis = {
    isOpen: true,
    isReady: true,
    close: vi.fn(() => {
      calls.push('redis close');

      return Promise.resolve();
    }),
    destroy: vi.fn(() => {
      calls.push('redis destroy');
    }),
  };

  const disableAlarm = vi.fn(() => {
    calls.push('alarm');

    return Promise.resolve();
  });

  const dependencies: ShutdownDependencies = { resources: {}, isAlarmEnabled: true, disableAlarm, redis, ...overrides };

  return { calls, dependencies, redis, disableAlarm };
};

const runAll = async (dependencies: ShutdownDependencies) => {
  const steps = buildShutdownSteps(dependencies);

  await createShutdown({ steps, exit: vi.fn() })('SIGTERM');

  return steps.map((step) => step.name);
};

const createServer = (calls: string[], isListening = true) =>
  ({
    listening: isListening,
    close: (callback: (error?: Error) => void) => {
      calls.push('server');
      callback();
    },
  }) as unknown as Server;

describe('buildShutdownSteps', () => {
  it('should stop the runner and the worker together, then the server, the alarm service and Redis', async () => {
    const { calls, dependencies } = createDependencies();

    let finishRunner: (() => void) | undefined;

    const resources: ShutdownResources = {
      runner: {
        isRunning: () => true,
        stop: () =>
          new Promise<void>((resolve) => {
            calls.push('runner start');

            finishRunner = () => {
              calls.push('runner end');
              resolve();
            };
          }),
      },
      broadcastWorker: {
        stop: () => {
          calls.push('worker');
          finishRunner?.();

          return Promise.resolve();
        },
      },
      server: createServer(calls),
    };

    const names = await runAll({ ...dependencies, resources });

    expect(names).toEqual(['runner and broadcast worker', 'http server', 'alarm service', 'redis']);
    // The worker stops while the runner still stops
    expect(calls).toEqual(['runner start', 'worker', 'runner end', 'server', 'alarm', 'redis close']);
  });

  it('should skip what never started', async () => {
    const { calls, dependencies, redis } = createDependencies({
      redis: { isOpen: false, isReady: false, close: vi.fn(), destroy: vi.fn() },
    });

    await runAll({ ...dependencies, resources: { server: createServer([], false) } });

    expect(calls).toEqual(['alarm']);
    expect(redis.close).not.toHaveBeenCalled();
  });

  it('should not stop a runner that does not run', async () => {
    const stop = vi.fn();
    const { dependencies } = createDependencies();

    await runAll({ ...dependencies, resources: { runner: { isRunning: () => false, stop } } });

    expect(stop).not.toHaveBeenCalled();
  });

  it('should destroy a Redis client that is open but not ready', async () => {
    const { dependencies, redis } = createDependencies();

    redis.isReady = false;
    await runAll(dependencies);

    expect(redis.destroy).toHaveBeenCalledTimes(1);
    expect(redis.close).not.toHaveBeenCalled();
  });

  it('should have no alarm step when the alarm integration is switched off', async () => {
    const { dependencies, disableAlarm } = createDependencies({ isAlarmEnabled: false });

    const names = await runAll(dependencies);

    expect(names).toEqual(['runner and broadcast worker', 'http server', 'redis']);
    expect(disableAlarm).not.toHaveBeenCalled();
  });

  it('should stop the worker when the runner fails and report the failure', async () => {
    const workerStop = vi.fn(() => Promise.resolve());
    const { dependencies } = createDependencies();

    const [first] = buildShutdownSteps({
      ...dependencies,
      resources: {
        runner: { isRunning: () => true, stop: () => Promise.reject(new Error('runner')) },
        broadcastWorker: { stop: workerStop },
      },
    });

    await expect(Promise.resolve(first.run())).rejects.toThrow('Runner or broadcast worker stop failed');
    expect(workerStop).toHaveBeenCalledTimes(1);
  });

  it('should report a server that fails to close', async () => {
    const { dependencies } = createDependencies();

    const server = {
      listening: true,
      close: (callback: (error?: Error) => void) => callback(new Error('close')),
    } as unknown as Server;

    const [, serverStep] = buildShutdownSteps({ ...dependencies, resources: { server } });

    await expect(Promise.resolve(serverStep.run())).rejects.toThrow('close');
  });
});
