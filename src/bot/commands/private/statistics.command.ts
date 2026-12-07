import { InputFile } from 'grammy';

import moment from 'moment-timezone';

import { iterateChatRecords } from '@db/redis.client';

import { getChatStatisticsMessage, getFeaturesStatisticsMessage } from '@message';

import { statisticsGoogleService } from '@services/statistics-google.service';

import type { GrammyContext, GrammyMiddleware } from '@app-types/context';

import { createChatStatisticsAccumulator } from '@utils/chat-statistics.util';
import { handleError } from '@utils/error-handler.util';
import { logger } from '@utils/logger.util';
import { optimizeWriteContextUtility } from '@utils/optimize-write-context.util';

export class StatisticsCommand {
  /** The statistics run in progress; one at a time. */
  currentRun: Promise<void> | null = null;

  /**
   * Handle /statistics
   * Starts collecting statistics and returns at once, so the update queue keeps moving while Redis is scanned.
   * @returns The Grammy middleware function for /statistics.
   */
  middleware(): GrammyMiddleware {
    return this.handle;
  }

  /**
   * Replies when a run is in progress, otherwise starts one without awaiting it.
   * @param context - Grammy bot context.
   */
  handle: GrammyMiddleware = async (context) => {
    if (this.currentRun) {
      await context.reply('Statistics are already being collected, please wait.');

      return;
    }

    // The run is not awaited, so nothing above it catches a failure of the error replies themselves
    this.currentRun = this.collectAndReply(context)
      .catch((error: unknown) => handleError(error, 'STATISTICS'))
      .finally(() => {
        this.currentRun = null;
      });

    await context.replyWithChatAction('typing').catch(() => null);
  };

  /**
   * Scans chat sessions batch by batch, replies with the statistics and appends them to the sheet.
   * @param context - Grammy bot context.
   */
  async collectAndReply(context: GrammyContext) {
    try {
      const startedAt = Date.now();
      const accumulator = createChatStatisticsAccumulator();
      let scannedKeys = 0;

      for await (const batch of iterateChatRecords()) {
        scannedKeys += batch.scannedKeys;
        accumulator.add(batch.records);
      }

      const { features, ...chatStatistics } = accumulator.result();

      logger.info({ scannedKeys, chats: chatStatistics.totalSessionCount, durationMs: Date.now() - startedAt }, 'Statistics collected');

      await context.reply(getChatStatisticsMessage(context, chatStatistics), { parse_mode: 'HTML' });

      await context.reply(getFeaturesStatisticsMessage(context, { features, chatsCount: chatStatistics.adminsChatsCount }), {
        parse_mode: 'HTML',
      });

      await statisticsGoogleService.appendToSheet([
        moment().locale('en').format('LLL'),
        chatStatistics.totalSessionCount,
        chatStatistics.totalUserCounts,
        chatStatistics.superGroupsCount,
        chatStatistics.groupCount,
        chatStatistics.adminsChatsCount,
        chatStatistics.memberChatsCount,
        chatStatistics.botRemovedCount,
        chatStatistics.privateCount,
        chatStatistics.channelCount,
        ...Object.values(features),
      ]);
    } catch (error) {
      handleError(error);

      const writeContext = optimizeWriteContextUtility(context);

      await context
        .reply(`<b>Bot statistics failed with message:</b>\n${(error as Error).message}`)
        .catch(() => context.reply('cannot send error message.'));

      await context
        .reply(`<b>Stack:</b>\n<code>${(error as Error).stack || ''}</code>`)
        .catch(() => context.reply('cannot send error trace'));

      await context
        .replyWithDocument(new InputFile(Buffer.from(JSON.stringify(writeContext, null, 2)), `ctx-${new Date().toISOString()}.json`))
        .catch(() => context.reply('cannot send context'));

      await context
        .replyWithDocument(new InputFile(Buffer.from(JSON.stringify(error, null, 2)), `error-${new Date().toISOString()}.json`))
        .catch(() => context.reply('cannot send error file'));

      await context.reply('Cannot get statistics').catch(() => null);
    }
  }
}
