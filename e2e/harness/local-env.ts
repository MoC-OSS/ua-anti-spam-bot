import { chmodSync, readFileSync, writeFileSync } from 'node:fs';

import { E2E_ENV_FILE } from './config';

/**
 * Sets one value in the local env file, keeps every other line, and keeps the file private.
 * @param key - The variable name.
 * @param value - The new value.
 * @param file - The env file; e2e/.local/.env by default.
 */
export const setLocalValue = (key: string, value: string, file = E2E_ENV_FILE) => {
  const lines = readFileSync(file, 'utf8').split('\n');
  const index = lines.findIndex((line) => line.startsWith(`${key}=`));

  if (index === -1) {
    lines.push(`${key}=${value}`);
  } else {
    lines.splice(index, 1, `${key}=${value}`);
  }

  writeFileSync(file, lines.join('\n'));
  chmodSync(file, 0o600);
};
