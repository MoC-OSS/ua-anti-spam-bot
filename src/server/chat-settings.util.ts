/**
 * Chat-settings defaults and write rules shared by the web-app API handlers.
 */
import type { ChatSettings } from '@app-types/session';

/**
 * Settings a chat has before an admin changes anything.
 * @returns A fresh object, safe to mutate.
 */
export const getDefaultChatSettings = (): Required<ChatSettings> => ({
  disableChatWhileAirRaidAlert: false,
  disableStrategicInfo: false,
  disableDeleteMessage: false,
  disableSwindlerMessage: false,
  disableDeleteServiceMessage: false,
  disableNsfwFilter: false,
  disableDeleteAntisemitism: false,
  enableDeleteCards: false,
  enableDeleteUrls: false,
  enableDeleteCounteroffensive: false,
  enableDeleteLocations: false,
  enableDeleteMentions: false,
  enableDeleteForwards: false,
  enableDeleteRussian: false,
  enableWarnRussian: false,
  enableDeleteObscene: false,
  enableDeleteDenylist: false,
  enableWarnObscene: false,
  denylist: [],
  enableAdminCheck: false,
  enableDeleteChannelMessages: false,
  airRaidAlertSettings: {
    regionIds: [],
    notificationMessage: false,
  },
});

/**
 * Builds the settings to store from an admin's update.
 * While air-raid alerts are off, the alarm settings stay as stored and the incoming ones are ignored.
 * @param incoming - Settings sent by the web app.
 * @param stored - Settings currently stored for the chat, if any.
 * @param isAlarmEnabled - Whether the air-raid alert feature is on.
 * @returns The settings to save.
 */
export const withLockedAlarmSettings = (
  incoming: ChatSettings,
  stored: ChatSettings | undefined,
  isAlarmEnabled: boolean,
): ChatSettings => {
  if (isAlarmEnabled) {
    return incoming;
  }

  const defaults = getDefaultChatSettings();

  return {
    ...incoming,
    airRaidAlertSettings: stored?.airRaidAlertSettings ?? defaults.airRaidAlertSettings,
    disableChatWhileAirRaidAlert: stored?.disableChatWhileAirRaidAlert ?? defaults.disableChatWhileAirRaidAlert,
  };
};
