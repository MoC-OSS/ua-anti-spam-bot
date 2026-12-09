/**
 * @module telegram.util
 * @description Utility class for common Telegram-related operations such as
 * checking user roles, extracting chat info, and building admin lists.
 */

import type { Chat, User } from '@grammyjs/types/manage';
import type { ChatFullInfo } from 'grammy/types';

import escapeHTML from 'escape-html';
import type { ChatMemberOwner } from 'typegram';

import type { GrammyContext } from '@app-types/context';

import { getUserData } from './generic.util';

export class TelegramUtility {
  /**
   * Checks if the message was forwarded from a linked channel rather than sent by a user.
   * @param context - The Grammy context object
   * @returns True if the sender is a linked channel bot, false otherwise
   */
  isFromChannel(context: GrammyContext): boolean {
    return context.from?.first_name === 'Channel' && context.from?.username === 'Channel_Bot';
  }

  /**
   * Returns the chat title, or a placeholder if unavailable.
   * @param chat - The Telegram Chat object, may be undefined
   * @returns The chat title string, or "$title" if unavailable
   */
  getChatTitle(chat?: Chat): string {
    return (chat && 'title' in chat && chat.title) || '$title';
  }

  /**
   * Extracts the invite link from chat info, if available.
   * @param chatInfo - The full chat info object returned by Telegram
   * @returns The invite link string if present, or undefined
   */
  getInviteLink(chatInfo: ChatFullInfo): string | undefined {
    return ('invite_link' in chatInfo && chatInfo.invite_link) || undefined;
  }

  /**
   * Fetches the chat administrators and returns the creator, promotable admins, and a formatted string.
   * @param context - The Grammy context object
   * @param chatId - The numeric Telegram chat ID to fetch administrators for
   * @returns A promise resolving to an object with creator, admins, promoteAdmins, adminsString, and finalAdmins
   */
  getChatAdmins(context: GrammyContext, chatId: number) {
    return context.api.getChatAdministrators(chatId).then((admins) => {
      if (!admins || admins.length === 0) {
        return {};
      }

      const creator = admins.find((user) => user.status === 'creator' && !!user.user.username) as ChatMemberOwner;
      const promoteAdmins = admins.filter((user) => user.status === 'creator' || (user.can_promote_members && !!user.user.username));

      const finalAdmins = [...new Set([creator, ...promoteAdmins].filter(Boolean))];
      const adminsString = finalAdmins.length > 0 ? `${finalAdmins.map((user) => this.getUserMentionOrName(user.user)).join(', ')} ` : '';

      return { creator, admins, promoteAdmins, adminsString, finalAdmins };
    });
  }

  /**
   * Returns the user's `@username` mention, or their full name if no username is set.
   * @param user - The Telegram User object
   * @returns A string with the user mention or full name
   */
  getUserMentionOrName(user: User): string {
    if (user.username) {
      return `@${user.username}`;
    }

    // eslint-disable-next-line sonarjs/no-nested-template-literals
    return `${user.first_name}${user.last_name ? ` ${user.last_name}` : ''}`;
  }

  /**
   * Get logs message parts for save a message into logs
   * @param context - The Grammy context object
   * @returns A promise resolving to an object with userMention and chatMention strings
   */
  async getLogsSaveMessageParts(context: GrammyContext) {
    const { writeUsername, userId } = getUserData(context);
    const chatInfo = await context.getChat();

    const chatTitle = this.getChatTitle(context.chat);
    const inviteLink = this.getInviteLink(chatInfo);

    const safeTitle = chatTitle && escapeHTML(chatTitle);
    const safeName = escapeHTML(writeUsername);
    const chatMention = safeTitle && (inviteLink ? `<a href="${escapeHTML(inviteLink)}">${safeTitle}</a>` : `<code>${safeTitle}</code>`);

    const userMention = userId ? `<a href="tg://user?id=${userId}">${safeName}</a>` : safeName;

    return { userMention, chatMention };
  }
}
