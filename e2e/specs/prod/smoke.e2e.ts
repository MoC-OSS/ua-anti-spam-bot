import { expect } from '@playwright/test';

import { test } from '@e2e/harness/fixtures';
import { isAllowedProductionApiMethod } from '@e2e/harness/prod-guard';

test('the production web app lists chats and opens one without writes', async ({ page, harness }) => {
  const blocked: string[] = [];

  await page.route('**/api/**', async (route) => {
    const method = route.request().method();

    if (isAllowedProductionApiMethod(method)) {
      await route.continue();

      return;
    }

    blocked.push(method);
    await route.abort();
  });

  const chatList = page.waitForResponse((response) => /\/api\/chats$/.test(response.url()));

  await harness.openWebApp(page);
  const chatListResponse = await chatList;

  expect(chatListResponse.status()).toBe(200);

  const firstChat = page.locator('app-chat-item').filter({ hasText: 'Редагувати' }).first();

  await expect(firstChat).toBeVisible();

  const details = page.waitForResponse((response) => /\/api\/chats\/[^/]+$/.test(response.url()));

  await firstChat.getByText('Редагувати').click();
  const detailsResponse = await details;

  expect(detailsResponse.status()).toBe(200);
  await expect(page.locator('.categories')).toBeVisible();

  expect(blocked, 'the production run sent a write request').toEqual([]);
});
