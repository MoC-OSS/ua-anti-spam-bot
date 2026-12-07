import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { HarnessConfigError } from '../../e2e/harness/config';
import { readSessionString, writeSessionString } from '../../e2e/harness/session-store';

describe('session-store', () => {
  let directory = '';

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'e2e-session-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('stops when the session file is missing', async () => {
    await expect(readSessionString(path.join(directory, 'missing.txt'))).rejects.toThrow(HarnessConfigError);
  });

  it('writes the session for the file owner only', async () => {
    const file = path.join(directory, 'session', 'owner.txt');

    await writeSessionString(file, 'session-value');

    expect(await readFile(file, 'utf8')).toBe('session-value');
    const fileStat = await stat(file);
    const directoryStat = await stat(path.dirname(file));

    expect(fileStat.mode & 0o777).toBe(0o600);
    expect(directoryStat.mode & 0o777).toBe(0o700);
    expect(await readSessionString(file)).toBe('session-value');
  });
});
