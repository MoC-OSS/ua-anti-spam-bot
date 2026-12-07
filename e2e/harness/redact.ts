const MARKER = '[REDACTED]';

/** Signed web-app data and its fields, in URLs, fragments and JSON. */
const SIGNED_DATA_PATTERNS: RegExp[] = [
  /(tgWebAppData=)[^&\s"']+/gi,
  /\b(query_id=)[^&\s"']+/gi,
  /\b(user=)[^&\s"']+/gi,
  /\b(hash=)[\da-f]{64}/gi,
  /\b(signature=)[^&\s"']+/gi,
];

const MIN_SECRET_LENGTH = 4;

const escapeRegExp = (value: string) => value.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`);

/**
 * Builds a function that removes signed web-app data and the given literal secrets
 * (API hash, session string, phone, bot usernames) from text before it is printed.
 * @param secrets - Literal values to hide, matched in any letter case.
 * @param minLength - Shorter values are ignored, so common short words stay readable.
 * @returns A function that returns the text with every match replaced by the marker.
 */
export const createRedactor = (secrets: readonly (string | undefined)[], minLength = MIN_SECRET_LENGTH) => {
  const literals = secrets
    .filter((secret): secret is string => !!secret && secret.length >= minLength)
    .toSorted((first, second) => second.length - first.length)
    .map((secret) => new RegExp(escapeRegExp(secret), 'gi'));

  return (text: string): string => {
    let result = text;

    for (const pattern of SIGNED_DATA_PATTERNS) {
      result = result.replaceAll(pattern, `$1${MARKER}`);
    }

    for (const literal of literals) {
      result = result.replaceAll(literal, MARKER);
    }

    return result;
  };
};

export const REDACTION_MARKER = MARKER;

/**
 * Collects the literal values a run must hide.
 * @param values - The values of e2e/.local/.env.
 * @param extras - The session string and the owner's identifiers.
 * @returns The values to pass to createRedactor; chat ids and app short names stay visible.
 */
export const collectSecrets = (values: Record<string, string | undefined>, extras: readonly string[]) =>
  [
    ...Object.entries(values)
      .filter(
        ([key]) => !key.endsWith('_CHAT_ID') && !key.endsWith('_APP') && key !== 'E2E_PROD_CONFIRM' && key !== 'E2E_IGNORE_HTTPS_ERRORS',
      )
      .map(([key, value]) => (key.endsWith('_BOT') ? value?.trim().replace(/^@/, '') : value)),
    ...extras,
  ].filter((value): value is string => !!value);
