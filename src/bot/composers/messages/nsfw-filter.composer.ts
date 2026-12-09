import { Composer } from 'grammy';

import axios from 'axios';
import FormData from 'form-data';

import { logsChat } from '@bot/creator';

import { LOGS_CHAT_THREAD_IDS } from '@const/logs.const';
import { MAX_VIDEO_SIZE } from '@const/telegram.const';

import { getDeleteNsfwMessage, nsfwLogsStartMessage, nsfwNotDeletedLogsMessage } from '@message';

import { fromVerdict, nsfwVerdictCache } from '@services/nsfw-verdict-cache.service';

import { environmentConfig } from '@shared/config';
import { getBackendUrl } from '@shared/config/backend-url';

import type { GrammyContext } from '@app-types/context';
import type { VideoCheckSuccessResponseBody } from '@app-types/express';
import { ImageType } from '@app-types/image';
import type { NsfwPredictor, NsfwTensorPositiveResult, NsfwTensorResult } from '@app-types/nsfw';
import type { NsfwPhotoResult, StateImageAnimation, StateImageVideo } from '@app-types/state';

import { handleError } from '@utils/error-handler.util';
import { getUserData } from '@utils/generic.util';
import { logger } from '@utils/logger.util';
import { telegramUtility } from '@utils/util-instances.util';
import { videoUtility } from '@utils/video.util';

import { checkVideo } from '@video/video-check.service';

const host = getBackendUrl(environmentConfig);

/** Longer than the backend decode cap (45 s) plus inference, so the bot does not give up first. */
const VIDEO_CHECK_TIMEOUT_MS = 90_000;

interface NsfwCheckLog {
  mediaType: string;
  reason: NsfwPhotoResult['reason'];
  frames: number;
  ms: number;
  isSpam: boolean;
  cached: boolean;
}

/**
 * Save message into logs to review it and track logic
 * @param context - The Grammy context of the incoming message.
 * @param isDeleted - Whether the message was deleted
 * @returns Promise that resolves when the log message has been sent, or void if no NSFW result or image data.
 */
const saveNsfwMessage = async (context: GrammyContext, isDeleted: boolean) => {
  if (!context.state.nsfwResult) {
    return;
  }

  const { userMention, chatMention } = await telegramUtility.getLogsSaveMessageParts(context);
  const imageData = context.state.photo;

  const { deletePrediction } = (context.state.nsfwResult as NsfwPhotoResult).tensor as NsfwTensorPositiveResult;

  if (!imageData) {
    return;
  }

  const { type, meta } = imageData;
  const notDeletedLine = isDeleted ? '' : `\n\n${nsfwNotDeletedLogsMessage}`;

  switch (type) {
    /**
     * Save photo message
     */
    case ImageType.PHOTO: {
      const { caption } = imageData;

      await context.api.sendPhoto(logsChat, meta.file_id, {
        caption: `${nsfwLogsStartMessage} ${type} (${(deletePrediction.probability * 100).toFixed(2)}%) from <code>${
          deletePrediction.className
        }</code> by user ${userMention}:\n\n${chatMention || userMention}\n${caption || ''}${notDeletedLine}`,
        parse_mode: 'HTML',
        message_thread_id: LOGS_CHAT_THREAD_IDS.PORN,
      });

      break;
    }

    /**
     * Save sticker message
     */
    case ImageType.VIDEO_STICKER:
    case ImageType.STICKER: {
      const setNameAddition = meta.set_name ? `from <code>${meta.set_name}</code> sticker-pack` : '';

      const stickerMessage = await context.api.sendSticker(logsChat, meta.file_id, {
        // @ts-ignore
        message_thread_id: LOGS_CHAT_THREAD_IDS.PORN,
      });

      await context.api.sendMessage(
        logsChat,
        `${nsfwLogsStartMessage} ${type} ${context.state.nsfwResult.reason} ${setNameAddition} (${(
          deletePrediction.probability * 100
        ).toFixed(
          2,
        )}%) from <code>${deletePrediction.className}</code> by user ${userMention}:\n\n${chatMention || userMention}${notDeletedLine}`,
        {
          parse_mode: 'HTML',
          message_thread_id: LOGS_CHAT_THREAD_IDS.PORN,
          reply_to_message_id: stickerMessage.message_id,
        },
      );

      break;
    }

    /**
     * Save photo and video message
     */
    case ImageType.ANIMATION:
    case ImageType.VIDEO: {
      const { caption } = imageData;

      const video = (imageData as StateImageVideo).video || (imageData as StateImageAnimation).animation;

      await context.api.sendVideo(logsChat, video.file_id, {
        caption: `${nsfwLogsStartMessage} ${type} by ${context.state.nsfwResult.reason} (${(deletePrediction.probability * 100).toFixed(
          2,
        )}%) from <code>${deletePrediction.className}</code> by user ${userMention}:\n\n${chatMention || userMention}\n${caption || ''}${notDeletedLine}`,
        parse_mode: 'HTML',
        message_thread_id: LOGS_CHAT_THREAD_IDS.PORN,
      });

      break;
    }

    /**
     * Round video notes
     */
    case ImageType.VIDEO_NOTE: {
      const { videoNote } = imageData;

      const videoNoteMessage = await context.api.sendVideoNote(logsChat, videoNote.file_id, {
        message_thread_id: LOGS_CHAT_THREAD_IDS.PORN,
      });

      await context.api.sendMessage(
        logsChat,
        `${nsfwLogsStartMessage} ${type} ${context.state.nsfwResult.reason} (${(deletePrediction.probability * 100).toFixed(
          2,
        )}%) from <code>${deletePrediction.className}</code> by user ${userMention}:\n\n${chatMention || userMention}${notDeletedLine}`,
        {
          parse_mode: 'HTML',
          reply_to_message_id: videoNoteMessage.message_id,
          message_thread_id: LOGS_CHAT_THREAD_IDS.PORN,
        },
      );

      break;
    }

    /**
     * Unknown type handling
     * Never impossible
     */
    default: {
      await context.api.sendMessage(logsChat, `Unknown unhandled image type ${type} with meta ${JSON.stringify(meta)}`, {
        message_thread_id: LOGS_CHAT_THREAD_IDS.PORN,
      });

      break;
    }
  }
};

/**
 * Deletes the message and writes the logs-chat entry; a failed delete does not stop the entry.
 * @param context - The Grammy context of the NSFW message.
 */
const deleteAndLog = async (context: GrammyContext) => {
  const isDeleted = await context.deleteMessage().then(
    () => true,
    (error: unknown) => {
      handleError(error, 'NSFW_DELETE');

      return false;
    },
  );

  await saveNsfwMessage(context, isDeleted).catch((error: unknown) => handleError(error, 'NSFW_LOGS_CHAT'));

  if (isDeleted && context.chatSession.chatSettings.disableDeleteMessage !== true) {
    const { writeUsername, userId } = getUserData(context);

    await context.replyWithSelfDestructedHTML(getDeleteNsfwMessage(context, { writeUsername, userId }));
  }
};

/**
 * Stores the verdict, writes the check log line and acts on NSFW media.
 * @param context - The Grammy context.
 * @param tensor - Prediction result.
 * @param log - Check details for the log line.
 */
const applyVerdict = async (context: GrammyContext, tensor: NsfwTensorResult, log: Omit<NsfwCheckLog, 'isSpam'>) => {
  context.state.nsfwResult = { tensor, reason: log.reason };

  logger.info({ ...log, isSpam: tensor.isSpam }, 'NSFW check');

  if (tensor.isSpam) {
    await deleteAndLog(context);
  }
};

/**
 * Sends the video to the backend for frame selection and inference.
 * @param videoFile - Video bytes
 * @param videoName - File name
 * @returns The backend verdict with frame count and time
 */
const checkOnServer = async (videoFile: Buffer, videoName: string) => {
  const formData = new FormData();

  formData.append('video', videoFile, { filename: videoName });

  const { data } = await axios.post<VideoCheckSuccessResponseBody>(`${host}/video-check`, formData, {
    headers: formData.getHeaders(),
    timeout: VIDEO_CHECK_TIMEOUT_MS,
  });

  return data;
};

/** Properties for the NSFW image/video filter composer. */
export interface NsfwFilterComposerProperties {
  nsfwTensorService: NsfwPredictor;
}

/**
 * Returns composers that detect and delete messages with NSFW images (thumbnail pass) and videos (frame pass).
 * @param root0 - Composer properties.
 * @param root0.nsfwTensorService - Local predictor, used when `USE_SERVER` is off or the backend fails.
 * @returns The thumbnail and video filter composers.
 */
export const getNsfwFilterComposer = ({ nsfwTensorService }: NsfwFilterComposerProperties) => {
  const nsfwFilterComposer = new Composer<GrammyContext>();
  const nsfwVideoFilterComposer = new Composer<GrammyContext>();

  nsfwFilterComposer.use(async (context, next) => {
    const parsedPhoto = context.state.photo;

    if (!parsedPhoto?.file) {
      return next();
    }

    const start = performance.now();
    const imageBuffers: Buffer[] = [parsedPhoto.file];
    let predictionResult: NsfwTensorResult;

    try {
      const formData = new FormData();

      imageBuffers.forEach((photo, index) => {
        formData.append('image', photo, { filename: `image-${index}.jpeg` });
      });

      const getServerResponse = () =>
        axios
          .post(`${host}/image`, formData, {
            headers: formData.getHeaders(),
          })
          // eslint-disable-next-line @typescript-eslint/naming-convention
          .then((response: { data: { result: NsfwTensorResult } }) => response.data.result);

      predictionResult = await (environmentConfig.USE_SERVER ? getServerResponse() : nsfwTensorService.predictVideo(imageBuffers));
    } catch (error) {
      handleError(error, 'API_DOWN');
      predictionResult = await nsfwTensorService.predictVideo(imageBuffers);
    }

    await applyVerdict(context, predictionResult, {
      mediaType: parsedPhoto.type,
      reason: 'preview',
      frames: imageBuffers.length,
      ms: Math.round(performance.now() - start),
      cached: false,
    });

    return next();
  });

  const checkLocally = (videoFile: Buffer, videoName: string) =>
    checkVideo(nsfwTensorService, videoFile, videoName).catch((error: unknown) => {
      handleError(error, 'NSFW_VIDEO_CHECK');

      return null;
    });

  const runVideoCheck = async (videoFile: Buffer, videoName: string) => {
    if (!environmentConfig.USE_SERVER) {
      return checkLocally(videoFile, videoName);
    }

    try {
      return await checkOnServer(videoFile, videoName);
    } catch (error) {
      handleError(error, 'API_DOWN');

      return checkLocally(videoFile, videoName);
    }
  };

  nsfwVideoFilterComposer.use(async (context, next) => {
    const { nsfwResult } = context.state;
    const isNsfwThumbnail = !!nsfwResult && 'tensor' in nsfwResult && nsfwResult.tensor.isSpam;

    if (isNsfwThumbnail || !videoUtility.isContextWithVideo(context)) {
      return next();
    }

    const { video, fileName } = videoUtility.getVideoMeta(context);

    if ((video.file_size || 0) >= MAX_VIDEO_SIZE) {
      return next();
    }

    const start = performance.now();
    const mediaType = context.state.photo?.type ?? ImageType.UNKNOWN;
    const cachedVerdict = await nsfwVerdictCache.get(video.file_unique_id);

    if (cachedVerdict) {
      await applyVerdict(context, fromVerdict(cachedVerdict), {
        mediaType,
        reason: 'frame',
        frames: 0,
        ms: Math.round(performance.now() - start),
        cached: true,
      });

      return next();
    }

    const { videoFile, videoName } = await videoUtility.downloadVideo(video, fileName);

    if (!videoFile) {
      return next();
    }

    const check = await runVideoCheck(videoFile, videoName);

    if (!check) {
      return next();
    }

    const { result, frames, complete } = check;

    // A clean verdict is cached only after a full check
    if (result.isSpam || complete === true) {
      await nsfwVerdictCache.set(video.file_unique_id, result);
    }

    await applyVerdict(context, result, { mediaType, reason: 'frame', frames, ms: Math.round(performance.now() - start), cached: false });

    return next();
  });

  return { nsfwFilterComposer, nsfwVideoFilterComposer };
};
