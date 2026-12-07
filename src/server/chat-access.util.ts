import type { Bot } from 'grammy';

import type { GrammyContext } from '@app-types/context';

import { logger } from '@utils/logger.util';

const ADMIN_STATUSES = new Set(['administrator', 'creator']);
// One canonical spelling per chat: no leading zeros, so Telegram and Redis see the same id
const CHAT_ID_PATTERN = /^-?[1-9]\d{0,18}$/;

/**
 * Tells whether a value is a numeric Telegram chat id, so no username or other key reaches Telegram or Redis.
 * @param chatId - The chat id from the request.
 * @returns True for a numeric chat id.
 */
export const isNumericChatId = (chatId: unknown): chatId is string => typeof chatId === 'string' && CHAT_ID_PATTERN.test(chatId);

/**
 * Checks with Telegram that the user is the creator or an administrator of the chat.
 * An unknown chat, a chat the bot cannot see, or any Telegram error counts as no access.
 * @param bot - The bot whose API answers the check.
 * @param chatId - The numeric chat id.
 * @param userId - The id of the user from the verified init data.
 * @returns True when the user administers the chat.
 */
export const isChatAdministrator = async (bot: Bot<GrammyContext>, chatId: unknown, userId: string): Promise<boolean> => {
  if (!isNumericChatId(chatId)) {
    return false;
  }

  try {
    const member = await bot.api.getChatMember(chatId, Number(userId));

    return ADMIN_STATUSES.has(member.status);
  } catch (error) {
    // Logged so that a Telegram outage or rate limit is not mistaken for a refused user
    logger.warn({ chatId, reason: error instanceof Error ? error.message : 'unknown' }, 'Chat admin check failed');

    return false;
  }
};
