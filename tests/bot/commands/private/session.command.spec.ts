import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

import type { InputFile } from 'grammy';

import { SessionCommand, sessionDumpParts } from '@bot/commands/private/session.command';

const { mockIterateUniqueChatRecords } = vi.hoisted(() => ({
  mockIterateUniqueChatRecords: vi.fn(),
}));

vi.mock('@db/redis.client', () => ({
  iterateUniqueChatRecords: mockIterateUniqueChatRecords,
}));

vi.mock('@bot/creator', () => ({ creatorId: 42 }));

/**
 * Makes the batched read yield the given batches.
 * @param batches - The chat session batches in scan order
 */
function chatBatches(...batches: unknown[][]) {
  mockIterateUniqueChatRecords.mockImplementation(async function* scan() {
    yield* batches;
  });
}

const dump = async () => {
  let text = '';

  for await (const part of sessionDumpParts()) {
    text += part;
  }

  return text;
};

const startTime = new Date('2026-12-08T10:00:00.000Z');

const createContext = (chatId: number) => {
  const sent: { name?: string; path: string; content: string; existed: boolean }[] = [];

  return {
    sent,
    context: {
      update: { message: { chat: { id: chatId } } },
      replyWithDocument: vi.fn(async (file: InputFile) => {
        const filePath = (file as unknown as { fileData: string }).fileData;

        sent.push({ name: file.filename, path: filePath, content: readFileSync(filePath, 'utf8'), existed: existsSync(filePath) });
      }),
    } as any,
  };
};

describe('SessionCommand', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe('sessionDumpParts', () => {
    it('should equal JSON.stringify of the sessions, with empty batches between full ones', async () => {
      const sessions = [
        { id: '-100', payload: { chatType: 'supergroup', chatSettings: { airRaidAlertSettings: { state: [] } }, text: 'a\nb "c"' } },
        { id: '200', payload: { chatType: 'private' } },
        { id: '-300', payload: {} },
      ];

      chatBatches([], [sessions[0]], [], [sessions[1], sessions[2]], []);

      expect(await dump()).toBe(JSON.stringify({ sessions }, null, 2));
    });

    it('should equal JSON.stringify when there are no sessions', async () => {
      chatBatches([], []);

      expect(await dump()).toBe(JSON.stringify({ sessions: [] }, null, 2));
    });
  });

  describe('middleware', () => {
    it('should send the dump file to the creator and remove it', async () => {
      const sessions = [{ id: '-100', payload: { chatType: 'supergroup' } }];

      chatBatches(sessions);
      const { context, sent } = createContext(42);

      await new SessionCommand(startTime).middleware()(context, vi.fn());

      expect(sent).toHaveLength(1);
      expect(sent[0].name).toBe('telegraf-chat-session-2026-12-08T10:00:00.000Z.json');
      expect(sent[0].content).toBe(JSON.stringify({ sessions }, null, 2));
      expect(existsSync(sent[0].path)).toBe(false);
    });

    it('should ignore other chats', async () => {
      const { context } = createContext(7);

      await new SessionCommand(startTime).middleware()(context, vi.fn());

      expect(mockIterateUniqueChatRecords).not.toHaveBeenCalled();
      expect(context.replyWithDocument).not.toHaveBeenCalled();
    });

    it('should remove the file when Redis fails during the read', async () => {
      mockIterateUniqueChatRecords.mockImplementation(async function* scan() {
        yield [{ id: '-100', payload: {} }];
        throw new Error('Redis error');
      });

      const { context } = createContext(42);

      await expect(new SessionCommand(startTime).middleware()(context, vi.fn())).rejects.toThrow('Redis error');
      expect(context.replyWithDocument).not.toHaveBeenCalled();
      expect(readdirSync(tmpdir()).filter((name) => name.endsWith('telegraf-chat-session-2026-12-08T10:00:00.000Z.json'))).toEqual([]);
    });

    it('should remove the file when sending fails', async () => {
      chatBatches([{ id: '-100', payload: {} }]);
      let sentPath = '';
      const { context } = createContext(42);

      context.replyWithDocument = vi.fn(async (file: InputFile) => {
        sentPath = (file as unknown as { fileData: string }).fileData;
        throw new Error('Telegram error');
      });

      await expect(new SessionCommand(startTime).middleware()(context, vi.fn())).rejects.toThrow('Telegram error');
      expect(sentPath).not.toBe('');
      expect(existsSync(sentPath)).toBe(false);
    });
  });
});
