import { E2E_SESSION_FILE, loadApiCredentials } from '@e2e/harness/config';
import { describeError, printLine } from '@e2e/harness/print';
import { askHidden } from '@e2e/harness/prompt';
import { writeSessionString } from '@e2e/harness/session-store';
import { createTelegramClient } from '@e2e/harness/telegram-client';

const main = async () => {
  const client = createTelegramClient(loadApiCredentials(), '');

  try {
    await client.start({
      phoneNumber: () => askHidden('Phone number (hidden): '),
      phoneCode: () => askHidden('Login code from Telegram (hidden): '),
      password: () => askHidden('Two-step verification password (hidden): '),
      // Telegram asks again after a wrong code or password; only the error type is printed
      onError: async (error) => {
        printLine(`Login step failed: ${describeError(error)}. Try again.`);

        return false;
      },
    });

    await writeSessionString(E2E_SESSION_FILE, client.session.save() as unknown as string);
    printLine('Logged in. The session is in e2e/.local/session/.');
  } catch (error) {
    printLine(`Login failed: ${describeError(error)}`);
    process.exitCode = 1;
  } finally {
    await client.destroy();
  }
};

main().catch((error: unknown) => {
  printLine(`Login failed: ${describeError(error)}`);
  process.exitCode = 1;
});
