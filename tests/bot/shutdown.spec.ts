import { createShutdown, SHUTDOWN_TIMEOUT_MS } from '@bot/shutdown';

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
