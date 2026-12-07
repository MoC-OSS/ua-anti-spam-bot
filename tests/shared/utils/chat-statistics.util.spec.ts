import type { ChatSession, FeaturesSessionsData } from '@app-types/session';

import { createChatStatisticsAccumulator, createEmptyFeatures } from '@utils/chat-statistics.util';

const session = (id: string, payload: Record<string, unknown>) => ({ id, payload }) as unknown as ChatSession;

const sessions: ChatSession[] = [
  session('-1', {
    chatType: 'supergroup',
    isBotAdmin: true,
    chatMembersCount: 120,
    chatSettings: { airRaidAlertSettings: { notificationMessage: true }, enableDeleteUrls: true, disableNsfwFilter: false },
  }),
  session('-2', { chatType: 'supergroup', isBotAdmin: false, botRemoved: true, chatMembersCount: 30, chatSettings: {} }),
  session('-3', {
    chatType: 'group',
    isBotAdmin: true,
    chatSettings: { airRaidAlertSettings: { notificationMessage: false }, enableDeleteObscene: true },
  }),
  session('4', { chatType: 'private' }),
  session('-5', { chatType: 'channel', chatMembersCount: 7 }),
  session('-6', {}),
];

/**
 * The computation `/statistics` used before batching, kept as the reference.
 * @param chatSessions - all sessions at once
 * @returns the same totals the command reported
 */
const referenceStatistics = (chatSessions: ChatSession[]) => {
  const byType = (type: string) => chatSessions.filter((item) => item.payload.chatType === type);
  const groups = [...byType('supergroup'), ...byType('group')];
  const features: FeaturesSessionsData = createEmptyFeatures();

  chatSessions
    .filter((item) => item.payload.chatSettings && item.payload.chatSettings.airRaidAlertSettings)
    .forEach((item) => {
      (Object.keys(features) as (keyof FeaturesSessionsData)[]).forEach((key) => {
        features[key] +=
          key === 'notificationMessage' ? +item.payload.chatSettings.airRaidAlertSettings[key] : +!!item.payload.chatSettings[key];
      });
    });

  return {
    adminsChatsCount: groups.filter((item) => item.payload.isBotAdmin).length,
    botRemovedCount: groups.filter((item) => item.payload.botRemoved).length,
    channelCount: byType('channel').length,
    groupCount: byType('group').length,
    memberChatsCount: groups.filter((item) => !item.payload.isBotAdmin).length,
    privateCount: byType('private').length,
    superGroupsCount: byType('supergroup').length,
    totalSessionCount: chatSessions.length,
    totalUserCounts: chatSessions
      .filter((item) => !item.payload.botRemoved)
      .reduce((accumulator, item) => accumulator + (item.payload.chatMembersCount || 1), 0),
    features,
  };
};

describe('createChatStatisticsAccumulator', () => {
  describe('positive cases', () => {
    it('should match the reference computation when sessions come in batches', () => {
      const accumulator = createChatStatisticsAccumulator();

      accumulator.add(sessions.slice(0, 2));
      accumulator.add([]);
      accumulator.add(sessions.slice(2));

      expect(accumulator.result()).toEqual(referenceStatistics(sessions));
    });

    it('should keep the feature order used by the statistics sheet', () => {
      expect(Object.keys(createChatStatisticsAccumulator().result().features)).toEqual(Object.keys(createEmptyFeatures()));
      expect(Object.keys(createEmptyFeatures())[0]).toBe('notificationMessage');
    });
  });

  describe('negative cases', () => {
    it('should count a chat once when SCAN returns it twice', () => {
      const accumulator = createChatStatisticsAccumulator();

      accumulator.add(sessions);
      accumulator.add(sessions.slice(0, 1));

      expect(accumulator.result()).toEqual(referenceStatistics(sessions));
    });

    it('should return zeros for no sessions', () => {
      expect(createChatStatisticsAccumulator().result()).toEqual(referenceStatistics([]));
    });
  });
});
