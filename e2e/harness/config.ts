import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

export type HarnessEnvironment = 'prod' | 'stage';

export interface HarnessConfig {
  environment: HarnessEnvironment;
  apiId: number;
  apiHash: string;
  bot: string;
  app: string;
  chatId?: string;
  ignoreHttpsErrors: boolean;
}

// npm scripts, Vitest and Playwright all run from the repository root
export const E2E_LOCAL_DIR = path.resolve(process.cwd(), 'e2e', '.local');

export const E2E_ENV_FILE = path.join(E2E_LOCAL_DIR, '.env');

export const E2E_SESSION_FILE = path.join(E2E_LOCAL_DIR, 'session', 'owner.txt');

export const E2E_ARTIFACTS_DIR = path.join(E2E_LOCAL_DIR, 'artifacts');

export class HarnessConfigError extends Error {
  override name = 'HarnessConfigError';
}

const required = (values: Record<string, string | undefined>, key: string): string => {
  const value = values[key]?.trim();

  if (!value) {
    throw new HarnessConfigError(`${key} is empty in e2e/.local/.env`);
  }

  return value;
};

/**
 * Builds the run config from the values of e2e/.local/.env.
 * Production needs E2E_PROD_CONFIRM=yes for this run and a checked certificate, so signed data never goes out without both.
 * @param environment - The environment to run against.
 * @param values - The parsed values of e2e/.local/.env.
 * @returns The run config.
 */
export const parseHarnessConfig = (environment: HarnessEnvironment, values: Record<string, string | undefined>): HarnessConfig => {
  const shouldIgnoreHttpsErrors = values.E2E_IGNORE_HTTPS_ERRORS?.trim() === 'true';

  if (environment === 'prod') {
    if (values.E2E_PROD_CONFIRM?.trim() !== 'yes') {
      throw new HarnessConfigError('Production run needs the opt-in for this run: E2E_PROD_CONFIRM=yes npm run e2e:prod');
    }

    if (shouldIgnoreHttpsErrors) {
      throw new HarnessConfigError('E2E_IGNORE_HTTPS_ERRORS works for stage only; clear it for a production run');
    }
  }

  const prefix = environment === 'stage' ? 'E2E_STAGE' : 'E2E_PROD';
  const apiId = Number(required(values, 'E2E_API_ID'));

  if (!Number.isInteger(apiId) || apiId <= 0) {
    throw new HarnessConfigError('E2E_API_ID must be a positive integer');
  }

  return {
    environment,
    apiId,
    apiHash: required(values, 'E2E_API_HASH'),
    bot: required(values, `${prefix}_BOT`).replace(/^@/, ''),
    app: required(values, `${prefix}_APP`),
    chatId: values[`${prefix}_CHAT_ID`]?.trim() || undefined,
    ignoreHttpsErrors: shouldIgnoreHttpsErrors,
  };
};

export const readLocalValues = (): Record<string, string | undefined> => {
  try {
    return parseEnv(readFileSync(E2E_ENV_FILE, 'utf8'));
  } catch {
    throw new HarnessConfigError('e2e/.local/.env is missing; copy e2e/env.example there and fill it in');
  }
};

/**
 * Loads the run config. The production opt-in comes from the process environment of this run only, never from the file.
 * @param environment - The environment to run against.
 * @returns The run config.
 */
export const loadHarnessConfig = (environment: HarnessEnvironment): HarnessConfig =>
  parseHarnessConfig(environment, { ...readLocalValues(), E2E_PROD_CONFIRM: process.env.E2E_PROD_CONFIRM });

/**
 * Reads only the API id and hash, for login and logout.
 * @returns The API credentials.
 */
export const loadApiCredentials = () => {
  const values = readLocalValues();
  const apiId = Number(required(values, 'E2E_API_ID'));

  if (!Number.isInteger(apiId) || apiId <= 0) {
    throw new HarnessConfigError('E2E_API_ID must be a positive integer');
  }

  return { apiId, apiHash: required(values, 'E2E_API_HASH') };
};

export const parseEnvironmentArgument = (value: string | undefined): HarnessEnvironment => {
  if (value === undefined || value === 'stage') {
    return 'stage';
  }

  if (value === 'prod') {
    return 'prod';
  }

  throw new HarnessConfigError(`Unknown environment "${value}"; use stage or prod`);
};
