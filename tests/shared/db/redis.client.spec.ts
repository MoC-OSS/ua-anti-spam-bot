import type * as RedisClientModule from '@db/redis.client';

const { mockGet, mockSet, mockDel, mockKeys, mockMGet, mockScanIterator } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockSet: vi.fn(),
  mockDel: vi.fn(),
  mockKeys: vi.fn(),
  mockMGet: vi.fn(),
  mockScanIterator: vi.fn(),
}));

vi.mock('redis', () => ({
  createClient: vi.fn(() => ({
    get: mockGet,
    set: mockSet,
    del: mockDel,
    keys: mockKeys,
    mGet: mockMGet,
    scanIterator: mockScanIterator,
    connect: vi.fn(),
    on: vi.fn(),
  })),
}));

vi.mock('@shared/config', () => ({
  environmentConfig: {
    REDIS_URL: 'redis://localhost:6379',
  },
}));

const scanReplies = (...replies: string[][]) => {
  mockScanIterator.mockImplementationOnce(async function* scan() {
    yield* replies;
  });
};

const uniqueIds = async (redisClient: typeof RedisClientModule) => {
  const ids: string[] = [];

  for await (const batch of redisClient.iterateUniqueChatRecords()) {
    ids.push(...batch.map((record) => record.id));
  }

  return ids;
};

const collect = async (redisClient: typeof RedisClientModule) => {
  const batches: RedisClientModule.ChatRecordsBatch[] = [];

  for await (const batch of redisClient.iterateChatRecords()) {
    batches.push(batch);
  }

  return batches;
};

describe('redis.client', () => {
  let redisClient: typeof RedisClientModule;

  beforeAll(async () => {
    redisClient = await import('@db/redis.client');
  });

  beforeEach(() => {
    vi.clearAllMocks();
    // Default mock - return empty array for mGet to avoid undefined.map errors
    mockMGet.mockResolvedValue([]);
  });

  describe('redisSelectors', () => {
    it('should export the expected selectors', () => {
      expect(redisClient.redisSelectors).toHaveProperty('isBotDeactivated');
      expect(redisClient.redisSelectors).toHaveProperty('userSessions');
      expect(redisClient.redisSelectors).toHaveProperty('chatSessions');
    });
  });

  describe('getRawValue', () => {
    describe('positive cases', () => {
      it('should return parsed JSON value', async () => {
        mockGet.mockResolvedValueOnce(JSON.stringify({ foo: 'bar' }));

        const result = await redisClient.getRawValue('somekey');

        expect(result).toEqual({ foo: 'bar' });
      });

      it('should return empty object for empty string', async () => {
        mockGet.mockResolvedValueOnce(null);

        const result = await redisClient.getRawValue('somekey');

        expect(result).toBeDefined();
      });
    });

    describe('negative cases', () => {
      it('should return empty object when key is null', async () => {
        const result = await redisClient.getRawValue(null);

        expect(result).toEqual({});
      });

      it('should return empty object when key is undefined', async () => {
        // eslint-disable-next-line unicorn/no-useless-undefined
        const result = await redisClient.getRawValue(undefined);

        expect(result).toEqual({});
      });

      it('should return null when JSON parse fails', async () => {
        mockGet.mockResolvedValueOnce('invalid-json{');

        const result = await redisClient.getRawValue('bad-key');

        expect(result).toBeNull();
      });
    });
  });

  describe('getValue', () => {
    describe('positive cases', () => {
      it('should return parsed JSON object', async () => {
        mockGet.mockResolvedValueOnce(JSON.stringify({ name: 'test' }));

        const result = await redisClient.getValue('key');

        expect(result).toEqual({ name: 'test' });
      });

      it('should return empty object when key is empty', async () => {
        const result = await redisClient.getValue('');

        expect(result).toEqual({});
      });

      it('should return empty object on parse failure', async () => {
        mockGet.mockResolvedValueOnce('not-json');

        const result = await redisClient.getValue('key');

        expect(result).toEqual({});
      });
    });
  });

  describe('setRawValue', () => {
    describe('positive cases', () => {
      it('should stringify and store the value', async () => {
        mockSet.mockResolvedValueOnce('OK');

        await redisClient.setRawValue('key', { test: true } as any);

        expect(mockSet).toHaveBeenCalledWith('key', JSON.stringify({ test: true }));
      });
    });
  });

  describe('setValue', () => {
    describe('positive cases', () => {
      it('should call redis set with stringified value', async () => {
        mockSet.mockResolvedValueOnce('OK');

        await redisClient.setValue('key', { data: 1 });

        expect(mockSet).toHaveBeenCalledWith('key', JSON.stringify({ data: 1 }));
      });
    });

    describe('negative cases', () => {
      it('should return undefined when key is empty', () => {
        const result = redisClient.setValue('', { data: 1 });

        expect(result).toBeUndefined();
      });

      it('should return undefined when value is falsy', () => {
        const result = redisClient.setValue('key', null as any);

        expect(result).toBeUndefined();
      });
    });
  });

  describe('removeKey', () => {
    describe('positive cases', () => {
      it('should call del with the given key', async () => {
        mockDel.mockResolvedValueOnce(1);

        await redisClient.removeKey('key-to-delete');

        expect(mockDel).toHaveBeenCalledWith('key-to-delete');
      });
    });

    describe('negative cases', () => {
      it('should return null for empty key', () => {
        const result = redisClient.removeKey('');

        expect(result).toBeNull();
      });
    });
  });

  describe('getAllUserKeys', () => {
    describe('positive cases', () => {
      it('should return keys matching user session pattern', async () => {
        mockKeys.mockResolvedValueOnce(['123:123', '-100', '456:789']);

        const result = await redisClient.getAllUserKeys();

        expect(result).toEqual(['123:123', '456:789']);
      });

      it('should return empty array when no keys found', async () => {
        mockKeys.mockResolvedValueOnce([]);

        const result = await redisClient.getAllUserKeys();

        expect(result).toEqual([]);
      });
    });
  });

  describe('getAllUserRecords', () => {
    describe('positive cases', () => {
      it('should return parsed user sessions', async () => {
        mockKeys.mockResolvedValueOnce(['123:123']);
        mockMGet.mockResolvedValueOnce([JSON.stringify({ score: 5 })]);

        const result = await redisClient.getAllUserRecords();

        expect(result).toHaveLength(1);
        expect(result[0]).toHaveProperty('id', '123:123');
        expect(result[0]).toHaveProperty('payload', { score: 5 });
      });

      it('should filter out null values', async () => {
        mockKeys.mockResolvedValueOnce(['123:123', '456:456']);
        mockMGet.mockResolvedValueOnce([JSON.stringify({ score: 5 }), 'bad-json{']);

        const result = await redisClient.getAllUserRecords();

        expect(result).toHaveLength(1);
      });

      it('should return empty array when no user keys', async () => {
        mockKeys.mockResolvedValueOnce([]);

        const result = await redisClient.getAllUserRecords();

        expect(result).toEqual([]);
      });
    });
  });

  describe('iterateChatRecords', () => {
    describe('positive cases', () => {
      it('should scan with COUNT and read only chat keys per batch', async () => {
        scanReplies(['-100', '1:2', 'training:bots'], ['200']);

        mockMGet
          .mockResolvedValueOnce([JSON.stringify({ chatType: 'supergroup' })])
          .mockResolvedValueOnce([JSON.stringify({ chatType: 'private' })]);

        const batches = await collect(redisClient);

        expect(mockScanIterator).toHaveBeenCalledWith({ COUNT: 1000 });
        expect(mockMGet).toHaveBeenNthCalledWith(1, ['-100']);
        expect(mockMGet).toHaveBeenNthCalledWith(2, ['200']);
        expect(mockKeys).not.toHaveBeenCalled();
        expect(batches.map((batch) => batch.scannedKeys)).toEqual([3, 1]);
        expect(batches.flatMap((batch) => batch.records.map((record) => record.id))).toEqual(['-100', '200']);
      });

      it('should skip MGET for a batch without chat keys', async () => {
        scanReplies([], ['1:2', 'training:bots']);

        const batches = await collect(redisClient);

        expect(mockMGet).not.toHaveBeenCalled();

        expect(batches).toEqual([
          { records: [], scannedKeys: 0 },
          { records: [], scannedKeys: 2 },
        ]);
      });

      it('should split a large SCAN reply into MGET chunks of 1000', async () => {
        const keys = Array.from({ length: 1500 }, (_, index) => `-${index + 1}`);

        scanReplies(keys);
        mockMGet.mockImplementation((chunk: string[]) => Promise.resolve(chunk.map(() => '{}')));

        const batches = await collect(redisClient);

        expect(mockMGet.mock.calls.map(([chunk]) => (chunk as string[]).length)).toEqual([1000, 500]);
        expect(batches[0].records).toHaveLength(1500);
      });
    });

    describe('negative cases', () => {
      it('should skip missing, malformed and non-object values', async () => {
        scanReplies(['-1', '-2', '-3', '-4', '-5']);
        mockMGet.mockResolvedValueOnce([null, 'not json', 'null', '[1]', '{"chatType":"group"}']);

        const batches = await collect(redisClient);

        expect(batches[0].records).toEqual([{ id: '-5', payload: { chatType: 'group' } }]);
      });
    });
  });

  describe('iterateUniqueChatRecords', () => {
    describe('positive cases', () => {
      it('should yield a chat that SCAN returns twice only once, also within one reply', async () => {
        scanReplies(['-100', '200', '200'], ['-100', '300'], []);

        mockMGet
          .mockResolvedValueOnce([
            JSON.stringify({ chatSettings: {} }),
            JSON.stringify({ chatSettings: {} }),
            JSON.stringify({ chatSettings: {} }),
          ])
          .mockResolvedValueOnce([JSON.stringify({ chatSettings: {} }), JSON.stringify({ chatSettings: {} })]);

        const batches: string[][] = [];

        for await (const batch of redisClient.iterateUniqueChatRecords()) {
          batches.push(batch.map((record) => record.id));
        }

        expect(batches).toEqual([['-100', '200'], ['300'], []]);
      });

      it('should forget seen chats between runs', async () => {
        scanReplies(['-100']);
        scanReplies(['-100']);
        mockMGet.mockResolvedValue([JSON.stringify({ chatSettings: {} })]);

        expect(await uniqueIds(redisClient)).toEqual(['-100']);
        expect(await uniqueIds(redisClient)).toEqual(['-100']);
      });
    });
  });

  describe('getAllChatRecords', () => {
    describe('positive cases', () => {
      it('should return each chat once', async () => {
        mockScanIterator.mockImplementationOnce(async function* scan() {
          yield ['-100', '200'];
          yield ['-100'];
        });

        mockMGet
          .mockResolvedValueOnce([JSON.stringify({ chatSettings: {} }), JSON.stringify({ chatSettings: {} })])
          .mockResolvedValueOnce([JSON.stringify({ chatSettings: {} })]);

        const result = await redisClient.getAllChatRecords();

        expect(result.map((record) => record.id)).toEqual(['-100', '200']);
      });

      it('should share one scan between concurrent callers', async () => {
        mockScanIterator.mockImplementationOnce(async function* scan() {
          yield ['-100'];
        });

        mockMGet.mockResolvedValueOnce([JSON.stringify({ chatSettings: {} })]);

        const [first, second] = await Promise.all([redisClient.getAllChatRecords(), redisClient.getAllChatRecords()]);

        expect(mockScanIterator).toHaveBeenCalledTimes(1);
        expect(second).toEqual(first);
        expect(second).not.toBe(first);
      });

      it('should return empty array when no keys found', async () => {
        mockScanIterator.mockImplementationOnce(async function* scan() {
          yield [];
        });

        const result = await redisClient.getAllChatRecords();

        expect(result).toEqual([]);
      });
    });

    describe('negative cases', () => {
      it('should start a new scan after a failed one', async () => {
        mockScanIterator.mockImplementationOnce(async function* scan() {
          yield* [];
          throw new Error('Redis error');
        });

        await expect(redisClient.getAllChatRecords()).rejects.toThrow('Redis error');

        mockScanIterator.mockImplementationOnce(async function* scan() {
          yield [];
        });

        await expect(redisClient.getAllChatRecords()).resolves.toEqual([]);
      });
    });
  });
});
