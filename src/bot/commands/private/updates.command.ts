import { randomBytes } from 'node:crypto';

import { Menu } from '@grammyjs/menu';

import { creatorId, logsChat } from '@bot/creator';

import { getUpdatesMessage } from '@message';

import type { StartBroadcastResult } from '@services/broadcast/broadcast.service';
import { broadcastStore, countBroadcastTargets, startBroadcast, wakeBroadcastWorker } from '@services/broadcast/broadcast.service';
import type { BroadcastMode } from '@services/broadcast/broadcast.store';

import { environmentConfig } from '@shared/config';

import type { GrammyContext, GrammyMenuContext } from '@app-types/context';

import { handleError } from '@utils/error-handler.util';

/**
 * Tells whether the update comes from the creator's private chat, the only place where a broadcast starts.
 * @param context - Grammy bot context
 * @returns True in the creator's private chat
 */
export function isCreatorPrivateChat(context: GrammyContext): boolean {
  return context.chat?.type === 'private' && context.chat.id === creatorId && context.from?.id === creatorId;
}

export interface GetTestTargetsReturn {
  supergroup: string[];
  private: string[];
}

/**
 * Chats of a test run: the creator's private chat and, on production with the logs chat on, the logs chat.
 * @returns The test targets per queue
 */
export function getTestTargets(): GetTestTargetsReturn {
  const hasLogsChat = environmentConfig.ENV === 'production' && !environmentConfig.DISABLE_LOGS_CHAT;

  return { supergroup: hasLogsChat ? [String(logsChat)] : [], private: [String(creatorId)] };
}

/**
 * The label key of the test button, so the label names the real test targets.
 * @returns The key for "me and the logs chat" or for "only me"
 */
export function getTestButtonKey(): 'updates-button-test' | 'updates-button-test-me' {
  return getTestTargets().supergroup.length > 0 ? 'updates-button-test' : 'updates-button-test-me';
}

type UpdatesAction = 'cancel' | 'dry' | 'live' | 'live-yes' | 'test';

/**
 * The draft id that a menu button carries.
 * @param context - Grammy menu context
 * @returns The draft id of the session
 */
const draftPayload = (context: GrammyMenuContext) => context.session.updatesDraftId ?? '';

export class UpdatesCommand {
  private menu: Menu<GrammyMenuContext> | undefined;

  private liveMenu: Menu<GrammyMenuContext> | undefined;

  public async middleware(context: GrammyContext) {
    if (!isCreatorPrivateChat(context)) {
      context.session.step = 'idle';

      return;
    }

    const userInput = context.msg?.text;
    const textEntities = context.msg?.entities;

    // A command typed instead of the text ends the draft; it never becomes the broadcast text
    if (textEntities?.some((entity) => entity.type === 'bot_command' && entity.offset === 0)) {
      this.resetSession(context);
      await context.reply(context.t('updates-cancelled'));

      return;
    }

    context.session.updatesText = userInput;
    context.session.textEntities = textEntities ?? undefined;
    // Buttons carry the draft id, so a menu of an older draft starts nothing; short, because callback data has 64 bytes
    context.session.updatesDraftId = randomBytes(6).toString('hex');
    context.session.step = 'messageSending';
    await context.replyWithChatAction('typing');

    const count = await countBroadcastTargets();

    context.session.updatesTargetCount = count;

    await context.reply(`${context.t('updates-confirmation')}\n${context.t('updates-total-chats', { count })}`);
    await context.reply(userInput || '', { entities: textEntities ?? undefined, reply_markup: this.menu });
  }

  initMenu() {
    const button = (key: string, action: UpdatesAction) =>
      [
        { text: (context: GrammyMenuContext) => context.t(key), payload: draftPayload },
        (context: GrammyMenuContext) => this.messageSendingStep(context, action),
      ] as const;

    this.menu = new Menu<GrammyMenuContext>('updatesMenu', { onMenuOutdated: false })
      .text(...button('updates-button-live', 'live'))
      .row()
      .text({ text: (context) => context.t(getTestButtonKey()), payload: draftPayload }, (context) =>
        this.messageSendingStep(context, 'test'),
      )
      .text(...button('updates-button-dry', 'dry'))
      .row()
      .text(...button('updates-button-cancel', 'cancel'));

    this.liveMenu = new Menu<GrammyMenuContext>('updatesLiveMenu', { onMenuOutdated: false })
      .text(
        {
          text: (context) => context.t('updates-button-live-yes', { count: context.session.updatesTargetCount ?? 0 }),
          payload: draftPayload,
        },
        (context) => this.messageSendingStep(context, 'live-yes'),
      )
      .row()
      .text(...button('updates-button-live-no', 'cancel'));

    this.menu.register(this.liveMenu);

    return this.menu;
  }

  initialization() {
    // eslint-disable-next-line unicorn/consistent-function-scoping
    return async (context: GrammyContext) => {
      if (!isCreatorPrivateChat(context)) {
        return;
      }

      context.session.step = 'confirmation';
      await context.reply(getUpdatesMessage(context), { parse_mode: 'HTML' });
    };
  }

  confirmation() {
    return this.middleware.bind(this);
  }

  /**
   * Handles a button of the confirmation menus.
   * @param context - Grammy bot context
   * @param action - The pressed button
   */
  async messageSendingStep(context: GrammyContext, action: UpdatesAction) {
    const { step } = context.session;

    const expectedSteps = { 'live-yes': ['liveConfirmation'], cancel: ['messageSending', 'liveConfirmation'] }[action as string] ?? [
      'messageSending',
    ];

    // An old menu, a second press or another chat starts nothing
    const isCurrentDraft = !!context.session.updatesDraftId && context.match === context.session.updatesDraftId;

    if (!isCreatorPrivateChat(context) || !expectedSteps.includes(step ?? '') || !context.session.updatesText || !isCurrentDraft) {
      return;
    }

    if (action === 'cancel') {
      this.resetSession(context);
      await context.reply(context.t('updates-cancelled'));

      return;
    }

    if (action === 'live') {
      context.session.step = 'liveConfirmation';

      await context.reply(context.t('updates-live-question', { count: context.session.updatesTargetCount ?? 0 }), {
        reply_markup: this.liveMenu,
      });

      return;
    }

    const mode: BroadcastMode = action === 'live-yes' ? 'live' : action;
    const text = context.session.updatesText;
    const entities = context.session.textEntities ?? [];

    this.resetSession(context);

    const result = await startBroadcast({
      botId: context.me.id,
      mode,
      creatorChatId: creatorId,
      locale: await this.getLocale(context),
      text,
      entities,
      testTargets: getTestTargets(),
    });

    await this.replyToStart(context, result, mode);
  }

  /**
   * Handles `/updates_status`.
   * @param context - Grammy bot context
   */
  async status(context: GrammyContext) {
    if (!isCreatorPrivateChat(context)) {
      return;
    }

    const job = await broadcastStore.getJob();

    if (!job || job.botId !== context.me.id) {
      await context.reply(context.t('updates-no-job'));

      return;
    }

    await context.reply(
      context.t('updates-status', {
        mode: job.mode,
        status: job.status,
        total: job.total,
        sent: job.sent,
        blocked: job.blocked,
        failed: job.failed,
        unknown: job.unknown,
        left: job.supergroupsLeft + job.privateLeft,
        startedAt: new Date(job.startedAt).toISOString(),
      }),
    );
  }

  /**
   * Handles `/updates_cancel`.
   * @param context - Grammy bot context
   */
  async cancel(context: GrammyContext) {
    if (!isCreatorPrivateChat(context)) {
      return;
    }

    const job = await broadcastStore.getJob();

    if (!job || !(await broadcastStore.cancel(job.id, context.me.id))) {
      await context.reply(context.t('updates-no-job'));

      return;
    }

    await context.reply(context.t('updates-cancel-requested'));
    wakeBroadcastWorker();
  }

  /**
   * Handles `/updates_resume`.
   * @param context - Grammy bot context
   */
  async resume(context: GrammyContext) {
    if (!isCreatorPrivateChat(context)) {
      return;
    }

    const job = await broadcastStore.getJob();

    if (!job || !(await broadcastStore.resume(job.id, context.me.id, Date.now()))) {
      await context.reply(context.t('updates-not-paused'));

      return;
    }

    await context.reply(context.t('updates-resume-requested'));
    wakeBroadcastWorker();
  }

  /**
   * Clears the broadcast draft, so the menus start nothing again.
   * @param context - Grammy bot context
   */
  private resetSession(context: GrammyContext) {
    context.session.step = 'idle';
    context.session.updatesText = undefined;
    context.session.textEntities = undefined;
    context.session.updatesTargetCount = undefined;
    context.session.updatesDraftId = undefined;
  }

  /**
   * Reads the creator's locale for the worker's messages.
   * @param context - Grammy bot context
   * @returns The locale
   */
  private async getLocale(context: GrammyContext): Promise<string> {
    try {
      return (await context.i18n.getLocale()) || 'uk';
    } catch {
      return 'uk';
    }
  }

  /**
   * Replies with the result of a start.
   * @param context - Grammy bot context
   * @param result - The start result
   * @param mode - The mode
   */
  private async replyToStart(context: GrammyContext, result: StartBroadcastResult, mode: BroadcastMode) {
    if (result.result === 'started') {
      await context.reply(context.t('updates-started', { mode, total: result.total }));
      wakeBroadcastWorker();

      return;
    }

    if (result.result === 'busy') {
      await context.reply(context.t('updates-already-running'));

      return;
    }

    handleError(result.error, 'UPDATES');
    await context.reply(context.t('updates-prepare-failed'));
  }
}
