import { E2E_SESSION_FILE, readLocalValues } from '../harness/config';
import { printLine } from '../harness/print';
import { deleteSessionFile, readSessionString } from '../harness/session-store';
import { createTelegramClient } from '../harness/telegram-client';

const main = async () => {
  const values = readLocalValues();
  const session = await readSessionString(E2E_SESSION_FILE);
  const client = createTelegramClient({ apiId: Number(values.E2E_API_ID), apiHash: values.E2E_API_HASH ?? '' }, session);

  try {
    await client.connect();
    await client.logOut();
    printLine('The Telegram session is closed.');
  } finally {
    await client.disconnect();
    await deleteSessionFile(E2E_SESSION_FILE);
    printLine('The local session file is deleted.');
  }
};

main().catch((error: unknown) => {
  printLine(`Logout failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
});
