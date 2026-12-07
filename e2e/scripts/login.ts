import { E2E_SESSION_FILE, loadHarnessConfig } from '@e2e/harness/config';
import { printLine } from '@e2e/harness/print';
import { askHidden } from '@e2e/harness/prompt';
import { writeSessionString } from '@e2e/harness/session-store';
import { createTelegramClient } from '@e2e/harness/telegram-client';

const main = async () => {
  const config = loadHarnessConfig('stage');
  const client = createTelegramClient(config, '');

  try {
    await client.start({
      phoneNumber: () => askHidden('Phone number (hidden): '),
      phoneCode: () => askHidden('Login code from Telegram (hidden): '),
      password: () => askHidden('Two-step verification password (hidden): '),
      onError: async () => true,
    });

    await writeSessionString(E2E_SESSION_FILE, client.session.save() as unknown as string);
    printLine('Logged in. The session is in e2e/.local/session/.');
  } catch (error) {
    printLine(`Login failed: ${error instanceof Error ? error.name : 'unknown error'}`);
    process.exitCode = 1;
  } finally {
    await client.disconnect();
  }
};

main().catch((error: unknown) => {
  printLine(`Login failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
});
