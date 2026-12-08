import type { Middleware } from 'grammy';
import { Bot } from 'grammy';
import type { Chats, User } from 'grammy-testing';
import { prepareBot } from 'grammy-testing';

import { UpdatesCommand } from '@bot/commands/private/updates.command';
import { i18n } from '@bot/i18n';

import type { GrammyContext } from '@app-types/context';

import { mockSession } from '@test-helpers/session-mocks';

const { mockStartBroadcast } = vi.hoisted(() => ({ mockStartBroadcast: vi.fn() }));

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

/** Callback data of every inline button that the bot sent. */
const sentCallbackData = () =>
  chats.outgoing
    .getAll<'sendMessage'>()
    .flatMap(
      (request) =>
        (request?.payload.reply_markup as { inline_keyboard?: { callback_data?: string }[][] } | undefined)?.inline_keyboard ?? [],
    )
    .flat()
    .map((button) => button.callback_data ?? '');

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
});
