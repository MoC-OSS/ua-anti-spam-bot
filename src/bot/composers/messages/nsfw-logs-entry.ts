/**
 * @module nsfw-logs-entry
 * @description Logs-chat entry for deleted NSFW media: topic per media type, one media post per repeated media, text-only deny list.
 */

import escapeHTML from 'escape-html';

import { logsChat } from '@bot/creator';

import { LOGS_CHAT_THREAD_IDS } from '@const/logs.const';

import { nsfwDenyListLogsMessage, nsfwLogsStartMessage, nsfwNotDeletedLogsMessage } from '@message';

import type { NsfwLogClaim } from '@services/nsfw-logs-dedup.service';
import { buildMessageLink, nsfwLogsDedup } from '@services/nsfw-logs-dedup.service';

import { environmentConfig } from '@shared/config';

import type { GrammyContext } from '@app-types/context';
import { ImageType } from '@app-types/image';
import type { NsfwTensorPositiveResult } from '@app-types/nsfw';
import type { NsfwPhotoResult, StateImage } from '@app-types/state';

import { compactError } from '@utils/compact-error.util';
import { logger } from '@utils/logger.util';
import { perceptualHash } from '@utils/phash.util';
import { telegramUtility } from '@utils/util-instances.util';

const MAX_CAPTION_LENGTH = 500;

interface TelegramFileReference {
  file_id: string;
  file_unique_id: string;
}

interface MediaFile {
  fileId: string;
  fileUniqueId: string;
}

interface MediaEntry {
  messageId: number;
  /** Text reply to the media; its failure does not undo the entry. */
  followUp?: () => Promise<unknown>;
}

const OTHER_TOPIC_TYPES = new Set<ImageType>([ImageType.STICKER, ImageType.VIDEO_STICKER, ImageType.ANIMATION, ImageType.VIDEO_NOTE]);

/**
 * Logs-chat topic for a media type.
 * @param type - Media type
 * @returns `PORN_OTHER` for stickers, GIFs and video notes, else `PORN`
 */
export const getNsfwThreadId = (type: ImageType): number =>
  OTHER_TOPIC_TYPES.has(type) ? LOGS_CHAT_THREAD_IDS.PORN_OTHER : LOGS_CHAT_THREAD_IDS.PORN;

/**
 * The media file of the message: the video, animation or video-note file, else the checked photo size or the sticker.
 * @param imageData - Parsed media state; `meta` is missing for video media without a thumbnail
 * @returns file_id and file_unique_id, or null without a file
 */
const getMediaFile = (imageData: StateImage): MediaFile | null => {
  let file = imageData.meta as TelegramFileReference | undefined;

  if ('video' in imageData && imageData.video) {
    file = imageData.video;
  } else if ('animation' in imageData && imageData.animation) {
    file = imageData.animation;
  } else if ('videoNote' in imageData && imageData.videoNote) {
    file = imageData.videoNote;
  }

  return file ? { fileId: file.file_id, fileUniqueId: file.file_unique_id } : null;
};

/**
 * Hash of the checked image (photo, sticker or video thumbnail). Hash errors count as no hash.
 * @param imageData - Parsed media state
 * @returns pHash hex or null
 */
const hashCheckedImage = async (imageData: StateImage): Promise<string | null> =>
  imageData.file ? perceptualHash(imageData.file).catch(() => null) : null;

/**
 * Sends the media. Stickers and video notes cannot carry a caption, so they return the text reply as a follow-up.
 * @param context - Grammy context
 * @param imageData - Parsed media state
 * @param fileId - Telegram file id of the media
 * @param text - Entry text (HTML)
 * @param threadId - Logs-chat topic
 * @returns The media message id and the optional follow-up
 */
const sendMediaEntry = async (
  context: GrammyContext,
  imageData: StateImage,
  fileId: string,
  text: string,
  threadId: number,
): Promise<MediaEntry> => {
  const options = { parse_mode: 'HTML' as const, message_thread_id: threadId };

  const replyWithText = (messageId: number) => () =>
    context.api.sendMessage(logsChat, text, { ...options, reply_to_message_id: messageId });

  switch (imageData.type) {
    case ImageType.PHOTO: {
      const message = await context.api.sendPhoto(logsChat, fileId, { ...options, caption: text });

      return { messageId: message.message_id };
    }

    case ImageType.VIDEO:
    case ImageType.ANIMATION: {
      const message = await context.api.sendVideo(logsChat, fileId, { ...options, caption: text });

      return { messageId: message.message_id };
    }

    case ImageType.STICKER:
    case ImageType.VIDEO_STICKER: {
      const message = await context.api.sendSticker(logsChat, fileId, { message_thread_id: threadId });

      return { messageId: message.message_id, followUp: replyWithText(message.message_id) };
    }

    case ImageType.VIDEO_NOTE: {
      const message = await context.api.sendVideoNote(logsChat, fileId, { message_thread_id: threadId });

      return { messageId: message.message_id, followUp: replyWithText(message.message_id) };
    }

    default: {
      const message = await context.api.sendMessage(logsChat, text, options);

      return { messageId: message.message_id };
    }
  }
};

/**
 * Writes the logs-chat entry for deleted NSFW media. Skipped when `DISABLE_LOGS_CHAT` is on.
 * @param context - The Grammy context of the NSFW message.
 * @param isDeleted - Whether the message was deleted
 */
export const saveNsfwMessage = async (context: GrammyContext, isDeleted: boolean) => {
  const imageData = context.state.photo;

  if (!context.state.nsfwResult || !imageData || environmentConfig.DISABLE_LOGS_CHAT) {
    return;
  }

  const { tensor, reason } = context.state.nsfwResult as NsfwPhotoResult;
  const { deletePrediction } = tensor as NsfwTensorPositiveResult;
  const { userMention, chatMention } = await telegramUtility.getLogsSaveMessageParts(context);
  const { type } = imageData;
  const meta = imageData.meta as StateImage['meta'] | undefined;
  const threadId = getNsfwThreadId(type);
  const caption = 'caption' in imageData && imageData.caption ? `\n${escapeHTML(imageData.caption.slice(0, MAX_CAPTION_LENGTH))}` : '';
  const setName = meta && 'set_name' in meta && meta.set_name ? ` from <code>${escapeHTML(meta.set_name)}</code> sticker-pack` : '';
  const notDeleted = isDeleted ? '' : `\n\n${nsfwNotDeletedLogsMessage}`;

  const text = [
    `${nsfwLogsStartMessage} ${type} by ${reason}${setName} (${(deletePrediction.probability * 100).toFixed(2)}%) `,
    `from <code>${deletePrediction.className}</code> by user ${userMention}:\n\n${chatMention || userMention}${caption}${notDeleted}`,
  ].join('');

  const sendText = (extra: string) =>
    context.api.sendMessage(logsChat, `${text}\n\n${extra}`, {
      parse_mode: 'HTML',
      message_thread_id: threadId,
      link_preview_options: { is_disabled: true },
    });

  if (context.chat && environmentConfig.NSFW_LOGS_TEXT_ONLY_CHAT_IDS.includes(context.chat.id)) {
    await sendText(nsfwDenyListLogsMessage);

    return;
  }

  const mediaFile = getMediaFile(imageData);

  if (!mediaFile) {
    await sendText('no media file');

    return;
  }

  const hash = await hashCheckedImage(imageData);
  const hashLine = hash ? `media hash <code>${hash}</code>` : '';
  const claim: NsfwLogClaim = await nsfwLogsDedup.claim(mediaFile.fileUniqueId, hash);

  if (claim.isRepeat) {
    const firstLine = claim.firstLink ? `first: ${claim.firstLink}` : '';

    await sendText([hashLine, firstLine].filter(Boolean).join('\n') || 'repeat');

    return;
  }

  let entry: MediaEntry;

  try {
    entry = await sendMediaEntry(context, imageData, mediaFile.fileId, hashLine ? `${text}\n\n${hashLine}` : text, threadId);
  } catch (error) {
    await nsfwLogsDedup.release(claim);

    throw error;
  }

  await nsfwLogsDedup.confirm(claim, buildMessageLink(logsChat, threadId, entry.messageId));

  await entry.followUp?.().catch((error: unknown) => {
    logger.warn({ reason: 'NSFW_LOGS_CHAT', ...compactError(error) }, 'NSFW logs-chat text reply failed');
  });
};
