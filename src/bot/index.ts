/**
 * @module index
 * @description Application entry point. Initializes TensorFlow in production mode,
 * creates the bot instance, starts the grammyjs runner, and launches the Express health server.
 */

import { run } from '@grammyjs/runner';
import { Api, Bot } from 'grammy';

import ms from 'ms';
import type * as z from 'zod';

import * as redisClient from '@db/redis.client';

import { alarmService } from '@services/alarm.service';
import { sendBroadcastMessage } from '@services/broadcast/broadcast.sender';
import { broadcastStore, setBroadcastWorker } from '@services/broadcast/broadcast.service';
import { BroadcastWorker } from '@services/broadcast/broadcast.worker';

import { environmentConfig } from '@shared/config';
import { validateBotEnvironment } from '@shared/config/bot.schema';
import { formatEnvironmentErrors } from '@shared/config/format-errors';

import * as tf from '@tensorflow/tfjs-node';

import type { GrammyContext } from '@app-types/context';

import { compactError } from '@utils/compact-error.util';
import { sleep } from '@utils/generic.util';
import { logger } from '@utils/logger.util';

import { version } from '../../package.json';

import { getBot } from './bot';
import { attachBotApiRoutes, startHealthCheckServer } from './bot-server';
import { logsChat } from './creator';
import { i18n } from './i18n';
import type { ShutdownResources } from './shutdown';
import { buildShutdownSteps, createShutdown } from './shutdown';

(async () => {
  try {
    validateBotEnvironment(environmentConfig);
  } catch (error) {
    logger.error(formatEnvironmentErrors(error as z.ZodError));
    // eslint-disable-next-line unicorn/no-process-exit
    process.exit(1);
  }

  // Registered before the async startup, so a stop during model loading also exits cleanly
  const resources: ShutdownResources = {};

  // Open timers and the NSFW worker thread keep the event loop alive, so the shutdown ends with an explicit exit
  const shutdown = createShutdown({
    steps: buildShutdownSteps({
      resources,
      isAlarmEnabled: !environmentConfig.DISABLE_ALARM_API,
      disableAlarm: () => alarmService.disable('shutdown'),
      redis: redisClient.client,
    }),
  });

  process.on('SIGINT', (signal) => {
    shutdown(signal).catch(() => {});
  });

  process.on('SIGTERM', (signal) => {
    shutdown(signal).catch(() => {});
  });

  /**
   * Tensorflow.js offers two flags, enableProdMode and enableDebugMode.
   * If you're going to use any TF model in production, be sure to enable prod mode before loading models.
   */
  if (environmentConfig.ENV === 'production') {
    tf.enableProdMode();
  }

  // Start health-check server immediately so ALB probes pass during model loading.
  const { app: healthApp, server: healthServer } = startHealthCheckServer();

  resources.server = healthServer;

  logger.info('Waiting for the old instance to down...');
  await sleep(environmentConfig.ENV === 'local' ? 0 : ms('5s'));
  logger.info('Starting a new instance...');

  const initialBot = new Bot<GrammyContext>(environmentConfig?.BOT_TOKEN);
  const bot = await getBot(initialBot);

  attachBotApiRoutes(healthApp, bot);

  const runner = run(bot, {
    runner: {
      fetch: {
        allowed_updates: [
          'chat_member',
          'edited_message',
          'channel_post',
          'edited_channel_post',
          'inline_query',
          'chosen_inline_result',
          'callback_query',
          'shipping_query',
          'pre_checkout_query',
          'poll',
          'poll_answer',
          'my_chat_member',
          'chat_member',
          'chat_join_request',
          'message',
        ],
      },
    },
  });

  resources.runner = runner;

  /**
   * Check when the bot is run
   */
  if (!bot.isInited()) {
    await bot.init();
  }

  logger.info(`Bot @${bot.botInfo.username} started! ${new Date().toString()}`);

  if (environmentConfig.ENV !== 'local') {
    bot.api
      .sendMessage(logsChat, `🎉 <b>Bot @${bot.botInfo.username} has been started!</b> v${version}\n<i>${new Date().toString()}</i>`, {
        parse_mode: 'HTML',
      })
      .catch(() => {
        logger.error('This bot is not authorized in this LOGS chat!');
      });
  }

  // Sends the /updates broadcast outside the update handlers; its own Api keeps each send under the lease time
  const broadcastApi = new Api(environmentConfig.BOT_TOKEN, { timeoutSeconds: 20 });
  // A short timeout keeps a creator message inside the shutdown time limit
  const notifyApi = new Api(environmentConfig.BOT_TOKEN, { timeoutSeconds: 5 });

  const broadcastWorker = new BroadcastWorker({
    store: broadcastStore,
    botId: bot.botInfo.id,
    send: (chatId, text, entities, wait) => sendBroadcastMessage(broadcastApi, chatId, text, entities, wait),
    notify: (chatId, text) => notifyApi.sendMessage(chatId, text),
    texts: (locale, key, parameters) => i18n.t(locale, key, parameters),
  });

  setBroadcastWorker(broadcastWorker);
  resources.broadcastWorker = broadcastWorker;
  broadcastWorker.start();

  const newMemoryUsage = process.memoryUsage();

  logger.info(`Memory Usage: ${newMemoryUsage.rss / 1024 / 1024} MB`);
})().catch((error) => {
  logger.error({ err: compactError(error) }, 'FATAL: Bot crashed with error');
  throw error;
});
