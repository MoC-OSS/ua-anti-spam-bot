/**
 * @module run-process
 * @description Runs a child process with a deadline and an abort signal; never rejects.
 */

import { spawn } from 'node:child_process';

const STDERR_TAIL = 500;

export interface ProcessResult {
  /** Exit code; null when killed or not started. */
  code: number | null;
  timedOut: boolean;
  aborted: boolean;
  /** Last 500 characters of stderr. */
  stderr: string;
}

export interface RunProcessOptions {
  timeoutMs: number;
  signal?: AbortSignal;
  onStdout?: (chunk: Buffer) => void;
}

/**
 * Runs a command and kills it at the deadline or on abort.
 * @param command - Executable path
 * @param parameters - Arguments
 * @param options - Deadline, abort signal and stdout handler
 * @param options.timeoutMs - Deadline in milliseconds
 * @param options.signal - Kills the child when aborted
 * @param options.onStdout - Receives stdout chunks
 * @returns How the process ended
 */
export function runProcess(
  command: string,
  parameters: string[],
  { timeoutMs, signal, onStdout }: RunProcessOptions,
): Promise<ProcessResult> {
  if (signal?.aborted) {
    return Promise.resolve({ code: null, timedOut: false, aborted: true, stderr: '' });
  }

  return new Promise((resolve) => {
    const child = spawn(command, parameters, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let hasTimedOut = false;
    let isAborted = false;

    const onAbort = () => {
      isAborted = true;
      child.kill('SIGKILL');
    };

    const timer = setTimeout(() => {
      hasTimedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    const finish = (code: number | null) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve({ code, timedOut: hasTimedOut, aborted: isAborted, stderr });
    };

    signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk: Buffer) => onStdout?.(chunk));

    child.stderr.on('data', (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-STDERR_TAIL);
    });

    child.on('error', (error) => {
      stderr = error.message.slice(-STDERR_TAIL);
      finish(null);
    });

    child.on('close', (code) => finish(code));
  });
}
