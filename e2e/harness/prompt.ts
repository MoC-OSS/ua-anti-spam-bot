import { createInterface } from 'node:readline';

/**
 * Asks a question in the terminal without echoing the answer.
 * @param question - The prompt text.
 * @returns The trimmed answer.
 */
export const askHidden = (question: string): Promise<string> =>
  new Promise((resolve) => {
    const readline = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const output = readline as unknown as { _writeToOutput: (text: string) => void };
    let isPromptShown = false;

    output._writeToOutput = (text: string) => {
      if (!isPromptShown) {
        isPromptShown = true;
        process.stdout.write(text);
      }
    };

    readline.question(question, (answer) => {
      readline.close();
      process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
