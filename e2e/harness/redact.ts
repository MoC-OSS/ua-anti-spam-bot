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
 * @param secrets - Literal values to hide; values shorter than 4 characters are ignored.
 * @returns A function that returns the text with every match replaced by the marker.
 */
export const createRedactor = (secrets: readonly (string | undefined)[]) => {
  const literals = secrets
    .filter((secret): secret is string => !!secret && secret.length >= MIN_SECRET_LENGTH)
    .toSorted((first, second) => second.length - first.length)
    .map((secret) => new RegExp(escapeRegExp(secret), 'g'));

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
