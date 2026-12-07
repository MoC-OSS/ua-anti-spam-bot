/**
 * @module verify-telegram-web-app-data
 * @description Validates Telegram Web App init data: the HMAC-SHA256 signature and the age of `auth_date`.
 */

import { timingSafeEqual } from 'node:crypto';

import CryptoJS from 'crypto-js';

import { environmentConfig } from '@shared/config';

/** A signed init data older than this is refused, so a leaked value expires. */
export const INIT_DATA_MAX_AGE_SECONDS = 24 * 60 * 60;

/** Allowance for clock drift between Telegram and this server. */
export const INIT_DATA_MAX_FUTURE_SECONDS = 5 * 60;

const HASH_PATTERN = /^[\da-f]{64}$/;
const AUTH_DATE_PATTERN = /^\d{1,12}$/;

const isFresh = (authDate: string | null, nowMs: number) => {
  if (!authDate || !AUTH_DATE_PATTERN.test(authDate)) {
    return false;
  }

  const ageSeconds = Math.floor(nowMs / 1000) - Number(authDate);

  return ageSeconds <= INIT_DATA_MAX_AGE_SECONDS && ageSeconds >= -INIT_DATA_MAX_FUTURE_SECONDS;
};

// Both values are checked as 64 lowercase hex characters, so the byte compare covers every character
const isSameHash = (expected: string, actual: string) =>
  HASH_PATTERN.test(actual) && timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(actual, 'utf8'));

const hasUserId = (user: string | null) => {
  try {
    const { id } = JSON.parse(user ?? '') as { id?: unknown };

    return Number.isSafeInteger(id) && (id as number) > 0;
  } catch {
    return false;
  }
};

/**
 * Verifies Telegram Web App init data: the signature made with the bot token, a user with an id,
 * and an `auth_date` that is at most 24 hours old and at most 5 minutes in the future.
 * @param telegramInitData - The raw init data string from the Telegram Web App.
 * @param nowMs - The current time in milliseconds.
 * @returns `true` if the signature is valid, the data is fresh and it names a user.
 */
export const verifyTelegramWebAppData = (telegramInitData: string | undefined, nowMs = Date.now()): boolean => {
  const initData = new URLSearchParams(telegramInitData ?? '');
  const hash = initData.get('hash');

  if (!hash || !isFresh(initData.get('auth_date'), nowMs) || !hasUserId(initData.get('user'))) {
    return false;
  }

  const dataToCheck: string[] = [];

  initData.sort();
  initData.forEach((value, key) => key !== 'hash' && dataToCheck.push(`${key}=${value}`));

  const secret = CryptoJS.HmacSHA256(environmentConfig.BOT_TOKEN, 'WebAppData');
  const computedHash = CryptoJS.HmacSHA256(dataToCheck.join('\n'), secret).toString(CryptoJS.enc.Hex);

  return isSameHash(computedHash, hash);
};
