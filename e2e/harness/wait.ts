/**
 * Waits for a condition, checking it once per interval until the timeout ends.
 * @param check - Returns true when the condition holds.
 * @param timeoutMs - How long to wait.
 * @param intervalMs - The pause between checks.
 * @returns True when the condition held before the timeout.
 */
export const waitFor = async (check: () => Promise<boolean>, timeoutMs: number, intervalMs = 1000): Promise<boolean> => {
  if (await check()) {
    return true;
  }

  if (timeoutMs <= 0) {
    return false;
  }

  await new Promise<void>((resolve) => {
    setTimeout(resolve, intervalMs);
  });

  return waitFor(check, timeoutMs - intervalMs, intervalMs);
};
