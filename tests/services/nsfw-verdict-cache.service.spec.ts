import { client } from '@db/redis.client';

import { fromVerdict, NsfwVerdictCache, toVerdict } from '@services/nsfw-verdict-cache.service';

import type { NsfwTensorResult } from '@app-types/nsfw';

vi.mock('@db/redis.client', () => ({
  client: { get: vi.fn(), set: vi.fn() },
}));

const positive = {
  isSpam: true,
  predictions: [[{ className: 'Porn', probability: 0.9 }]],
  deletePrediction: { className: 'Porn', probability: 0.9 },
  deleteRank: 0.85,
} as NsfwTensorResult;

const negative = {
  isSpam: false,
  predictions: [[{ className: 'Neutral', probability: 0.9 }]],
  highestPrediction: { className: 'Sexy', probability: 0.1 },
} as NsfwTensorResult;

describe('NsfwVerdictCache', () => {
  const cache = new NsfwVerdictCache();

  beforeEach(() => {
    vi.mocked(client.get).mockReset();
    vi.mocked(client.set).mockReset();
  });

  it('returns a stored verdict', async () => {
    vi.mocked(client.get).mockResolvedValue(JSON.stringify(toVerdict(positive)));

    await expect(cache.get('u1')).resolves.toEqual({ isSpam: true, className: 'Porn', probability: 0.9, deleteRank: 0.85 });
    expect(client.get).toHaveBeenCalledWith('nsfw:verdict:v1:u1');
  });

  it('returns null on a miss and on a Redis error', async () => {
    vi.mocked(client.get).mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('down'));

    await expect(cache.get('u1')).resolves.toBeNull();
    await expect(cache.get('u1')).resolves.toBeNull();
  });

  it('stores the verdict for 7 days', async () => {
    await cache.set('u2', negative);

    expect(client.set).toHaveBeenCalledWith('nsfw:verdict:v1:u2', JSON.stringify({ isSpam: false, className: 'Sexy', probability: 0.1 }), {
      EX: 604_800,
    });
  });

  it('ignores a write error', async () => {
    vi.mocked(client.set).mockRejectedValue(new Error('down'));

    await expect(cache.set('u3', positive)).resolves.toBeUndefined();
  });

  it('rebuilds positive and negative results', () => {
    expect(fromVerdict(toVerdict(positive))).toEqual({
      isSpam: true,
      predictions: [],
      deletePrediction: { className: 'Porn', probability: 0.9 },
      deleteRank: 0.85,
    });

    expect(fromVerdict({ isSpam: false })).toEqual({
      isSpam: false,
      predictions: [],
      highestPrediction: { className: undefined, probability: 0 },
    });
  });
});
