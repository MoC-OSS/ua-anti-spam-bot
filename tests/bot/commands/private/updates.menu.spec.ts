import type { Middleware } from 'grammy';
import { Bot } from 'grammy';
import type { Chats, User } from 'grammy-testing';
import { prepareBot } from 'grammy-testing';

import { UpdatesCommand } from '@bot/commands/private/updates.command';
import { i18n } from '@bot/i18n';

import type { GrammyContext } from '@app-types/context';

import { mockSession } from '@test-helpers/session-mocks';

const { mockStartBroadcast, mockConfig } = vi.hoisted(() => ({
  mockStartBroadcast: vi.fn(),
  mockConfig: { ENV: 'local', DISABLE_LOGS_CHAT: false } as Record<string, unknown>,
}));

// The test targets depend on ENV and DISABLE_LOGS_CHAT; everything else keeps its real value
vi.mock('@shared/config', async (importOriginal) => {
  const actual = await importOriginal<{ environmentConfig: Record<string, unknown> }>();

  return {
    ...actual,
    environmentConfig: new Proxy(actual.environmentConfig, {
      get: (target, key: string) => Reflect.get(key in mockConfig ? mockConfig : target, key) as unknown,
    }),
  };
});

vi.mock('@services/broadcast/broadcast.service', () => ({
  broadcastStore: { getJob: vi.fn() },
  countBroadcastTargets: vi.fn().mockResolvedValue(32_366),
  startBroadcast: mockStartBroadcast,
  wakeBroadcastWorker: vi.fn(),
}));

vi.mock('@bot/creator', () => ({ creatorId: 341_977_297, logsChat: -1_002_169_799_987 }));

const bot = new Bot<GrammyContext>('mock');
const command = new UpdatesCommand();
let chats: Chats<GrammyContext>;
let creator: User<GrammyContext>;

/** Every inline button that the bot sent. */
const sentButtons = () =>
  chats.outgoing
    .getAll<'sendMessage'>()
    .flatMap(
      (request) =>
        (request?.payload.reply_markup as { inline_keyboard?: { text: string; callback_data?: string }[][] } | undefined)
          ?.inline_keyboard ?? [],
    )
    .flat();

/**
 * Labels of the buttons in the last message that had buttons.
 * @returns The labels
 */
const lastMenuLabels = () => {
  const withButtons = chats.outgoing
    .getAll<'sendMessage'>()
    .map(
      (request) => (request?.payload.reply_markup as { inline_keyboard?: { text: string }[][] } | undefined)?.inline_keyboard?.flat() ?? [],
    )
    .filter((buttons) => buttons.length > 0);

  return (withButtons.at(-1) ?? []).map((button) => button.text);
};

/** Callback data of every inline button that the bot sent. */
const sentCallbackData = () => sentButtons().map((button) => button.callback_data ?? '');

describe('UpdatesCommand menus in a bot', () => {
  beforeAll(async () => {
    const { mockSessionMiddleware } = mockSession({ step: 'confirmation' });

    bot.use(i18n);
    bot.use(mockSessionMiddleware);
    bot.use(command.initMenu() as unknown as Middleware<GrammyContext>);
    bot.on('message:text', command.confirmation());

    ({ chats } = await prepareBot<GrammyContext>(bot));
    creator = chats.newUser({ id: 341_977_297 });
  }, 15_000);

  it('should send the confirmation menu with callback data that Telegram accepts', async () => {
    await creator.sendMessage('A long broadcast text for every chat');

    const callbackData = sentCallbackData();

    expect(callbackData).toHaveLength(4);
    // Telegram rejects callback data over 64 bytes with BUTTON_DATA_INVALID
    callbackData.forEach((item) => expect(Buffer.byteLength(item)).toBeLessThanOrEqual(64));
    expect(mockStartBroadcast).not.toHaveBeenCalled();
  });

  it('should name the creator and the logs chat on production', async () => {
    mockConfig.ENV = 'production';
    mockConfig.DISABLE_LOGS_CHAT = false;
    await creator.sendMessage('Production text');

    const labels = lastMenuLabels();

    expect(labels).toContain(i18n.t('uk', 'updates-button-test'));
    expect(labels).not.toContain(i18n.t('uk', 'updates-button-test-me'));
  });

  it('should name only the creator when the logs chat is not a target', async () => {
    mockConfig.ENV = 'production';
    mockConfig.DISABLE_LOGS_CHAT = true;
    await creator.sendMessage('Creator-only text');

    const labels = lastMenuLabels();

    expect(labels).toContain(i18n.t('uk', 'updates-button-test-me'));
    expect(labels).not.toContain(i18n.t('uk', 'updates-button-test'));
  });
});
