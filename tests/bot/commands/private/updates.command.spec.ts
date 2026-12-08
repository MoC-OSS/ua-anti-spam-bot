import { getTestButtonKey, getTestTargets, UpdatesCommand } from '@bot/commands/private/updates.command';

const { mockStartBroadcast, mockCountTargets, mockWake, mockStore, mockConfig } = vi.hoisted(() => ({
  mockStartBroadcast: vi.fn(),
  mockCountTargets: vi.fn(),
  mockWake: vi.fn(),
  mockStore: { getJob: vi.fn(), cancel: vi.fn(), resume: vi.fn() },
  mockConfig: { ENV: 'local', DISABLE_LOGS_CHAT: false },
}));

vi.mock('@services/broadcast/broadcast.service', () => ({
  broadcastStore: mockStore,
  countBroadcastTargets: mockCountTargets,
  startBroadcast: mockStartBroadcast,
  wakeBroadcastWorker: mockWake,
}));

vi.mock('@bot/creator', () => ({ creatorId: 42, logsChat: -100_777 }));

vi.mock('@shared/config', () => ({ environmentConfig: mockConfig }));

vi.mock('@message', () => ({ getUpdatesMessage: vi.fn(() => 'updates message') }));

vi.mock('@utils/error-handler.util', () => ({ handleError: vi.fn() }));

const BOT_ID = 1001;

const createContext = ({
  chatId = 42,
  chatType = 'private',
  fromId = 42,
  match = 'draft-1',
  session = {} as Record<string, unknown>,
} = {}) =>
  ({
    chat: { id: chatId, type: chatType },
    from: { id: fromId },
    me: { id: BOT_ID },
    match,
    msg: { text: 'Hello all', entities: [{ type: 'bold', offset: 0, length: 5 }] },
    session: { step: 'idle', ...session },
    reply: vi.fn().mockResolvedValue({}),
    replyWithChatAction: vi.fn().mockResolvedValue(true),
    i18n: { getLocale: vi.fn().mockResolvedValue('uk') },
    t: vi.fn((key: string, parameters?: unknown) => (parameters ? `${key}:${JSON.stringify(parameters)}` : key)),
  }) as any;

const draft = (step: string) => ({ step, updatesText: 'Hello all', textEntities: [], updatesTargetCount: 3, updatesDraftId: 'draft-1' });

describe('UpdatesCommand', () => {
  let command: UpdatesCommand;

  beforeEach(() => {
    vi.resetAllMocks();
    mockConfig.ENV = 'local';
    mockConfig.DISABLE_LOGS_CHAT = false;
    mockCountTargets.mockResolvedValue(3);
    mockStartBroadcast.mockResolvedValue({ result: 'started', total: 3 });
    command = new UpdatesCommand();
    command.initMenu();
  });

  describe('initialization', () => {
    it('should ask for the text in the creator private chat', async () => {
      const context = createContext();

      await command.initialization()(context);

      expect(context.session.step).toBe('confirmation');
      expect(context.reply).toHaveBeenCalledWith('updates message', { parse_mode: 'HTML' });
    });

    it('should do nothing in a group, even for the creator', async () => {
      const context = createContext({ chatId: -500, chatType: 'supergroup' });

      await command.initialization()(context);

      expect(context.session.step).toBe('idle');
      expect(context.reply).not.toHaveBeenCalled();
    });
  });

  describe('confirmation', () => {
    it('should save the draft, show the count and the menu', async () => {
      const context = createContext({ session: { step: 'confirmation' } });

      await command.confirmation()(context);

      expect(context.session).toMatchObject({ step: 'messageSending', updatesText: 'Hello all', updatesTargetCount: 3 });
      // Menu id, button position, draft id and hash must fit Telegram's 64-byte callback data
      expect(context.session.updatesDraftId).toMatch(/^[\da-f]{12}$/);
      expect(context.reply).toHaveBeenCalledWith('updates-confirmation\nupdates-total-chats:{"count":3}');
      expect(context.reply).toHaveBeenCalledWith('Hello all', expect.objectContaining({ reply_markup: expect.anything() }));
      expect(mockStartBroadcast).not.toHaveBeenCalled();
    });

    it('should end the draft when a command comes instead of the text', async () => {
      const context = createContext({ session: { step: 'confirmation' } });

      context.msg = { text: '/updates_status', entities: [{ type: 'bot_command', offset: 0, length: 15 }] };

      await command.confirmation()(context);

      expect(mockCountTargets).not.toHaveBeenCalled();
      expect(context.session.step).toBe('idle');
      expect(context.reply).toHaveBeenCalledWith('updates-cancelled');
    });

    it('should not count or show a menu outside the creator private chat', async () => {
      const context = createContext({ chatId: -500, chatType: 'supergroup', session: { step: 'confirmation' } });

      await command.confirmation()(context);

      expect(mockCountTargets).not.toHaveBeenCalled();
      expect(context.session.step).toBe('idle');
    });
  });

  describe('messageSendingStep', () => {
    it('should ask a second time before a live broadcast and start nothing', async () => {
      const context = createContext({ session: draft('messageSending') });

      await command.messageSendingStep(context, 'live');

      expect(mockStartBroadcast).not.toHaveBeenCalled();
      expect(context.session.step).toBe('liveConfirmation');

      expect(context.reply).toHaveBeenCalledWith(
        'updates-live-question:{"count":3}',
        expect.objectContaining({ reply_markup: expect.anything() }),
      );
    });

    it('should start a live broadcast after the second confirmation', async () => {
      const context = createContext({ session: draft('liveConfirmation') });

      await command.messageSendingStep(context, 'live-yes');

      expect(mockStartBroadcast).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'live', botId: BOT_ID, creatorChatId: 42, text: 'Hello all', locale: 'uk' }),
      );

      expect(context.session).toMatchObject({ step: 'idle', updatesText: undefined });
      expect(context.reply).toHaveBeenCalledWith('updates-started:{"mode":"live","total":3}');
      expect(mockWake).toHaveBeenCalledOnce();
    });

    it('should not start a live broadcast from the first menu', async () => {
      const context = createContext({ session: draft('messageSending') });

      await command.messageSendingStep(context, 'live-yes');

      expect(mockStartBroadcast).not.toHaveBeenCalled();
    });

    it('should start nothing on a second press after a start', async () => {
      const context = createContext({ session: draft('liveConfirmation') });

      await command.messageSendingStep(context, 'live-yes');
      await command.messageSendingStep(context, 'live-yes');
      await command.messageSendingStep(context, 'test');

      expect(mockStartBroadcast).toHaveBeenCalledOnce();
    });

    it('should start nothing from a menu of an older draft', async () => {
      const context = createContext({ match: 'draft-0', session: draft('liveConfirmation') });

      await command.messageSendingStep(context, 'live-yes');
      await command.messageSendingStep(context, 'test');

      expect(mockStartBroadcast).not.toHaveBeenCalled();
    });

    it('should start nothing outside the creator private chat', async () => {
      const context = createContext({ chatId: -500, chatType: 'supergroup', session: draft('liveConfirmation') });

      await command.messageSendingStep(context, 'live-yes');

      expect(mockStartBroadcast).not.toHaveBeenCalled();
    });

    it.each(['test', 'dry'] as const)('should start a %s run at once', async (mode) => {
      const context = createContext({ session: draft('messageSending') });

      await command.messageSendingStep(context, mode);

      expect(mockStartBroadcast).toHaveBeenCalledWith(expect.objectContaining({ mode }));
    });

    it('should cancel and clear the draft', async () => {
      const context = createContext({ session: draft('liveConfirmation') });

      await command.messageSendingStep(context, 'cancel');

      expect(mockStartBroadcast).not.toHaveBeenCalled();
      expect(context.session).toMatchObject({ step: 'idle', updatesText: undefined });
      expect(context.reply).toHaveBeenCalledWith('updates-cancelled');
    });

    it('should tell when a broadcast already runs', async () => {
      mockStartBroadcast.mockResolvedValue({ result: 'busy' });
      const context = createContext({ session: draft('messageSending') });

      await command.messageSendingStep(context, 'dry');

      expect(context.reply).toHaveBeenCalledWith('updates-already-running');
      expect(mockWake).not.toHaveBeenCalled();
    });

    it('should tell when the start failed', async () => {
      mockStartBroadcast.mockResolvedValue({ result: 'failed', error: new Error('x') });
      const context = createContext({ session: draft('messageSending') });

      await command.messageSendingStep(context, 'dry');

      expect(context.reply).toHaveBeenCalledWith('updates-prepare-failed');
    });
  });

  describe('getTestTargets', () => {
    it('should use only the creator private chat outside production', () => {
      expect(getTestTargets()).toEqual({ supergroup: [], private: ['42'] });
    });

    it('should add the logs chat on production', () => {
      mockConfig.ENV = 'production';

      expect(getTestTargets()).toEqual({ supergroup: ['-100777'], private: ['42'] });
    });

    it('should not add the logs chat when it is switched off', () => {
      mockConfig.ENV = 'production';
      mockConfig.DISABLE_LOGS_CHAT = true;

      expect(getTestTargets()).toEqual({ supergroup: [], private: ['42'] });
    });
  });

  describe('getTestButtonKey', () => {
    it('should name only the creator outside production', () => {
      expect(getTestButtonKey()).toBe('updates-button-test-me');
    });

    it('should name the logs chat on production', () => {
      mockConfig.ENV = 'production';

      expect(getTestButtonKey()).toBe('updates-button-test');
    });

    it('should name only the creator when the logs chat is switched off', () => {
      mockConfig.ENV = 'production';
      mockConfig.DISABLE_LOGS_CHAT = true;

      expect(getTestButtonKey()).toBe('updates-button-test-me');
    });
  });

  describe('control commands', () => {
    it('should report no broadcast for a job of another bot', async () => {
      mockStore.getJob.mockResolvedValue({ id: 'j', botId: 999 });
      const context = createContext();

      await command.status(context);

      expect(context.reply).toHaveBeenCalledWith('updates-no-job');
    });

    it('should cancel a job of this bot and wake the worker', async () => {
      mockStore.getJob.mockResolvedValue({ id: 'j', botId: BOT_ID });
      mockStore.cancel.mockResolvedValue(true);
      const context = createContext();

      await command.cancel(context);

      expect(mockStore.cancel).toHaveBeenCalledWith('j', BOT_ID);
      expect(context.reply).toHaveBeenCalledWith('updates-cancel-requested');
      expect(mockWake).toHaveBeenCalledOnce();
    });

    it('should resume only a paused job', async () => {
      mockStore.getJob.mockResolvedValue({ id: 'j', botId: BOT_ID });
      mockStore.resume.mockResolvedValue(false);
      const context = createContext();

      await command.resume(context);

      expect(context.reply).toHaveBeenCalledWith('updates-not-paused');
      expect(mockWake).not.toHaveBeenCalled();
    });

    it('should ignore control commands outside the creator private chat', async () => {
      const context = createContext({ chatId: -500, chatType: 'supergroup' });

      await command.cancel(context);
      await command.status(context);
      await command.resume(context);

      expect(mockStore.getJob).not.toHaveBeenCalled();
    });
  });
});
