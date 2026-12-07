import { defineConfig } from '@playwright/test';

import { E2E_ARTIFACTS_DIR } from './harness/config';
import type { HarnessWorkerOptions } from './harness/fixtures';

export default defineConfig<object, HarnessWorkerOptions>({
  testDir: './specs',
  testMatch: '**/*.e2e.ts',
  outputDir: E2E_ARTIFACTS_DIR,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  reporter: [['./harness/redacting-reporter.ts']],
  use: {
    headless: true,
    trace: 'off',
    video: 'off',
    screenshot: 'only-on-failure',
    locale: 'uk-UA',
  },
  projects: [
    { name: 'stage', testDir: './specs/stage', use: { environment: 'stage' } },
    { name: 'prod', testDir: './specs/prod', use: { environment: 'prod' } },
  ],
});
