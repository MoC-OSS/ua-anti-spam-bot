import { Api, Logger, TelegramClient } from 'teleproto';
import { StringSession } from 'teleproto/sessions';

import type { HarnessConfig, HarnessEnvironment } from './config';

const FLOOD_SLEEP_SECONDS = 120;

export class ProductionSendError extends Error {
  override name = 'ProductionSendError';
}

const createSilentLogger = () => {
  const logger = new Logger();

  logger.setLevel('none' as Parameters<Logger['setLevel']>[0]);

  return logger;
};

/**
 * Creates a client that logs nothing and shows up as the e2e harness in the account's device list.
 * @param config - Only the API id and hash are used.
 * @param session - The saved session string, or an empty string for a new login.
 * @returns A client that is not connected yet.
 */
export const createTelegramClient = (config: Pick<HarnessConfig, 'apiHash' | 'apiId'>, session: string) =>
  new TelegramClient(new StringSession(session), config.apiId, config.apiHash, {
    baseLogger: createSilentLogger(),
    floodSleepThreshold: FLOOD_SLEEP_SECONDS,
    connectionRetries: 3,
    deviceModel: 'ua-anti-spam-bot e2e harness',
    appVersion: '1.0',
  });

const WRITE_NAMESPACES = new Set([
  'account',
  'bots',
  'channels',
  'chatlists',
  'contacts',
  'folders',
  'messages',
  'payments',
  'phone',
  'photos',
  'stickers',
  'stories',
]);

const WRITE_VERBS = [
  'Add',
  'Block',
  'Create',
  'Delete',
  'Edit',
  'Forward',
  'Import',
  'Invite',
  'Join',
  'Leave',
  'Read',
  'Report',
  'Save',
  'Send',
  'Set',
  'Start',
  'Toggle',
  'Update',
  'Upload',
];

/**
 * Tells whether a Telegram request changes data, such as sending, editing or joining.
 * @param className - The request class name, for example "messages.SendMessage".
 * @returns True for a request the production run must not send.
 */
export const isWriteRequest = (className: string) => {
  const [namespace = '', method = ''] = className.split('.');

  return WRITE_NAMESPACES.has(namespace) && WRITE_VERBS.some((verb) => method.startsWith(verb));
};

/**
 * Makes a production client refuse every request that changes data, whichever helper sends it.
 * @param client - The client to guard.
 * @param environment - The environment of the run.
 * @returns The client itself on stage, a guarded view of it on production.
 */
export const guardProductionClient = (client: TelegramClient, environment: HarnessEnvironment): TelegramClient => {
  if (environment !== 'prod') {
    return client;
  }

  const guardedInvoke = (async (request: { className: string }) => {
    if (isWriteRequest(request.className)) {
      throw new ProductionSendError(`The production run does not send ${request.className}`);
    }

    return client.invoke(request as Parameters<TelegramClient['invoke']>[0]);
  }) as TelegramClient['invoke'];

  // Helpers such as sendMessage call this.invoke, so they go through the guard too
  return new Proxy(client, {
    get: (target, property, receiver) => (property === 'invoke' ? guardedInvoke : Reflect.get(target, property, receiver)),
  });
};

/**
 * Stops any message on production, where the harness only reads.
 * @param environment - The environment of the run.
 */
export const assertCanSend = (environment: HarnessEnvironment) => {
  if (environment === 'prod') {
    throw new ProductionSendError('The production run sends no Telegram messages');
  }
};

/**
 * Sends a text message on stage.
 * @param client - A connected client.
 * @param config - The run config.
 * @param peer - The chat to send to.
 * @param text - The message text.
 * @returns The sent message.
 */
export const sendText = async (
  client: TelegramClient,
  config: HarnessConfig,
  peer: Parameters<TelegramClient['sendMessage']>[0],
  text: string,
) => {
  assertCanSend(config.environment);

  return client.sendMessage(peer, { message: text });
};

/**
 * Asks Telegram for the signed web-app URL of the bot under test, as a Telegram client does.
 * @param client - A connected client.
 * @param config - The run config.
 * @returns The URL with the signed data in its fragment. Keep it in memory only.
 */
export const requestWebAppUrl = async (client: TelegramClient, config: HarnessConfig): Promise<string> => {
  const bot = await client.getInputEntity(config.bot);

  if (!(bot instanceof Api.InputPeerUser)) {
    throw new TypeError('The configured bot is not a user');
  }

  const result = await client.invoke(
    new Api.messages.RequestAppWebView({
      peer: bot,
      app: new Api.InputBotAppShortName({
        botId: new Api.InputUser({ userId: bot.userId, accessHash: bot.accessHash }),
        shortName: config.app,
      }),
      platform: 'web',
    }),
  );

  return result.url;
};

/**
 * Returns the owner's identifiers, so the redactor can hide them.
 * @param client - A connected client.
 * @returns The first name, last name, username and id.
 */
export const getOwnerIdentifiers = async (client: TelegramClient): Promise<string[]> => {
  const me = await client.getMe();

  return [me.firstName, me.lastName, me.username, me.id.toString()].filter((value): value is string => !!value);
};
