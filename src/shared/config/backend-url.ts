/**
 * @module backend-url
 * @description Address of the ML server that the bot calls when `USE_SERVER` is on.
 */

import type { EnvironmentConfig } from './env.schema';

/**
 * Builds the base URL of the ML server.
 * @param config - The environment configuration
 * @returns `<BACKEND_PROTOCOL>://<HOST>:<PORT>`
 */
export const getBackendUrl = (config: Pick<EnvironmentConfig, 'BACKEND_PROTOCOL' | 'HOST' | 'PORT'>): string =>
  `${config.BACKEND_PROTOCOL}://${config.HOST}:${config.PORT}`;
