import { expect } from '@playwright/test';

import { test } from '@e2e/harness/fixtures';

const UNKNOWN_CHAT_ID = '-1001000000001';

test.describe('stage API access', () => {
  test('serves only the chats the user administers', async ({ page, harness }) => {
    test.skip(!harness.config.chatId, 'No stage test group; run npm run e2e:setup-group');

    const chatList = page.waitForResponse((response) => /\/api\/chats$/.test(response.url()));
    const { initData } = await harness.openWebApp(page);
    const chatListResponse = await chatList;
    const apiBase = chatListResponse.url().replace(/\/chats$/, '');
    const headers = { Authorization: initData };

    const ownGroup = await page.request.get(`${apiBase}/chats/${harness.config.chatId}`, { headers });

    expect(ownGroup.status()).toBe(200);

    const unknownChat = await page.request.get(`${apiBase}/chats/${UNKNOWN_CHAT_ID}`, { headers });

    // The save below runs only once reads are refused, so an unprotected API never gets a write
    expect(unknownChat.status()).toBe(403);

    const unknownChatSave = await page.request.put(`${apiBase}/settings`, { headers, data: { id: UNKNOWN_CHAT_ID, settings: {} } });

    expect(unknownChatSave.status()).toBe(403);

    const withoutUser = await page.request.get(`${apiBase}/chats`, {
      headers: { Authorization: initData.replace(/(^|&)user=[^&]*/, '') },
    });

    expect(withoutUser.status()).toBe(403);
  });
});
