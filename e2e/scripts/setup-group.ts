import { Api } from 'teleproto';

import { E2E_SESSION_FILE, loadHarnessConfig } from '@e2e/harness/config';
import { STAGE_GROUP_TITLE as GROUP_TITLE } from '@e2e/harness/constants';
import { setLocalValue } from '@e2e/harness/local-env';
import { printLine } from '@e2e/harness/print';
import { readSessionString } from '@e2e/harness/session-store';
import { createTelegramClient, sendText } from '@e2e/harness/telegram-client';
import { waitFor } from '@e2e/harness/wait';

const BOT_ADMIN_DELAY_MS = 3000;
const REPLY_TIMEOUT_MS = 15_000;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const main = async () => {
  const config = loadHarnessConfig('stage');

  if (config.chatId) {
    printLine('The stage test group is already set in e2e/.local/.env; nothing changed.');

    return;
  }

  const client = createTelegramClient(config, await readSessionString(E2E_SESSION_FILE));

  await client.connect();

  try {
    const created = await client.invoke(new Api.channels.CreateChannel({ title: GROUP_TITLE, about: '', megagroup: true }));
    const channel = 'chats' in created ? created.chats.find((chat) => chat instanceof Api.Channel) : undefined;

    if (!channel) {
      throw new Error('Telegram returned no supergroup');
    }

    const chatId = `-100${channel.id.toString()}`;
    const bot = await client.getInputEntity(config.bot);

    setLocalValue('E2E_STAGE_CHAT_ID', chatId);

    await client.invoke(new Api.channels.InviteToChannel({ channel, users: [bot] }));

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
    await sleep(BOT_ADMIN_DELAY_MS);

    const command = await sendText(client, { ...config, chatId }, channel, `/settings@${config.bot}`);

    const hasReply = await waitFor(async () => {
      const replies = await client.getMessages(channel, { limit: 5, minId: command.id });

      return replies.some((message) => !message.out);
    }, REPLY_TIMEOUT_MS);

    printLine(
      hasReply
        ? 'Created the stage test group, made the stage bot an admin and linked the group. The id is in e2e/.local/.env.'
        : 'Created the stage test group, but the stage bot did not answer /settings; send it in the group by hand.',
    );
  } finally {
    await client.disconnect();
  }
};

main().catch((error: unknown) => {
  printLine(`Group setup failed: ${error instanceof Error ? error.name : 'unknown error'}`);
  process.exitCode = 1;
});
