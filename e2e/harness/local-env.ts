import { readFileSync, writeFileSync } from 'node:fs';

import { E2E_ENV_FILE } from './config';

/**
 * Sets one value in e2e/.local/.env and keeps every other line.
 * @param key - The variable name.
 * @param value - The new value.
 */
export const setLocalValue = (key: string, value: string) => {
  const lines = readFileSync(E2E_ENV_FILE, 'utf8').split('\n');
  const index = lines.findIndex((line) => line.startsWith(`${key}=`));

  if (index === -1) {
    lines.push(`${key}=${value}`);
  } else {
    lines.splice(index, 1, `${key}=${value}`);
  }

  writeFileSync(E2E_ENV_FILE, lines.join('\n'), { mode: 0o600 });
};
