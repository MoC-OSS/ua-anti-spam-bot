const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Waits for a condition, checking it once per interval until the deadline passes.
 * @param check - Returns true when the condition holds.
 * @param timeoutMs - How long to wait in total.
 * @param intervalMs - The pause between checks.
 * @returns True when the condition held before the deadline.
 */
export const waitFor = async (check: () => Promise<boolean>, timeoutMs: number, intervalMs = 1000): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;

  const attempt = async (): Promise<boolean> => {
    if (await check()) {
      return true;
    }

    if (Date.now() + intervalMs > deadline) {
      return false;
    }

    await pause(intervalMs);

    return attempt();
  };

  return attempt();
};
