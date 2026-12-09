/**
 * @module telegram-file.util
 * @description Downloads Telegram files with a timeout and one retry.
 */

import type { Api } from 'grammy';

import axios from 'axios';

import { environmentConfig } from '@shared/config';

import { compactError } from './compact-error.util';
import { logger } from './logger.util';

export const TELEGRAM_DOWNLOAD_TIMEOUT_MS = 15_000;
const DOWNLOAD_ATTEMPTS = 2;

const fetchFile = async (api: Pick<Api, 'getFile'>, fileId: string): Promise<Buffer | null> => {
  const file = await api.getFile(fileId);

  if (!file.file_path) {
    return null;
  }

  const response = await axios.get<Buffer>(`https://api.telegram.org/file/bot${environmentConfig.BOT_TOKEN}/${file.file_path}`, {
    responseType: 'arraybuffer',
    timeout: TELEGRAM_DOWNLOAD_TIMEOUT_MS,
  });

  return response.data;
};

/**
 * Downloads a Telegram file. Retries once; on a final failure logs one compact line and returns null.
 * @param api - grammY API used to resolve the file path
 * @param fileId - Telegram file id
 * @param attemptsLeft - Attempts left, including this one
 * @returns The file bytes, or null when the file is unavailable
 */
export async function downloadTelegramFile(
  api: Pick<Api, 'getFile'>,
  fileId: string,
  attemptsLeft = DOWNLOAD_ATTEMPTS,
): Promise<Buffer | null> {
  try {
    return await fetchFile(api, fileId);
  } catch (error) {
    if (attemptsLeft > 1) {
      return downloadTelegramFile(api, fileId, attemptsLeft - 1);
    }

    logger.warn({ reason: 'TELEGRAM_DOWNLOAD', ...compactError(error) }, 'Telegram file download failed, media check skipped');

    return null;
  }
}
