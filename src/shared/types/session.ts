/**
 * @module session
 * @description Type definitions for user and chat session data stored in Redis.
 * Includes per-user session (swindler stats, settings) and per-chat session (features, alarms).
 */

import type { MessageEntity } from '@grammyjs/types/message';

import type { Chat } from 'typegram/manage';

import type { GrammyContext } from './context';
import type { StfalconRegion, StfalconRegionAlert } from './stfalcon-alarm';

export interface ChatSessionFlavor<TSession> {
  /**
   * Session data on the context object.
   *
   * **WARNING:** You have to make sure that your session data is not
   * undefined by _providing an initial value to the session middleware_, or by
   * making sure that `ctx.session` is assigned if it is empty! The type
   * system does not include `| undefined` because this is really annoying to
   * work with.
   *
   *  Accessing `ctx.session` by reading or writing will throw if
   * `getSessionKey(ctx) === undefined` for the respective context object
   * `ctx`.
   */
  get chatSession(): TSession;
  set chatSession(session: TSession | null | undefined);
}

export interface UpdatesSessionData {
  step: string;
  updatesText: string;
  textEntities: MessageEntity[];
  updatesTargetCount: number;
  updatesDraftId: string;
}

export type RoleMode = 'user';

export interface SessionData extends Partial<UpdatesSessionData> {
  isCurrentUserAdmin: boolean;
  roleMode?: RoleMode;
}

export interface AirRaidAlertSettings {
  /**
   * Stfalcon region identifiers the chat is subscribed to.
   * Currently supports a single region; the array shape enables future multi-region support.
   */
  regionIds: string[];
  notificationMessage: boolean;
}

export interface DefaultChatSettings {
  disableChatWhileAirRaidAlert: boolean;
  disableStrategicInfo?: boolean;
  disableDeleteMessage?: boolean;
  disableSwindlerMessage?: boolean;
  disableDeleteServiceMessage?: boolean;
  disableNsfwFilter?: boolean;
  disableDeleteAntisemitism?: boolean;
}

export interface OptionalChatSettings {
  enableDeleteCards?: boolean;
  enableDeleteUrls?: boolean;
  enableDeleteLocations?: boolean;
  enableDeleteMentions?: boolean;
  enableDeleteForwards?: boolean;
  enableDeleteCounteroffensive?: boolean;
  enableDeleteRussian?: boolean;
  enableWarnRussian?: boolean;
  enableDeleteObscene?: boolean;
  enableWarnObscene?: boolean;
  enableAdminCheck?: boolean;
  enableDeleteChannelMessages?: boolean;
  enableDeleteDenylist?: boolean;
}

export type BooleanChatSettings = DefaultChatSettings & OptionalChatSettings;

export interface ChatSettings extends BooleanChatSettings {
  airRaidAlertSettings: AirRaidAlertSettings;
  denylist?: string[];
}

export interface ChatSessionData {
  chatType?: Chat['type'];
  chatTitle?: string;
  /** The UI language used in this chat. Defaults to 'uk' (Ukrainian). */
  language?: string;
  chatMembersCount: number;
  botRemoved: boolean;
  isBotAdmin?: boolean;
  botAdminDate?: Date | null;
  isLimitedDeletion?: boolean;
  lastLimitedDeletionDate?: Date;
  lastWarningDate?: Date;
  chatSettings: ChatSettings;
  chatPermissions?: Chat.MultiUserGetChat['permissions'];
  isCheckAdminNotified?: boolean;
}

export interface LinkedChat {
  id: string;
  name: string;
}

export interface Session {
  id: string;
  payload: SessionData;
  linkedChats?: LinkedChat[];
}

export interface ChatSession {
  id: string;
  payload: ChatSessionData;
}

export interface SessionObject {
  sessions: Session[];
}

export interface RedisSessionOptions {
  property: 'chatSession' | 'session';
  state: Record<string, unknown>;
  format: Record<string, unknown>;
  getSessionKey: (context: GrammyContext) => string;
}

export type FeaturesSessionsDataKeys = keyof (BooleanChatSettings & Pick<AirRaidAlertSettings, 'notificationMessage'>);

export type FeaturesSessionsData = Record<FeaturesSessionsDataKeys, number>;

export interface ChatDetails {
  id: string;
  name: string;
  photo: string;
  users: number;
  isAdministrator?: boolean;
  airAlarm: boolean;
}

/** Server-side feature switches the web app reads to decide what to show. */
export interface ChatFeatures {
  /** True only when `DISABLE_ALARM_API` is false. */
  airRaidAlert: boolean;
}

export interface ChatData {
  chat: ChatDetails;
  settings: ChatSettings;
  features: ChatFeatures;
  /** Hierarchical list of all Ukrainian regions (states, districts, communities). */
  regions: StfalconRegion[];
  /** Current alert status per region (only regions with recent activity). */
  alerts: StfalconRegionAlert[];
}
