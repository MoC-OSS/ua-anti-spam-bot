import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { setLocalValue } from '@e2e/harness/local-env';
import { waitFor } from '@e2e/harness/wait';

describe(waitFor.name, () => {
  it('returns true once the check holds', async () => {
    let calls = 0;

    const check = async () => {
      calls += 1;

      return calls >= 2;
    };

    await expect(waitFor(check, 1000, 10)).resolves.toBe(true);
    expect(calls).toBe(2);
  });

  it('returns false after the deadline', async () => {
    const started = Date.now();

    await expect(waitFor(async () => false, 50, 10)).resolves.toBe(false);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe(setLocalValue.name, () => {
  let directory = '';
  let file = '';

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'e2e-env-'));
    file = path.join(directory, '.env');
    await writeFile(file, 'A=1\nCHAT=\nB=2', { mode: 0o644 });
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('replaces one value, keeps the other lines and makes the file private', async () => {
    setLocalValue('CHAT', '-100', file);

    const content = await readFile(file, 'utf8');
    const fileStat = await stat(file);

    expect(content).toBe('A=1\nCHAT=-100\nB=2');
    expect(fileStat.mode & 0o777).toBe(0o600);
  });

  it('adds a missing value', async () => {
    setLocalValue('NEW', 'x', file);

    const content = await readFile(file, 'utf8');

    expect(content.endsWith('\nNEW=x')).toBe(true);
  });
});
