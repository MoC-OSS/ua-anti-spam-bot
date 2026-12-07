/**
 * Writes one line for the owner's terminal. Callers pass text that holds no secret or redacted text.
 * @param text - The line to print.
 */
export const printLine = (text: string) => {
  process.stdout.write(`${text}\n`);
};
