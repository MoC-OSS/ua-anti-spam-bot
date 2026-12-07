import type { TelegramClient } from 'teleproto';
import { Api } from 'teleproto';

import type { HarnessConfig } from '@e2e/harness/config';
import { E2E_SESSION_FILE, loadHarnessConfig } from '@e2e/harness/config';
import { STAGE_GROUP_TITLE } from '@e2e/harness/constants';
import { setLocalValue } from '@e2e/harness/local-env';
import { describeError, printLine } from '@e2e/harness/print';
import { readSessionString } from '@e2e/harness/session-store';
import { createTelegramClient, sendText } from '@e2e/harness/telegram-client';
import { waitFor } from '@e2e/harness/wait';

const BOT_ADMIN_DELAY_MS = 3000;
const REPLY_TIMEOUT_MS = 15_000;

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const isBotAdmin = async (client: TelegramClient, channel: Api.TypeEntityLike, bot: Api.TypeInputPeer) => {
  try {
    const { participant } = await client.invoke(new Api.channels.GetParticipant({ channel, participant: bot }));

    return participant instanceof Api.ChannelParticipantAdmin;
  } catch {
    return false;
  }
};

/**
 * Adds the bot as an admin and sends /settings, so the bot links the group to the owner.
 * @param client - A connected client.
 * @param config - The stage config with the group id.
 * @param channel - The test group.
 * @param bot - The stage bot.
 * @returns True when the bot answered /settings.
 */
const linkBot = async (client: TelegramClient, config: HarnessConfig, channel: Api.TypeEntityLike, bot: Api.TypeInputPeer) => {
  await client.invoke(
    new Api.channels.EditAdmin({
      channel,
      userId: bot,
      adminRights: new Api.ChatAdminRights({
        changeInfo: true,
        deleteMessages: true,
        banUsers: true,
        inviteUsers: true,
        pinMessages: true,
      }),
      rank: '',
    }),
  );

  // The bot links the chat only after it has processed its own admin rights
  await pause(BOT_ADMIN_DELAY_MS);

  const command = await sendText(client, config, channel, `/settings@${config.bot}`);

  return waitFor(async () => {
    const replies = await client.getMessages(channel, { limit: 5, minId: command.id });

    return replies.some((message) => !message.out);
  }, REPLY_TIMEOUT_MS);
};

const main = async () => {
  const config = loadHarnessConfig('stage');
  const client = createTelegramClient(config, await readSessionString(E2E_SESSION_FILE));

  await client.connect();

  try {
    const bot = await client.getInputEntity(config.bot);
    let { chatId } = config;

    if (chatId && (await isBotAdmin(client, chatId, bot))) {
      printLine('The stage test group is set up already; nothing changed.');

      return;
    }

    if (!chatId) {
      const created = await client.invoke(new Api.channels.CreateChannel({ title: STAGE_GROUP_TITLE, about: '', megagroup: true }));
      const channel = 'chats' in created ? created.chats.find((chat) => chat instanceof Api.Channel) : undefined;

      if (!channel) {
        throw new Error('Telegram returned no supergroup');
      }

      // Saved at once, so a failed later step resumes with this group instead of creating another one
      chatId = `-100${channel.id.toString()}`;
      setLocalValue('E2E_STAGE_CHAT_ID', chatId);
    }

    const hasReply = await linkBot(client, { ...config, chatId }, chatId, bot);

    printLine(
      hasReply
        ? 'The stage test group is ready: the stage bot is an admin and linked the group. The id is in e2e/.local/.env.'
        : 'The stage bot is an admin, but it did not answer /settings; send it in the group by hand.',
    );
  } finally {
    await client.destroy();
  }
};

main().catch((error: unknown) => {
  printLine(`Group setup failed: ${describeError(error)}`);
  process.exitCode = 1;
});
