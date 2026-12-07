import { expect } from '@playwright/test';

import { test } from '@e2e/harness/fixtures';
import { sendText } from '@e2e/harness/telegram-client';

const REPLY_TIMEOUT_MS = 20_000;
const POLL_MS = 1000;

test('the stage bot replies to /help in the private chat', async ({ harness }) => {
  const sent = await sendText(harness.client, harness.config, harness.config.bot, '/help');

  await expect
    .poll(
      async () => {
        const replies = await harness.client.getMessages(harness.config.bot, { limit: 5, minId: sent.id });

        // Only the count is asserted, so the reply text never reaches the output
        return replies.filter((message) => !message.out).length;
      },
      { timeout: REPLY_TIMEOUT_MS, intervals: [POLL_MS] },
    )
    .toBeGreaterThan(0);
});
