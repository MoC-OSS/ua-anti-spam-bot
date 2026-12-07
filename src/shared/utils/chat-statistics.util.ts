import type { ChatStatisticsMessageProperties } from '@message';

import type { ChatSession, FeaturesSessionsData, FeaturesSessionsDataKeys } from '@app-types/session';

export interface ChatStatistics extends ChatStatisticsMessageProperties {
  features: FeaturesSessionsData;
}

/**
 * Builds the zeroed feature counters in the order the statistics sheet expects.
 * @returns Feature counters set to zero
 */
export function createEmptyFeatures(): FeaturesSessionsData {
  return {
    notificationMessage: 0,
    disableChatWhileAirRaidAlert: 0,
    disableStrategicInfo: 0,
    disableDeleteMessage: 0,
    disableSwindlerMessage: 0,
    disableDeleteServiceMessage: 0,
    disableNsfwFilter: 0,
    disableDeleteAntisemitism: 0,
    enableDeleteCards: 0,
    enableDeleteUrls: 0,
    enableDeleteLocations: 0,
    enableDeleteMentions: 0,
    enableDeleteForwards: 0,
    enableDeleteCounteroffensive: 0,
    enableDeleteRussian: 0,
    enableWarnRussian: 0,
    enableDeleteObscene: 0,
    enableDeleteDenylist: 0,
    enableWarnObscene: 0,
    enableAdminCheck: 0,
    enableDeleteChannelMessages: 0,
  };
}

/**
 * Creates counters that take chat sessions batch by batch, so the caller never holds every session at once.
 * @returns `add` to fold in a batch and `result` to read the totals
 */
export function createChatStatisticsAccumulator() {
  const statistics: ChatStatistics = {
    adminsChatsCount: 0,
    botRemovedCount: 0,
    channelCount: 0,
    groupCount: 0,
    memberChatsCount: 0,
    privateCount: 0,
    superGroupsCount: 0,
    totalSessionCount: 0,
    totalUserCounts: 0,
    features: createEmptyFeatures(),
  };

  const featureKeys = Object.keys(statistics.features) as FeaturesSessionsDataKeys[];
  // SCAN may return a key twice, so each chat counts once
  const seenChatIds = new Set<string>();

  const addSession = ({ id, payload }: ChatSession) => {
    if (seenChatIds.has(id)) {
      return;
    }

    seenChatIds.add(id);
    statistics.totalSessionCount += 1;

    switch (payload.chatType) {
      case 'supergroup': {
        statistics.superGroupsCount += 1;
        break;
      }

      case 'group': {
        statistics.groupCount += 1;
        break;
      }

      case 'private': {
        statistics.privateCount += 1;
        break;
      }

      case 'channel': {
        statistics.channelCount += 1;
        break;
      }

      case undefined:
      default: {
        break;
      }
    }

    if (!payload.botRemoved) {
      statistics.totalUserCounts += payload.chatMembersCount || 1;
    }

    if (payload.chatType === 'supergroup' || payload.chatType === 'group') {
      if (payload.isBotAdmin) {
        statistics.adminsChatsCount += 1;
      } else {
        statistics.memberChatsCount += 1;
      }

      if (payload.botRemoved) {
        statistics.botRemovedCount += 1;
      }
    }

    if (payload.chatSettings?.airRaidAlertSettings) {
      featureKeys.forEach((key) => {
        statistics.features[key] +=
          key === 'notificationMessage' ? +payload.chatSettings.airRaidAlertSettings[key] : +!!payload.chatSettings[key];
      });
    }
  };

  return {
    add: (sessions: ChatSession[]) => {
      sessions.forEach((session) => addSession(session));
    },
    result: (): ChatStatistics => statistics,
  };
}
