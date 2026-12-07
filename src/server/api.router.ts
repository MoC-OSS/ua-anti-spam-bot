/**
 * Express router defining REST API endpoints for the bot's web dashboard.
 */
import type { Bot } from 'grammy';

import type { Request, Response } from 'express';
import { Router } from 'express';
import asyncHandler from 'express-async-handler';

import { alarmService } from '@services/alarm.service';
import { alarmChatService } from '@services/alarm-chat.service';
import { redisService } from '@services/redis.service';
import { stfalconAlarmApiService } from '@services/stfalcon-alarm-api.service';

import { environmentConfig } from '@shared/config';

import type { GrammyContext } from '@app-types/context';
import type { ChatData, ChatSettings, Session } from '@app-types/session';

import { headersMiddleware } from './middleware/headers.middleware';
import { validateMiddleware } from './middleware/web-view-auth.middleware';
import { isChatAdministrator, isNumericChatId } from './chat-access.util';
import { getDefaultChatSettings, withLockedAlarmSettings } from './chat-settings.util';
import { getChatAvatar, getLinkedChats, getUserIdFromAuthorizationHeader, updateChatsList } from './helpers.util';

export const apiRouter = (bot: Bot<GrammyContext>) => {
  const botRoute = Router();

  botRoute.use(headersMiddleware);
  botRoute.use(validateMiddleware);

  botRoute.get(
    '/chats',
    asyncHandler(async (request: Request, response: Response) => {
      const userId = getUserIdFromAuthorizationHeader(request.headers.authorization);
      const linkedChats = await getLinkedChats(userId);

      if (linkedChats.length === 0) {
        response.status(200).json({ chats: [] });

        return;
      }

      const chats = await updateChatsList(linkedChats, bot, userId);

      response.status(200).json({ chats });
    }),
  );

  botRoute.get(
    '/chats/:id',
    asyncHandler(async (request: Request, response: Response) => {
      response.setHeader('Cache-Control', 'no-store');
      const { id } = request.params;
      const userId = getUserIdFromAuthorizationHeader(request.headers.authorization);

      if (!(await isChatAdministrator(bot, id, userId))) {
        response.status(403).json({ message: 'Forbidden' });

        return;
      }

      const isAlarmEnabled = !environmentConfig.DISABLE_ALARM_API;

      const [alerts, regions, chatInfo, chatMembers, chatSession] = await Promise.all([
        alarmService.getAlerts(),
        isAlarmEnabled ? stfalconAlarmApiService.getRegions().catch(() => []) : Promise.resolve([]),
        bot.api.getChat(id as string),
        bot.api.getChatMemberCount(id as string),
        redisService.getChatSession(id as string),
      ]);

      const avatar = await getChatAvatar(bot, chatInfo.photo?.small_file_id ?? '');
      const title = 'title' in chatInfo ? chatInfo.title : '';
      const regionIds = chatSession?.chatSettings?.airRaidAlertSettings?.regionIds ?? [];
      const isAirAlarmNow = alarmChatService.isAnyAlarmNow(regionIds);

      const responseData: Required<ChatData> = {
        chat: {
          id: chatInfo.id.toString(),
          name: title || '$NO_TITLE',
          photo: avatar,
          users: chatMembers,
          airAlarm: isAirAlarmNow,
        },
        settings: { ...getDefaultChatSettings(), ...chatSession?.chatSettings },
        features: { airRaidAlert: isAlarmEnabled },
        regions,
        alerts,
      };

      response.status(200).json({ ...responseData });
    }),
  );

  botRoute.put(
    '/settings',
    asyncHandler(async (request: Request, response: Response) => {
      const { id, settings } = (request.body ?? {}) as { id: unknown; settings: unknown };
      const userId = getUserIdFromAuthorizationHeader(request.headers.authorization);

      if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) {
        response.status(400).json({ message: 'Bad Request' });

        return;
      }

      if (!isNumericChatId(id) || !(await isChatAdministrator(bot, id, userId))) {
        response.status(403).json({ message: 'Forbidden' });

        return;
      }

      const chatSession = await redisService.getChatSession(id);

      const settingsToSave = withLockedAlarmSettings(
        settings as ChatSettings,
        chatSession?.chatSettings,
        !environmentConfig.DISABLE_ALARM_API,
      );

      await redisService.updateChatSettings(id, settingsToSave);
      response.status(200).json({ message: `Data with ID ${id} has been updated successfully.` });
    }),
  );

  botRoute.delete(
    '/chats/:id',
    asyncHandler(async (request: Request, response: Response) => {
      const { id } = request.params;
      const userId = getUserIdFromAuthorizationHeader(request.headers.authorization);
      const userSession = await redisService.getUserSession(userId);
      const chats = userSession?.linkedChats || [];
      const newChatsList = chats.filter((chat) => chat.id.toString() !== id);
      const newData = { ...userSession, linkedChats: [...newChatsList] } as Session;

      await redisService.setUserSession(userId, newData);

      response.status(200).json({ message: 'Сhat successfully deleted.' });
    }),
  );

  return botRoute;
};
