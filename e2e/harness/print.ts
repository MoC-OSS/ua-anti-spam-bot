/**
 * Writes one line for the owner's terminal. Callers pass text that holds no secret or redacted text.
 * @param text - The line to print.
 */
export const printLine = (text: string) => {
  process.stdout.write(`${text}\n`);
};

/**
 * Describes an error for the terminal: harness config errors carry fixed text, any other error shows only its type.
 * @param error - The caught error.
 * @returns A line that holds no secret.
 */
export const describeError = (error: unknown) => {
  if (error instanceof Error && error.name === 'HarnessConfigError') {
    return error.message;
  }

  return error instanceof Error ? error.name : 'unknown error';
};
