import { createHmac } from 'node:crypto';

import { verifyTelegramWebAppData } from '@server/verify-telegram-web-app-data';

const mocks = vi.hoisted(() => ({ config: { BOT_TOKEN: ['fake', 'token'].join('-') } }));

vi.mock('@shared/config', () => ({ environmentConfig: mocks.config }));

const NOW_MS = Date.UTC(2026, 11, 7, 12, 0, 0);
const NOW_SECONDS = NOW_MS / 1000;
const HOUR = 3600;
const TELEGRAM_KEY_NAME = ['Web', 'App', 'Data'].join('');

const sign = (fields: Record<string, string>, token = mocks.config.BOT_TOKEN) => {
  const dataCheckString = Object.entries(fields)
    .toSorted(([first], [second]) => first.localeCompare(second))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');

  // Telegram's fixed key name for web-app data, not a secret
  const secret = createHmac('sha256', TELEGRAM_KEY_NAME).update(token).digest();
  const hash = createHmac('sha256', secret).update(dataCheckString).digest('hex');

  return new URLSearchParams({ ...fields, hash }).toString();
};

const fieldsAt = (authDate?: number, extra: Record<string, string> = {}) => ({
  query_id: 'query',
  user: JSON.stringify({ id: 42 }),
  ...(authDate === undefined ? {} : { auth_date: String(authDate) }),
  ...extra,
});

describe(verifyTelegramWebAppData.name, () => {
  it('accepts fresh data signed for this bot', () => {
    expect(verifyTelegramWebAppData(sign(fieldsAt(NOW_SECONDS - 60)), NOW_MS)).toBe(true);
  });

  it('accepts data just inside the 24-hour window', () => {
    expect(verifyTelegramWebAppData(sign(fieldsAt(NOW_SECONDS - 24 * HOUR + 1)), NOW_MS)).toBe(true);
  });

  it('refuses data older than 24 hours', () => {
    expect(verifyTelegramWebAppData(sign(fieldsAt(NOW_SECONDS - 24 * HOUR - 1)), NOW_MS)).toBe(false);
  });

  it('refuses data more than 5 minutes in the future', () => {
    expect(verifyTelegramWebAppData(sign(fieldsAt(NOW_SECONDS + 5 * 60 + 1)), NOW_MS)).toBe(false);
  });

  it('refuses data without auth_date', () => {
    expect(verifyTelegramWebAppData(sign(fieldsAt()), NOW_MS)).toBe(false);
  });

  it('refuses data signed with another bot token', () => {
    expect(verifyTelegramWebAppData(sign(fieldsAt(NOW_SECONDS), 'other-token'), NOW_MS)).toBe(false);
  });

  it('refuses data changed after signing', () => {
    const tampered = sign(fieldsAt(NOW_SECONDS)).replace('%22id%22%3A42', '%22id%22%3A43');

    expect(verifyTelegramWebAppData(tampered, NOW_MS)).toBe(false);
  });

  it('refuses a valid hash with extra characters', () => {
    const signed = sign(fieldsAt(NOW_SECONDS));

    expect(verifyTelegramWebAppData(signed.replace(/hash=([\da-f]+)/, 'hash=$1zz'), NOW_MS)).toBe(false);
  });

  it('refuses signed data without a user', () => {
    const withoutUser = Object.fromEntries(Object.entries(fieldsAt(NOW_SECONDS)).filter(([key]) => key !== 'user'));

    expect(verifyTelegramWebAppData(sign(withoutUser), NOW_MS)).toBe(false);
  });

  it('refuses an auth_date that is not a plain number', () => {
    expect(verifyTelegramWebAppData(sign({ ...fieldsAt(), auth_date: `${NOW_SECONDS}.5` }), NOW_MS)).toBe(false);
  });

  it('accepts data that carries the newer signature field', () => {
    expect(verifyTelegramWebAppData(sign(fieldsAt(NOW_SECONDS, { signature: 'third-party-signature' })), NOW_MS)).toBe(true);
  });

  it('accepts data exactly 24 hours old and exactly 5 minutes ahead', () => {
    expect(verifyTelegramWebAppData(sign(fieldsAt(NOW_SECONDS - 24 * HOUR)), NOW_MS)).toBe(true);
    expect(verifyTelegramWebAppData(sign(fieldsAt(NOW_SECONDS + 5 * 60)), NOW_MS)).toBe(true);
  });

  it.each(['user', 'auth_date'])('refuses a second %s added in front of signed data', (key) => {
    const forged = key === 'user' ? JSON.stringify({ id: 7 }) : String(NOW_SECONDS);

    expect(verifyTelegramWebAppData(`${key}=${encodeURIComponent(forged)}&${sign(fieldsAt(NOW_SECONDS))}`, NOW_MS)).toBe(false);
  });

  it.each([0, -1, '42', 1.5])('refuses a user id of %s', (id) => {
    expect(verifyTelegramWebAppData(sign({ ...fieldsAt(NOW_SECONDS), user: JSON.stringify({ id }) }), NOW_MS)).toBe(false);
  });

  it.each([undefined, '', 'hash=abc', 'auth_date=1'])('refuses %s', (value) => {
    expect(verifyTelegramWebAppData(value, NOW_MS)).toBe(false);
  });
});
