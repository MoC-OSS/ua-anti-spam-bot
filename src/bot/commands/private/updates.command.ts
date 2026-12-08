import { Menu } from '@grammyjs/menu';

import Bottleneck from 'bottleneck';

import { iterateUniqueChatRecords } from '@db/redis.client';

import { getSuccessfulMessage, getUpdateMessage, getUpdatesMessage } from '@message';

import type { GrammyContext, GrammyMenuContext } from '@app-types/context';
import type { ChatSession } from '@app-types/session';

import { handleError } from '@utils/error-handler.util';

/**
 * Tells whether an update goes to this chat: a private chat or a supergroup that still has the bot.
 * @param session - The chat session
 * @returns True when the chat receives updates
 */
function isUpdateTarget(session: ChatSession): boolean {
  return (session.payload.chatType === 'private' || session.payload.chatType === 'supergroup') && !session.payload.botRemoved;
}

interface CollectUpdateTargetsReturn {
  supergroupIds: string[];
  privateIds: string[];
}

/**
 * Collects the ids of the chats that receive updates, supergroups and private chats apart, in scan order.
 * @returns The supergroup ids and the private chat ids
 */
async function collectUpdateTargets(): Promise<CollectUpdateTargetsReturn> {
  const supergroupIds: string[] = [];
  const privateIds: string[] = [];

  for await (const batch of iterateUniqueChatRecords()) {
    batch
      .filter((session) => isUpdateTarget(session))
      .forEach((session) => {
        (session.payload.chatType === 'supergroup' ? supergroupIds : privateIds).push(session.id);
      });
  }

  return { supergroupIds, privateIds };
}

export class UpdatesCommand {
  private menu: Menu<GrammyMenuContext> | undefined;

  public async middleware(context: GrammyContext) {
    const userInput = context.msg?.text;
    const textEntities = context.msg?.entities;

    context.session.updatesText = userInput;
    context.session.textEntities = textEntities ?? undefined;
    context.session.step = 'messageSending';
    await context.replyWithChatAction('typing');
    let count = 0;

    for await (const batch of iterateUniqueChatRecords()) {
      count += batch.filter((session) => isUpdateTarget(session)).length;
    }

    await context.reply(`${context.t('updates-confirmation')}\n${context.t('updates-total-chats', { count })}`);
    await context.reply(userInput || '', { entities: textEntities ?? undefined, reply_markup: this.menu });
  }

  initMenu() {
    this.menu = new Menu<GrammyMenuContext>('approveUpdatesMenu')
      .text({ text: 'Підтвердити ✅', payload: 'approve' })
      .row()
      .text({ text: 'Відмінити ⛔️', payload: 'cancel' });

    return this.menu;
  }

  initialization() {
    // eslint-disable-next-line unicorn/consistent-function-scoping
    return async (context: GrammyContext) => {
      context.session.step = 'confirmation';
      await context.reply(getUpdatesMessage(context), { parse_mode: 'HTML' });
    };
  }

  confirmation() {
    return this.middleware.bind(this);
  }

  messageSending() {
    // eslint-disable-next-line unicorn/consistent-function-scoping
    return async (context: GrammyContext) => {
      context.session.step = 'idle';
      const payload = context.match;

      if (payload === 'approve') {
        const { supergroupIds, privateIds } = await collectUpdateTargets();

        await this.bulkSending(context, supergroupIds, 'supergroup');
        await this.bulkSending(context, privateIds, 'private');
      } else {
        await context.reply(context.t('updates-cancelled'));
      }
    };
  }

  /**
   * Sends a message to all given chats with rate limiting and progress tracking.
   * @param context - Grammy bot context.
   * @param chatIds - The ids of the chats to send the message to.
   * @param type - The chat type label used in progress messages (e.g. 'supergroup').
   * @returns A Promise that resolves when all messages have been processed.
   */
  bulkSending(context: GrammyContext, chatIds: string[], type: string) {
    return new Promise<void>((resolve) => {
      const limiter = new Bottleneck({
        maxConcurrent: 1,
        minTime: 2000,
      });

      const updatesMessage = context.session.updatesText;
      const updatesMessageEntities = context.session.textEntities;

      const totalCount = chatIds.length;
      const chunkSize = Math.ceil(totalCount / 10);
      let finishedCount = 0;
      let successCount = 0;

      chatIds.forEach((chatId) => {
        limiter
          .schedule(() =>
            context.api
              .sendMessage(chatId, updatesMessage || '', { entities: updatesMessageEntities ?? undefined })
              // eslint-disable-next-line sonarjs/no-nested-functions
              .then(() => {
                successCount += 1;
              })
              .catch(handleError)
              // eslint-disable-next-line sonarjs/no-nested-functions
              .finally(() => {
                finishedCount += 1;
              }),
          )
          .catch(handleError);
      });

      limiter.on('done', () => {
        if (finishedCount % chunkSize === 0) {
          context.reply(getUpdateMessage(context, { totalCount, successCount, finishedCount, type })).catch(handleError);
        }
      });

      limiter.on('empty', () => {
        context.reply(getSuccessfulMessage(context, { totalCount, successCount })).catch(handleError);
        resolve();
      });
    });
  }
}
