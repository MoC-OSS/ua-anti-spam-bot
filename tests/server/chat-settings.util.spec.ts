import { getDefaultChatSettings, withLockedAlarmSettings } from '@server/chat-settings.util';

import type { ChatSettings } from '@app-types/session';

const buildSettings = (overrides: Partial<ChatSettings> = {}): ChatSettings => ({
  ...getDefaultChatSettings(),
  ...overrides,
});

describe('chat-settings.util', () => {
  describe(getDefaultChatSettings.name, () => {
    it('returns alarm settings switched off', () => {
      const defaults = getDefaultChatSettings();

      expect(defaults.airRaidAlertSettings).toEqual({ regionIds: [], notificationMessage: false });
      expect(defaults.disableChatWhileAirRaidAlert).toBe(false);
    });

    it('returns a new object on every call', () => {
      const first = getDefaultChatSettings();

      first.airRaidAlertSettings.regionIds.push('1');

      expect(getDefaultChatSettings().airRaidAlertSettings.regionIds).toEqual([]);
    });
  });

  describe(withLockedAlarmSettings.name, () => {
    const incoming = buildSettings({
      enableDeleteUrls: true,
      disableChatWhileAirRaidAlert: true,
      airRaidAlertSettings: { regionIds: ['31'], notificationMessage: true },
    });

    it('saves the incoming settings unchanged while alerts are on', () => {
      const stored = buildSettings();

      expect(withLockedAlarmSettings(incoming, stored, true)).toBe(incoming);
    });

    it('keeps the stored alarm settings while alerts are off', () => {
      const stored = buildSettings({
        disableChatWhileAirRaidAlert: false,
        airRaidAlertSettings: { regionIds: ['14'], notificationMessage: false },
      });

      const result = withLockedAlarmSettings(incoming, stored, false);

      expect(result.airRaidAlertSettings).toEqual({ regionIds: ['14'], notificationMessage: false });
      expect(result.disableChatWhileAirRaidAlert).toBe(false);
      expect(result.enableDeleteUrls).toBe(true);
    });

    it('uses the defaults when the chat has no stored settings while alerts are off', () => {
      const result = withLockedAlarmSettings(incoming, undefined, false);

      expect(result.airRaidAlertSettings).toEqual({ regionIds: [], notificationMessage: false });
      expect(result.disableChatWhileAirRaidAlert).toBe(false);
      expect(result.enableDeleteUrls).toBe(true);
    });

    it('does not change the incoming object', () => {
      withLockedAlarmSettings(incoming, undefined, false);

      expect(incoming.airRaidAlertSettings.regionIds).toEqual(['31']);
    });
  });
});
