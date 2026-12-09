/**
 * @module compact-error.util
 * @description Small, secret-free error summaries for logs.
 */

const BOT_TOKEN_PATTERN = /bot\d+:[\w-]+/g;
const MAX_MESSAGE_LENGTH = 500;

export interface CompactError {
  name?: string;
  message?: string;
  code?: number | string;
  status?: number;
  method?: string;
  url?: string;
}

interface ErrorLikeConfig {
  method?: unknown;
  url?: unknown;
}

interface ErrorLikeResponse {
  status?: unknown;
}

interface ErrorLike {
  name?: unknown;
  message?: unknown;
  code?: unknown;
  status?: unknown;
  error_code?: unknown;
  method?: unknown;
  config?: ErrorLikeConfig;
  response?: ErrorLikeResponse;
}

/**
 * Replaces every `bot<id>:<token>` part with `bot<masked>`.
 * @param text - Text that may hold a bot token
 * @returns The masked text
 */
export const maskSecrets = (text: string): string => text.replaceAll(BOT_TOKEN_PATTERN, 'bot<masked>');

/**
 * Removes the query and the hash from a URL and masks secrets in it.
 * @param url - URL to clean
 * @returns The cleaned URL
 */
export const cleanUrl = (url: string): string => maskSecrets(url.split(/[?#]/)[0]);

const asString = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);

const asCode = (value: unknown): number | string | undefined =>
  typeof value === 'string' || typeof value === 'number' ? value : undefined;

const asNumber = (value: unknown): number | undefined => (typeof value === 'number' ? value : undefined);

/**
 * Picks name, message, code, HTTP status, method and URL from an error.
 * Never copies request config, bodies or headers.
 * @param error - Any thrown value
 * @returns A compact error summary
 */
export const compactError = (error: unknown): CompactError => {
  if (!error || typeof error !== 'object') {
    return { message: maskSecrets(String(error)).slice(0, MAX_MESSAGE_LENGTH) };
  }

  const value = error as ErrorLike;
  const message = asString(value.message);
  const configMethod = asString(value.config?.method);
  const url = asString(value.config?.url);

  const result: CompactError = {
    name: asString(value.name),
    message: message ? maskSecrets(message).slice(0, MAX_MESSAGE_LENGTH) : undefined,
    code: asCode(value.code),
    status: asNumber(value.response?.status) ?? asNumber(value.status) ?? asNumber(value.error_code),
    method: configMethod ? configMethod.toUpperCase() : asString(value.method),
    url: url ? cleanUrl(url) : undefined,
  };

  return Object.fromEntries(Object.entries(result).filter(([, entry]) => entry !== undefined)) as CompactError;
};
