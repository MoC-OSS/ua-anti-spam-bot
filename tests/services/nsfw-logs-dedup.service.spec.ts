import { client } from '@db/redis.client';

import { buildMessageLink, NsfwLogsDedup } from '@services/nsfw-logs-dedup.service';

vi.mock('@db/redis.client', () => ({
  client: { get: vi.fn(), set: vi.fn(), eval: vi.fn() },
}));

const store = new Map<string, string>();

/** In-memory Redis with the compare-and-set / compare-and-delete scripts of the service. */
const installStore = () => {
  vi.mocked(client.set)
    .mockReset()
    .mockImplementation((async (key: string, value: string, options: Record<string, unknown>) => {
      if (options['NX'] && store.has(key)) {
        return null;
      }

      store.set(key, value);

      return 'OK';
    }) as never);

  vi.mocked(client.get)
    .mockReset()
    .mockImplementation((async (key: string) => store.get(key) ?? null) as never);

  vi.mocked(client.eval)
    .mockReset()
    .mockImplementation((async (script: string, { keys, arguments: values }: { keys: string[]; arguments: string[] }) => {
      const [key] = keys;

      if (store.get(key) !== values[0]) {
        return 0;
      }

      if (script.includes("'del'")) {
        store.delete(key);
      } else {
        store.set(key, values[1]);
      }

      return 1;
    }) as never);
};

describe('NsfwLogsDedup', () => {
  const dedup = new NsfwLogsDedup();

  beforeEach(() => {
    store.clear();
    installStore();
  });

  it('claims both keys for 30 days with an owner token on the first occurrence', async () => {
    const claim = await dedup.claim('file1', 'abcd');

    expect(claim).toMatchObject({ isRepeat: false, keys: ['nsfw:log:fu:file1', 'nsfw:log:ph:abcd'] });
    expect(store.get('nsfw:log:fu:file1')).toBe(`pending:${claim.token}`);
    expect(client.set).toHaveBeenCalledWith('nsfw:log:fu:file1', `pending:${claim.token}`, { NX: true, EX: 2_592_000 });
  });

  it('marks the same file id as a repeat with the first link', async () => {
    await dedup.confirm(await dedup.claim('file1', 'abcd'), 'https://t.me/c/1/2/3');

    await expect(dedup.claim('file1', 'abcd')).resolves.toMatchObject({ isRepeat: true, firstLink: 'https://t.me/c/1/2/3', keys: [] });
  });

  it('marks another upload with the same hash as a repeat and aliases its file key to the first link', async () => {
    await dedup.confirm(await dedup.claim('file1', 'abcd'), 'https://t.me/c/1/2/3');

    await expect(dedup.claim('file2', 'abcd')).resolves.toMatchObject({ isRepeat: true, firstLink: 'https://t.me/c/1/2/3', keys: [] });
    expect(store.get('nsfw:log:fu:file2')).toBe('https://t.me/c/1/2/3');
  });

  it('drops its own file key on a hash hit while the first entry is pending', async () => {
    await dedup.claim('file1', 'abcd');

    await expect(dedup.claim('file2', 'abcd')).resolves.toMatchObject({ isRepeat: true, firstLink: undefined, keys: [] });
    expect(store.has('nsfw:log:fu:file2')).toBe(false);
  });

  it('reports a repeat without a link while the first entry is in flight', async () => {
    await dedup.claim('file1', null);

    await expect(dedup.claim('file1', null)).resolves.toMatchObject({ isRepeat: true, firstLink: undefined, keys: [] });
  });

  it('uses only the file key without a hash', async () => {
    await expect(dedup.claim('file1', null)).resolves.toMatchObject({ isRepeat: false, keys: ['nsfw:log:fu:file1'] });
  });

  it('releases only its own keys', async () => {
    const claim = await dedup.claim('file1', 'abcd');

    store.set('nsfw:log:ph:abcd', 'pending:someone-else');
    await dedup.release(claim);

    expect(store.has('nsfw:log:fu:file1')).toBe(false);
    expect(store.get('nsfw:log:ph:abcd')).toBe('pending:someone-else');
    await expect(dedup.claim('file1', null)).resolves.toMatchObject({ isRepeat: false });
  });

  it('confirms only its own keys', async () => {
    const claim = await dedup.claim('file1', 'abcd');

    store.set('nsfw:log:ph:abcd', 'https://t.me/c/1/2/99');
    await dedup.confirm(claim, 'https://t.me/c/1/2/3');

    expect(store.get('nsfw:log:fu:file1')).toBe('https://t.me/c/1/2/3');
    expect(store.get('nsfw:log:ph:abcd')).toBe('https://t.me/c/1/2/99');
  });

  it('returns the keys it owns when Redis fails mid-claim, so the caller can confirm or release them', async () => {
    const originalSet = vi.mocked(client.set).getMockImplementation();

    vi.mocked(client.set).mockImplementation((async (key: string, value: string, options: Record<string, unknown>) => {
      if (key.startsWith('nsfw:log:ph:')) {
        throw new Error('down');
      }

      return originalSet?.(key as never, value as never, options as never);
    }) as never);

    const claim = await dedup.claim('file1', 'abcd');

    expect(claim).toMatchObject({ isRepeat: false, keys: ['nsfw:log:fu:file1'] });

    await dedup.release(claim);

    expect(store.has('nsfw:log:fu:file1')).toBe(false);
  });

  it('fails open when Redis is down', async () => {
    vi.mocked(client.set).mockRejectedValue(new Error('down'));
    vi.mocked(client.eval).mockRejectedValue(new Error('down'));

    const claim = await dedup.claim('file1', 'abcd');

    expect(claim).toMatchObject({ isRepeat: false, keys: [] });
    await expect(dedup.confirm({ ...claim, keys: ['k'] }, 'link')).resolves.toBeUndefined();
    await expect(dedup.release({ ...claim, keys: ['k'] })).resolves.toBeUndefined();
  });

  it('builds a topic message link', () => {
    expect(buildMessageLink(-1_002_169_799_987, 36, 15)).toBe('https://t.me/c/2169799987/36/15');
  });
});
