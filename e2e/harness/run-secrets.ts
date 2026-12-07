import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { E2E_LOCAL_DIR, E2E_SESSION_FILE, readLocalValues } from './config';
import { OWNER_IDS_FILE_NAME } from './constants';
import { collectSecrets, createRedactor } from './redact';

const ownerIdsFile = path.join(E2E_LOCAL_DIR, OWNER_IDS_FILE_NAME);

const readOptional = (file: string) => {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
};

/**
 * Keeps the owner's identifiers in the local folder, so the reporter process can hide them too.
 * @param ids - The owner's names, username and id.
 */
export const saveOwnerIdentifiers = (ids: readonly string[]) => {
  writeFileSync(ownerIdsFile, JSON.stringify(ids), { mode: 0o600 });
};

/**
 * Builds a redactor from every local secret the run knows about.
 * @param extras - Values known only in the current process.
 * @returns The redact function.
 */
export const createRunRedactor = (extras: readonly string[] = []) => {
  const ownerIds = readOptional(ownerIdsFile);

  const values = (() => {
    try {
      return readLocalValues();
    } catch {
      return {};
    }
  })();

  return createRedactor(
    collectSecrets(values, [readOptional(E2E_SESSION_FILE), ...(ownerIds ? (JSON.parse(ownerIds) as string[]) : []), ...extras]),
  );
};
