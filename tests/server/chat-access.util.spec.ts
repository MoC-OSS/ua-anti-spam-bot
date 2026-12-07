import type { Bot } from 'grammy';

import { isChatAdministrator, isNumericChatId } from '@server/chat-access.util';

import type { GrammyContext } from '@app-types/context';

vi.mock('@utils/logger.util', () => ({ logger: { warn: vi.fn() } }));

interface ChatMemberStub {
  status: string;
}

const CHAT_ID = '-1001234567890';

const buildBot = (getChatMember: () => Promise<ChatMemberStub>) => ({ api: { getChatMember } }) as unknown as Bot<GrammyContext>;

describe(isNumericChatId.name, () => {
  it.each([CHAT_ID, '42', '-1'])('accepts %s', (value) => {
    expect(isNumericChatId(value)).toBe(true);
  });

  it.each(['@channel', '', ' -100', '1e5', '-100 1', '-0100', '007', '1'.repeat(20), 42, null, ['-100']])('refuses %s', (value) => {
    expect(isNumericChatId(value)).toBe(false);
  });
});

describe(isChatAdministrator.name, () => {
  it.each(['creator', 'administrator'])('allows a %s', async (status) => {
    await expect(
      isChatAdministrator(
        buildBot(() => Promise.resolve({ status })),
        CHAT_ID,
        '1',
      ),
    ).resolves.toBe(true);
  });

  it.each(['member', 'restricted', 'left', 'kicked'])('refuses a %s', async (status) => {
    await expect(
      isChatAdministrator(
        buildBot(() => Promise.resolve({ status })),
        CHAT_ID,
        '1',
      ),
    ).resolves.toBe(false);
  });

  it('refuses when Telegram fails, for example for an unknown chat', async () => {
    await expect(
      isChatAdministrator(
        buildBot(() => Promise.reject(new Error('Bad Request: chat not found'))),
        CHAT_ID,
        '1',
      ),
    ).resolves.toBe(false);
  });

  it('refuses a non-numeric chat id without asking Telegram', async () => {
    const getChatMember = vi.fn(() => Promise.resolve({ status: 'creator' }));

    await expect(isChatAdministrator(buildBot(getChatMember), '@channel', '1')).resolves.toBe(false);
    expect(getChatMember).not.toHaveBeenCalled();
  });
});
