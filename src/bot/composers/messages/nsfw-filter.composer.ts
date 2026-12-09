import { Composer } from 'grammy';

import axios from 'axios';
import FormData from 'form-data';

import { MAX_VIDEO_SIZE } from '@const/telegram.const';

import { getDeleteNsfwMessage } from '@message';

import { fromVerdict, nsfwVerdictCache } from '@services/nsfw-verdict-cache.service';

import { environmentConfig } from '@shared/config';
import { getBackendUrl } from '@shared/config/backend-url';

import type { GrammyContext } from '@app-types/context';
import type { VideoCheckSuccessResponseBody } from '@app-types/express';
import { ImageType } from '@app-types/image';
import type { NsfwPredictor, NsfwTensorResult } from '@app-types/nsfw';
import type { NsfwPhotoResult } from '@app-types/state';

import { handleError } from '@utils/error-handler.util';
import { getUserData } from '@utils/generic.util';
import { logger } from '@utils/logger.util';
import { videoUtility } from '@utils/video.util';

import { checkVideo } from '@video/video-check.service';

import { saveNsfwMessage } from './nsfw-logs-entry';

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
