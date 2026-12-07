import { expect } from '@playwright/test';

import { STAGE_GROUP_TITLE } from '@e2e/harness/constants';
import { test } from '@e2e/harness/fixtures';

interface ChatDetailsResponseFeature {
  airRaidAlert?: boolean;
}

interface ChatDetailsResponse {
  features?: ChatDetailsResponseFeature;
  settings: Record<string, unknown>;
}

const SETTINGS_ENTRY = '🧼 Анти - лайка';
const AIR_RAID_ENTRY = 'Повітряна Тривога';
const TOGGLE_TITLE = '🤬 Видаляти';

test.describe('stage web app', () => {
  test.beforeEach(({ harness }) => {
    if (!harness.config.chatId) {
      throw new Error('No stage test group; run npm run e2e:setup-group');
    }
  });

  test('opens the test group settings and hides air-raid alerts', async ({ page, harness }) => {
    const chatList = page.waitForResponse((response) => /\/api\/chats$/.test(response.url()));

    await harness.openWebApp(page);
    const chatListResponse = await chatList;

    expect(chatListResponse.status()).toBe(200);

    const groupRow = page.locator('app-chat-item', { hasText: STAGE_GROUP_TITLE });

    await expect(groupRow).toHaveCount(1);

    const details = page.waitForResponse((response) => response.url().endsWith(`/api/chats/${harness.config.chatId}`));

    await groupRow.getByText('Редагувати').click();

    const detailsResponse = await details;
    const detailsBody = (await detailsResponse.json()) as ChatDetailsResponse;

    await expect(page.getByText(SETTINGS_ENTRY)).toBeVisible();

    test.skip(detailsBody.features?.airRaidAlert === true, 'air-raid alerts are switched on on stage');

    await expect(page.getByText(AIR_RAID_ENTRY)).toHaveCount(0);

    const alertPath = JSON.stringify(`/chat/${harness.config.chatId}/raid-alert-settings`);

    // Router navigation inside the app keeps the init data that the web app read from the first URL
    await page.evaluate(`history.pushState({}, '', ${alertPath}); dispatchEvent(new PopStateEvent('popstate'));`);

    await expect(page).toHaveURL(new RegExp(`/chat/${harness.config.chatId}$`));
  });

  test('toggles a setting and restores it', async ({ page, harness }) => {
    const details = page.waitForResponse((response) => response.url().endsWith(`/api/chats/${harness.config.chatId}`));
    const { initData } = await harness.openWebApp(page);

    await page.locator('app-chat-item', { hasText: STAGE_GROUP_TITLE }).getByText('Редагувати').click();

    const detailsResponse = await details;
    const apiBase = detailsResponse.url().replace(/\/chats\/[^/]+$/, '');
    const detailsBody = (await detailsResponse.json()) as ChatDetailsResponse;
    const original = detailsBody.settings;

    const readSetting = async () => {
      const response = await page.request.get(`${apiBase}/chats/${harness.config.chatId}`, { headers: { Authorization: initData } });

      const body = (await response.json()) as ChatDetailsResponse;

      return body.settings.enableDeleteObscene === true;
    };

    const saved = page.waitForResponse((response) => response.url().endsWith('/api/settings') && response.request().method() === 'PUT');

    try {
      await page.getByText(SETTINGS_ENTRY).click();

      await page.locator('app-settings-item', { hasText: TOGGLE_TITLE }).click();
      const savedResponse = await saved;

      expect(savedResponse.status()).toBe(200);
      expect(await readSetting()).toBe(original.enableDeleteObscene !== true);
    } finally {
      // A late save from the web app must not land after the restore
      await saved.catch(() => {});

      const restore = await page.request.put(`${apiBase}/settings`, {
        headers: { Authorization: initData },
        data: { id: harness.config.chatId, settings: original },
      });

      expect(restore.status()).toBe(200);
      expect(await readSetting()).toBe(original.enableDeleteObscene === true);
    }
  });
});
