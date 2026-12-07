import { E2E_SESSION_FILE, loadApiCredentials } from '@e2e/harness/config';
import { describeError, printLine } from '@e2e/harness/print';
import { deleteSessionFile, readSessionString } from '@e2e/harness/session-store';
import { createTelegramClient } from '@e2e/harness/telegram-client';

const main = async () => {
  const session = await readSessionString(E2E_SESSION_FILE);
  const client = createTelegramClient(loadApiCredentials(), session);

  try {
    await client.connect();

    if (!(await client.logOut())) {
      throw new Error('Telegram did not confirm the logout');
    }
  } finally {
    await client.destroy();
  }

  // The file goes only after Telegram closed the session, so a failed logout can be retried
  await deleteSessionFile(E2E_SESSION_FILE);
  printLine('The Telegram session is closed and the local session file is deleted.');
};

main().catch((error: unknown) => {
  printLine(
    `Logout failed: ${describeError(error)}. The session file stays; retry, or end the session in Telegram -> Settings -> Devices.`,
  );

  process.exitCode = 1;
});
