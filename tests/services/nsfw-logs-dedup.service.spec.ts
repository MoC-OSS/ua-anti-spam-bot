import { client } from '@db/redis.client';

import { buildMessageLink, NsfwLogsDedup } from '@services/nsfw-logs-dedup.service';

vi.mock('@db/redis.client', () => ({
  client: { get: vi.fn(), set: vi.fn(), del: vi.fn() },
}));

const store = new Map<string, string>();

describe('NsfwLogsDedup', () => {
  const dedup = new NsfwLogsDedup();

  beforeEach(() => {
    store.clear();

    vi.mocked(client.set)
      .mockReset()
      .mockImplementation((async (key: string, value: string, options: Record<string, unknown>) => {
        if ((options['NX'] && store.has(key)) || (options['XX'] && !store.has(key))) {
          return null;
        }

        store.set(key, value);

        return 'OK';
      }) as never);

    vi.mocked(client.get)
      .mockReset()
      .mockImplementation((async (key: string) => store.get(key) ?? null) as never);

    vi.mocked(client.del)
      .mockReset()
      .mockImplementation((async (keys: string[]) => {
        keys.forEach((key) => store.delete(key));

        return keys.length;
      }) as never);
  });

  it('claims both keys for 30 days on the first occurrence', async () => {
    const claim = await dedup.claim('file1', 'abcd');

    expect(claim).toEqual({ isRepeat: false, keys: ['nsfw:log:fu:file1', 'nsfw:log:ph:abcd'] });
    expect(client.set).toHaveBeenCalledWith('nsfw:log:fu:file1', 'pending', { NX: true, EX: 2_592_000 });
  });

  it('marks the same file id as a repeat with the first link', async () => {
    const first = await dedup.claim('file1', 'abcd');

    await dedup.confirm(first, 'https://t.me/c/1/2/3');

    await expect(dedup.claim('file1', 'abcd')).resolves.toEqual({ isRepeat: true, firstLink: 'https://t.me/c/1/2/3', keys: [] });
  });

  it('marks another upload with the same hash as a repeat', async () => {
    await dedup.confirm(await dedup.claim('file1', 'abcd'), 'https://t.me/c/1/2/3');

    await expect(dedup.claim('file2', 'abcd')).resolves.toEqual({ isRepeat: true, firstLink: 'https://t.me/c/1/2/3', keys: [] });
    expect(store.get('nsfw:log:fu:file2')).toBe('https://t.me/c/1/2/3');
  });

  it('reports a repeat without a link while the first entry is in flight', async () => {
    await dedup.claim('file1', null);

    await expect(dedup.claim('file1', null)).resolves.toEqual({ isRepeat: true, firstLink: undefined, keys: [] });
  });

  it('uses only the file key without a hash', async () => {
    await expect(dedup.claim('file1', null)).resolves.toEqual({ isRepeat: false, keys: ['nsfw:log:fu:file1'] });
  });

  it('releases the keys so the next copy posts media', async () => {
    const claim = await dedup.claim('file1', 'abcd');

    await dedup.release(claim);

    await expect(dedup.claim('file1', 'abcd')).resolves.toMatchObject({ isRepeat: false });
  });

  it('fails open when Redis fails', async () => {
    vi.mocked(client.set).mockRejectedValue(new Error('down'));
    vi.mocked(client.del).mockRejectedValue(new Error('down'));

    const claim = await dedup.claim('file1', 'abcd');

    expect(claim).toEqual({ isRepeat: false, keys: [] });
    await expect(dedup.confirm({ isRepeat: false, keys: ['k'] }, 'link')).resolves.toBeUndefined();
    await expect(dedup.release({ isRepeat: false, keys: ['k'] })).resolves.toBeUndefined();
    await expect(dedup.release(claim)).resolves.toBeUndefined();
  });

  it('builds a topic message link', () => {
    expect(buildMessageLink(-1_002_169_799_987, 36, 15)).toBe('https://t.me/c/2169799987/36/15');
  });
});
