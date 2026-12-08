import { Composer } from 'grammy';

import Bottleneck from 'bottleneck';

import { iterateUniqueChatRecords } from '@db/redis.client';

import { getSuccessfulMessage, getUpdateMessage } from '@message';

import type { GrammyContext } from '@app-types/context';

import { handleError } from '@utils/error-handler.util';

const supportChatId = -1_001_788_350_185;
const pollId = 4080;
const skippedTopCount = 10;
const topCount = 60;

interface PollCandidate {
  id: string;
  membersCount: number;
}

interface CollectPollCandidatesReturn {
  top: PollCandidate[];
  total: number;
}

/**
 * Keeps the supergroups with the most members while the sessions stream in.
 * @returns The largest supergroups, sorted from largest, ties in scan order, and the number of qualifying supergroups
 */
async function collectPollCandidates(): Promise<CollectPollCandidatesReturn> {
  const top: PollCandidate[] = [];
  let total = 0;

  for await (const batch of iterateUniqueChatRecords()) {
    const candidates = batch
      .filter((session) => session.payload.chatType === 'supergroup' && !session.payload.botRemoved && session.payload.chatMembersCount)
      .filter((session) => +session.id !== supportChatId);

    total += candidates.length;

    for (const session of candidates) {
      const candidate = { id: session.id, membersCount: session.payload.chatMembersCount };
      // After equal counts, so ties keep scan order
      const index = top.findIndex((entry) => entry.membersCount < candidate.membersCount);

      if (index === -1) {
        top.push(candidate);
      } else {
        top.splice(index, 0, candidate);
      }

      top.length = Math.min(top.length, topCount);
    }
  }

  return { top, total };
}

/**
 * Sends a feature poll message to selected supergroups using rate-limited bulk sending.
 * @param context - The Grammy context from the triggering update.
 * @param chatIds - The ids of the chats to receive the poll message.
 */
async function bulkSending(context: GrammyContext, chatIds: string[]) {
  return new Promise<void>((resolve) => {
    const limiter = new Bottleneck({
      maxConcurrent: 1,
      minTime: 3000,
    });

    const message = `<b>Вітання від команди UA Anti Spam Bot! 🇺🇦</b>

Ми плануємо додати новий функціонал, який дозволить блокувати повідомлення, що відносяться до підготовки та проведення контрнаступу. Зайва інформація в мережі тільки шкодить підготовці.

Чи буде такий функціонал корисним для вашого каналу або групи? Ми вкрай зацікавлені у вашій думці, оскільки вона буде важливим фактором у прийнятті рішення щодо старту розробки. Чекаємо ваші відповіді якнайшвидше.

Дякую!`.trim();

    const totalCount = chatIds.length;
    const chunkSize = Math.ceil(totalCount / 10);
    let finishedCount = 0;
    let successCount = 0;

    chatIds.forEach((chatId) => {
      limiter
        .schedule(async () => {
          await context.api
            .sendMessage(chatId, message, { parse_mode: 'HTML' })
            // eslint-disable-next-line sonarjs/no-nested-functions
            .then(() => {
              successCount += 1;
            })
            .catch(handleError)
            // eslint-disable-next-line sonarjs/no-nested-functions
            .finally(() => {
              finishedCount += 1;
            });

          await context.api.forwardMessage(+chatId, supportChatId, pollId);
        })
        .catch(handleError);
    });

    limiter.on('done', () => {
      if (finishedCount % chunkSize === 0) {
        context.reply(getUpdateMessage(context, { totalCount, successCount, finishedCount, type: 'feature_poll' })).catch(handleError);
      }
    });

    limiter.on('empty', () => {
      context.reply(getSuccessfulMessage(context, { totalCount, successCount })).catch(handleError);
      resolve();
    });
  });
}

/** Composer that handles the `/feature_poll` command to survey supergroups about new features. */
export const featurePollComposer = new Composer<GrammyContext>();

featurePollComposer.command('feature_poll', async (context) => {
  const { top, total } = await collectPollCandidates();
  const sessions = top.slice(skippedTopCount, topCount).map((candidate) => candidate.id);

  await context.reply('Check if has access to the group');
  await context.api.getChat(supportChatId);

  if (sessions.length > 0) {
    await context.reply(`Started feature poll, sessions: ${sessions.length}`);
    await bulkSending(context, sessions);
    await context.reply('Ended feature poll');
  } else {
    await context.reply(`There are no sessions. Total sessions: ${total}`);
  }
});
