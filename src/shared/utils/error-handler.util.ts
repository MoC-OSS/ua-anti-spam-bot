import type { ErrorHandler, MiddlewareFn } from 'grammy';
import { GrammyError, HttpError, InputFile } from 'grammy';

import escapeHTML from 'escape-html';

import { logsChat } from '@bot/creator';

import { environmentConfig } from '@shared/config';

import type { GrammyContext } from '@app-types/context';

import { compactError, maskSecrets } from './compact-error.util';
import { emptyFunction } from './empty-functions.util';
import { logger } from './logger.util';
import { optimizeWriteContextUtility } from './optimize-write-context.util';

const REPEAT_LIMITED_REASONS = new Set(['API_DOWN']);
const REPEAT_WINDOW_MS = 60_000;
const repeatState = new Map<string, { loggedAt: number; suppressed: number }>();

/**
 * Handle single error with expected reason. Logs a compact line; `API_DOWN` at most once per minute.
 * @param catchError - The caught error object to log
 * @param reason - An optional human-readable description of where the error occurred
 */
export const handleError = (catchError: unknown, reason = '') => {
  const finalReason = reason || '$NO_REASON';
  let suppressed: number | undefined;

  if (REPEAT_LIMITED_REASONS.has(finalReason)) {
    const now = Date.now();
    const state = repeatState.get(finalReason);

    if (state && now - state.loggedAt < REPEAT_WINDOW_MS) {
      state.suppressed += 1;

      return;
    }

    suppressed = state?.suppressed || undefined;
    repeatState.set(finalReason, { loggedAt: now, suppressed: 0 });
  }

  logger.error({ reason: finalReason, ...compactError(catchError), suppressed }, '**** REASON-HANDLED ERROR ****');
};

/**
 * Global error handler for the bot
 * @param botError - The Grammy bot error containing the context and the thrown error
 */
export const globalErrorHandler: ErrorHandler<GrammyContext> = (botError) => {
  const { ctx, error } = botError;

  logger.error(`Error while handling update ${ctx.update.update_id}:`);

  if (error instanceof GrammyError) {
    logger.error({ description: error.description }, '**** GLOBAL-HANDLED ERROR **** Error in request:');
  } else if (error instanceof HttpError) {
    logger.error(compactError(error), '**** GLOBAL-HANDLED ERROR **** Could not contact Telegram:');
  } else {
    logger.error(compactError(error), '**** GLOBAL-HANDLED ERROR **** Unknown error:');
  }

  const writeContext = optimizeWriteContextUtility(ctx);

  logger.error({ writeContext }, '*** GLOBAL-HANDLED ERROR CTX ***');

  if (environmentConfig.DEBUG) {
    logger.trace('*** GLOBAL-HANDLED ERROR TRACE ***');
  }
};

/**
 * Wrapper to catch async errors within a stage. Helps to avoid try catch blocks in there
 * @param callback - function to enter a stage
 * @returns A wrapped middleware function that catches and logs errors
 */
export const wrapperErrorHandler =
  <TContext extends GrammyContext = GrammyContext>(callback: MiddlewareFn<TContext>): MiddlewareFn<TContext> =>
  async (context, next) => {
    try {
      if (!callback) {
        logger.error('wrapperErrorHandler received an empty value instead of function.');
      }

      return await callback(context, next);
    } catch (error) {
      handleError(error);

      const writeContext = optimizeWriteContextUtility(context);

      logger.error({ writeContext }, '*** FUNCTION-HANDLED ERROR CTX ***');

      if (!environmentConfig.DEBUG && error instanceof Error) {
        context.api
          .sendMessage(
            logsChat,
            [
              '<b>Bot failed with message:</b>',
              escapeHTML(maskSecrets(error.message)),
              '',
              '<b>Stack:</b>',
              `<code>${escapeHTML(maskSecrets(error.stack || ''))}</code>`,
            ].join('\n'),
            {
              parse_mode: 'HTML',
            },
          )
          .then(() =>
            context.api
              .sendDocument(
                logsChat,
                new InputFile(Buffer.from(JSON.stringify(writeContext, null, 2)), `ctx-${new Date().toISOString()}.json`),
              )
              .catch(handleError),
          )
          .catch(handleError);
      }

      return next().catch(emptyFunction);
    }
  };
