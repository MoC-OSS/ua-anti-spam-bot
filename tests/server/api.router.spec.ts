import type { Bot } from 'grammy';

import express from 'express';
import request from 'supertest';

import { apiRouter } from '@server/api.router';
import { getDefaultChatSettings } from '@server/chat-settings.util';

import type { GrammyContext } from '@app-types/context';
import type { ChatSessionData, ChatSettings } from '@app-types/session';

const mocks = vi.hoisted(() => ({
  config: { DISABLE_ALARM_API: true },
  getChatSession: vi.fn(),
  updateChatSettings: vi.fn(),
  getRegions: vi.fn(),
  getAlerts: vi.fn(),
  getChatMember: vi.fn(),
  getChat: vi.fn(),
  getLinkedChats: vi.fn(),
  updateChatsList: vi.fn(),
}));

vi.mock('@shared/config', () => ({ environmentConfig: mocks.config }));

vi.mock('@utils/logger.util', () => ({ logger: { warn: vi.fn() } }));

vi.mock('@services/redis.service', () => ({
  redisService: {
    getChatSession: mocks.getChatSession,
    updateChatSettings: mocks.updateChatSettings,
  },
}));

vi.mock('@services/alarm.service', () => ({
  alarmService: { getAlerts: mocks.getAlerts },
}));

vi.mock('@services/alarm-chat.service', () => ({
  alarmChatService: { isAnyAlarmNow: () => false },
}));

vi.mock('@services/stfalcon-alarm-api.service', () => ({
  stfalconAlarmApiService: { getRegions: mocks.getRegions },
}));

vi.mock('@server/middleware/headers.middleware', () => ({
  headersMiddleware: (_request: unknown, _response: unknown, next: () => void) => next(),
}));

vi.mock('@server/middleware/web-view-auth.middleware', () => ({
  validateMiddleware: (_request: unknown, _response: unknown, next: () => void) => next(),
}));

vi.mock('@server/helpers.util', () => ({
  getChatAvatar: () => Promise.resolve(''),
  getLinkedChats: mocks.getLinkedChats,
  getUserIdFromAuthorizationHeader: () => '1',
  updateChatsList: mocks.updateChatsList,
}));

const CHAT_ID = '-1001234567890';

const botMock = {
  api: {
    getChat: mocks.getChat,
    getChatMemberCount: () => Promise.resolve(42),
    getChatMember: mocks.getChatMember,
  },
} as unknown as Bot<GrammyContext>;

const createApp = () => {
  const app = express();

  app.use(express.json());
  app.use('/api', apiRouter(botMock));

  return app;
};

const storedAlarmSettings = { regionIds: ['14'], notificationMessage: true };

const buildSession = (chatSettings: Partial<ChatSettings>): ChatSessionData => ({
  chatMembersCount: 42,
  botRemoved: false,
  chatSettings: { ...getDefaultChatSettings(), ...chatSettings },
});

const getSavedSettings = () => mocks.updateChatSettings.mock.calls[0][1] as ChatSettings;

const requestedSettings: ChatSettings = {
  ...getDefaultChatSettings(),
  enableDeleteUrls: true,
  disableChatWhileAirRaidAlert: true,
  airRaidAlertSettings: { regionIds: ['31'], notificationMessage: true },
};

describe('apiRouter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.config.DISABLE_ALARM_API = true;
    mocks.getAlerts.mockResolvedValue([]);
    mocks.getRegions.mockResolvedValue([{ regionId: '31', regionName: 'м. Київ', regionType: 'State', regionChildIds: [] }]);
    mocks.getChatSession.mockResolvedValue(buildSession({ airRaidAlertSettings: storedAlarmSettings }));
    mocks.updateChatSettings.mockResolvedValue('OK');
    mocks.getChatMember.mockResolvedValue({ status: 'administrator' });
    mocks.getChat.mockResolvedValue({ id: Number(CHAT_ID), type: 'supergroup', title: 'Test chat' });
    mocks.getLinkedChats.mockResolvedValue([]);
    mocks.updateChatsList.mockResolvedValue([]);
  });

  describe('GET /api/chats', () => {
    it('answers once with an empty list and looks up no chat when nothing is linked', async () => {
      const response = await request(createApp()).get('/api/chats');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ chats: [] });
      expect(mocks.updateChatsList).not.toHaveBeenCalled();
    });
  });

  describe('chat access', () => {
    it.each(['member', 'left'])('refuses GET for a %s with no Redis read', async (status) => {
      mocks.getChatMember.mockResolvedValue({ status });

      const response = await request(createApp()).get(`/api/chats/${CHAT_ID}`);

      expect(response.status).toBe(403);
      expect(response.body).toEqual({ message: 'Forbidden' });
      expect(mocks.getChatSession).not.toHaveBeenCalled();
      expect(mocks.getChat).not.toHaveBeenCalled();
      expect(mocks.getAlerts).not.toHaveBeenCalled();
    });

    it('refuses GET for a chat Telegram does not know', async () => {
      mocks.getChatMember.mockRejectedValue(new Error('Bad Request: chat not found'));

      const response = await request(createApp()).get(`/api/chats/${CHAT_ID}`);

      expect(response.status).toBe(403);
    });

    it('refuses PUT for a member and keeps the stored settings', async () => {
      mocks.getChatMember.mockResolvedValue({ status: 'member' });

      const response = await request(createApp()).put('/api/settings').send({ id: CHAT_ID, settings: requestedSettings });

      expect(response.status).toBe(403);
      expect(mocks.getChatSession).not.toHaveBeenCalled();
      expect(mocks.updateChatSettings).not.toHaveBeenCalled();
    });

    it.each([42, '@channel', null, '-0100'])('refuses PUT with the chat id %s', async (id) => {
      const response = await request(createApp()).put('/api/settings').send({ id, settings: requestedSettings });

      expect(response.status).toBe(403);
      expect(mocks.updateChatSettings).not.toHaveBeenCalled();
    });

    it.each(['text', null, [1]])('answers 400 for settings %s', async (settings) => {
      const response = await request(createApp()).put('/api/settings').send({ id: CHAT_ID, settings });

      expect(response.status).toBe(400);
      expect(mocks.updateChatSettings).not.toHaveBeenCalled();
    });

    it('checks and saves the same chat on PUT', async () => {
      await request(createApp()).put('/api/settings').send({ id: CHAT_ID, settings: requestedSettings });

      expect(mocks.getChatMember).toHaveBeenCalledWith(CHAT_ID, 1);
      expect(mocks.updateChatSettings).toHaveBeenCalledWith(CHAT_ID, expect.any(Object));
    });

    it('checks the caller against the requested chat', async () => {
      await request(createApp()).get(`/api/chats/${CHAT_ID}`);

      expect(mocks.getChatMember).toHaveBeenCalledWith(CHAT_ID, 1);
    });
  });

  describe('GET /api/chats/:id', () => {
    it('reports air-raid alerts as off and returns no regions while DISABLE_ALARM_API is true', async () => {
      mocks.config.DISABLE_ALARM_API = true;

      const response = await request(createApp()).get(`/api/chats/${CHAT_ID}`);

      expect(response.status).toBe(200);
      expect(response.body.features).toEqual({ airRaidAlert: false });
      expect(response.body.regions).toEqual([]);
      expect(response.body.alerts).toEqual([]);
      expect(mocks.getRegions).not.toHaveBeenCalled();
    });

    it('reports air-raid alerts as on and returns regions while DISABLE_ALARM_API is false', async () => {
      mocks.config.DISABLE_ALARM_API = false;

      const response = await request(createApp()).get(`/api/chats/${CHAT_ID}`);

      expect(response.status).toBe(200);
      expect(response.body.features).toEqual({ airRaidAlert: true });
      expect(response.body.regions).toHaveLength(1);
    });

    it('keeps the existing response fields', async () => {
      const response = await request(createApp()).get(`/api/chats/${CHAT_ID}`);

      expect(Object.keys(response.body as object)).toEqual(expect.arrayContaining(['alerts', 'chat', 'features', 'regions', 'settings']));
      expect(Object.keys(response.body as object)).toHaveLength(5);
      expect(response.body.chat).toMatchObject({ id: CHAT_ID, name: 'Test chat', users: 42, airAlarm: false });
      expect(response.body.settings.airRaidAlertSettings).toEqual(storedAlarmSettings);
    });

    it('fills in default settings for a chat without a stored session', async () => {
      mocks.getChatSession.mockResolvedValue(null);

      const response = await request(createApp()).get(`/api/chats/${CHAT_ID}`);

      expect(response.body.settings).toEqual(getDefaultChatSettings());
    });
  });

  describe('PUT /api/settings', () => {
    it('keeps the stored alarm settings and saves the rest while DISABLE_ALARM_API is true', async () => {
      mocks.config.DISABLE_ALARM_API = true;

      const response = await request(createApp()).put('/api/settings').send({ id: CHAT_ID, settings: requestedSettings });

      expect(response.status).toBe(200);
      expect(mocks.updateChatSettings).toHaveBeenCalledWith(CHAT_ID, expect.any(Object));
      expect(getSavedSettings().airRaidAlertSettings).toEqual(storedAlarmSettings);
      expect(getSavedSettings().disableChatWhileAirRaidAlert).toBe(false);
      expect(getSavedSettings().enableDeleteUrls).toBe(true);
    });

    it('stores default alarm settings for a chat without a session while DISABLE_ALARM_API is true', async () => {
      mocks.config.DISABLE_ALARM_API = true;
      mocks.getChatSession.mockResolvedValue(null);

      await request(createApp()).put('/api/settings').send({ id: CHAT_ID, settings: requestedSettings });

      expect(getSavedSettings().airRaidAlertSettings).toEqual({ regionIds: [], notificationMessage: false });
      expect(getSavedSettings().enableDeleteUrls).toBe(true);
    });

    it('saves the requested alarm settings while DISABLE_ALARM_API is false', async () => {
      mocks.config.DISABLE_ALARM_API = false;

      await request(createApp()).put('/api/settings').send({ id: CHAT_ID, settings: requestedSettings });

      expect(getSavedSettings()).toEqual(requestedSettings);
    });
  });
});
