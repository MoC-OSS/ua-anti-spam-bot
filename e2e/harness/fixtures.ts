import type { Page } from '@playwright/test';
import { test as base } from '@playwright/test';
import type { TelegramClient } from 'teleproto';

import type { HarnessConfig, HarnessEnvironment } from './config';
import { E2E_SESSION_FILE, loadHarnessConfig } from './config';
import { isAllowedProductionApiMethod } from './prod-guard';
import { saveOwnerIdentifiers } from './run-secrets';
import { readSessionString } from './session-store';
import { createTelegramClient, getOwnerIdentifiers, guardProductionClient, requestWebAppUrl } from './telegram-client';

export interface HarnessOpenWebApp {
  initData: string;
}

export interface Harness {
  config: HarnessConfig;
  client: TelegramClient;
  /** Opens a fresh signed web-app URL and returns the raw init data for direct API calls. Keep both in memory only. */
  openWebApp: (page: Page) => Promise<HarnessOpenWebApp>;
}

export interface HarnessWorkerOptions {
  environment: HarnessEnvironment;
}

export const test = base.extend<object, HarnessWorkerOptions & { harness: Harness }>({
  environment: ['stage', { scope: 'worker', option: true }],
  harness: [
    async ({ environment }, use) => {
      const config = loadHarnessConfig(environment);
      const client = guardProductionClient(createTelegramClient(config, await readSessionString(E2E_SESSION_FILE)), config.environment);

      await client.connect();

      try {
        saveOwnerIdentifiers(await getOwnerIdentifiers(client));

        const openWebApp = async (page: Page) => {
          const url = await requestWebAppUrl(client, config);
          const initData = new URLSearchParams(new URL(url).hash.slice(1)).get('tgWebAppData') ?? '';

          await page.goto(url);

          return { initData };
        };

        await use({ config, client, openWebApp });
      } finally {
        await client.destroy();
      }
    },
    { scope: 'worker' },
  ],
  page: async ({ page, harness }, use) => {
    const blocked: string[] = [];

    if (harness.config.environment === 'prod') {
      await page.route('**/api/**', async (route) => {
        const method = route.request().method();

        if (isAllowedProductionApiMethod(method)) {
          await route.continue();

          return;
        }

        blocked.push(method);
        await route.abort();
      });
    }

    await use(page);

    if (blocked.length > 0) {
      throw new Error(`The production run tried to write to the bot API: ${blocked.join(', ')}`);
    }
  },
  contextOptions: async ({ harness }, use) => {
    await use({ ignoreHTTPSErrors: harness.config.environment === 'stage' && harness.config.ignoreHttpsErrors });
  },
});
