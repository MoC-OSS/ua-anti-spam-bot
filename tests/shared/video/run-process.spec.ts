import { runProcess } from '@video/run-process';

const node = process.execPath;

describe('runProcess', () => {
  it('streams stdout and reports a clean exit', async () => {
    const chunks: Buffer[] = [];

    const result = await runProcess(node, ['-e', 'process.stdout.write("abc")'], {
      timeoutMs: 5000,
      onStdout: (chunk) => chunks.push(chunk),
    });

    expect(Buffer.concat(chunks).toString()).toBe('abc');
    expect(result).toEqual({ code: 0, timedOut: false, aborted: false, stderr: '' });
  });

  it('keeps the stderr tail of a failing process', async () => {
    const result = await runProcess(node, ['-e', 'process.stderr.write("x".repeat(600)); process.exit(3)'], { timeoutMs: 5000 });

    expect(result.code).toBe(3);
    expect(result.stderr).toHaveLength(500);
  });

  it('kills the process at the deadline', async () => {
    const result = await runProcess(node, ['-e', 'setTimeout(() => {}, 10000)'], { timeoutMs: 100 });

    expect(result.timedOut).toBe(true);
    expect(result.code).not.toBe(0);
  });

  it('kills the process when the signal aborts', async () => {
    const controller = new AbortController();
    const running = runProcess(node, ['-e', 'setTimeout(() => {}, 10000)'], { timeoutMs: 5000, signal: controller.signal });

    controller.abort();

    await expect(running).resolves.toMatchObject({ aborted: true });
  });

  it('does not start when the signal already aborted', async () => {
    await expect(runProcess(node, ['-e', ''], { timeoutMs: 5000, signal: AbortSignal.abort() })).resolves.toMatchObject({
      aborted: true,
      code: null,
    });
  });

  it('reports a command that cannot start', async () => {
    const result = await runProcess('/nonexistent/binary', [], { timeoutMs: 1000 });

    expect(result.code).toBeNull();
    expect(result.stderr).toContain('ENOENT');
  });
});
