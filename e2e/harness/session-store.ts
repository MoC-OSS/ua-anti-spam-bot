import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { HarnessConfigError } from './config';

/**
 * Reads the owner's session string.
 * @param file - The session file path.
 * @returns The session string.
 */
export const readSessionString = async (file: string): Promise<string> => {
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    const content = await readFile(file, 'utf8');
    const value = content.trim();

    if (value) {
      return value;
    }
  } catch {
    // A missing file falls through to the same error as an empty one.
  }

  throw new HarnessConfigError('No Telegram session; run npm run e2e:login in your own terminal');
};

/**
 * Writes the session string with access for the file owner only.
 * @param file - The session file path.
 * @param value - The session string.
 */
export const writeSessionString = async (file: string, value: string): Promise<void> => {
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  await chmod(path.dirname(file), 0o700);
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  await writeFile(file, value, { mode: 0o600 });
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  await chmod(file, 0o600);
};

export const deleteSessionFile = async (file: string): Promise<void> => {
  await rm(file, { force: true });
};
