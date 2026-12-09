import type { PhotoSize } from '@grammyjs/types/message';
import type { NextFunction } from 'grammy';

import sharp from 'sharp';

import type { GrammyContext } from '@app-types/context';
import { ImageType } from '@app-types/image';
import type { StateImage } from '@app-types/state';

import { downloadTelegramFile } from '@utils/telegram-file.util';

const MAX_PHOTO_SIDE = 1280;

/**
 * Picks the largest photo size with both sides within 1280 px, else the smallest size.
 * @param sizes - Photo sizes from Telegram
 * @returns The size to check, or undefined when there is none
 */
export const selectPhotoSize = (sizes?: PhotoSize[]): PhotoSize | undefined => {
  if (!sizes || sizes.length === 0) {
    return undefined;
  }

  const byArea = sizes.toSorted((first, second) => first.width * first.height - second.width * second.height);
  const fitting = byArea.filter((size) => size.width <= MAX_PHOTO_SIDE && size.height <= MAX_PHOTO_SIDE);

  return fitting.at(-1) ?? byArea[0];
};

/**
 * Add images into state. Downloads the image to check and appends it into the state.
 * @param context - The Grammy context object
 * @param next - The next middleware function in the chain
 * @returns A promise that resolves when the middleware chain completes
 */
// eslint-disable-next-line sonarjs/cognitive-complexity
export async function parsePhoto(context: GrammyContext, next: NextFunction) {
  if (!context.state.photo && context.state.photo !== null) {
    const photo = context.msg?.photo;
    const sticker = context.msg?.sticker;
    const video = context.msg?.video;
    const animation = context.msg?.animation;
    const videoNote = context.msg?.video_note;

    const photoMeta = selectPhotoSize(photo);
    // Leaving only a regular sticker, not video and not animated
    const stickerMeta = sticker && !sticker.is_video && !sticker.is_animated ? sticker : null;
    // Video and animated stickers
    const videoStickerMeta = sticker && sticker.is_video && !sticker.is_animated ? sticker : null;
    // Check only video thumb
    const videoMeta = (video || videoStickerMeta)?.thumbnail;
    // GIFs
    const animationMeta = animation && animation.thumbnail;
    // Round video messages
    const videoNoteMeta = videoNote && videoNote.thumbnail;

    const imageMeta = photoMeta || stickerMeta || videoStickerMeta?.thumbnail || videoMeta || animationMeta || videoNoteMeta;
    let imageType: ImageType = ImageType.UNKNOWN;

    if (photoMeta) {
      imageType = ImageType.PHOTO;
    } else if (stickerMeta) {
      imageType = ImageType.STICKER;
    } else if (videoStickerMeta) {
      imageType = ImageType.VIDEO_STICKER;
    } else if (video || videoMeta) {
      imageType = ImageType.VIDEO;
    } else if (animation || animationMeta) {
      imageType = ImageType.ANIMATION;
    } else if (videoNote || videoNoteMeta) {
      imageType = ImageType.VIDEO_NOTE;
    }

    const photoFile = imageMeta ? await downloadTelegramFile(context.api, videoStickerMeta?.thumbnail?.file_id || imageMeta.file_id) : null;

    context.state.photo = {
      meta: videoStickerMeta ?? imageMeta,
      type: imageType,
      file: photoFile ? await sharp(photoFile).jpeg().toBuffer() : null,
      thumb: videoStickerMeta?.thumbnail,
      caption: context.msg?.caption,
      videoNote,
      video,
      animation,
    } as StateImage;
  }

  return next();
}
