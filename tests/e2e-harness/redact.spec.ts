import { collectSecrets, createRedactor, REDACTION_MARKER } from '@e2e/harness/redact';

const hash = 'a'.repeat(64);
const fakeApiHash = 'f'.repeat(16);
const fakePhone = `+38${'0'.repeat(10)}`;

describe(createRedactor.name, () => {
  const redact = createRedactor([fakeApiHash, fakePhone, 'some_test_bot', undefined, 'ab']);

  it('removes signed web-app data from a URL fragment', () => {
    const signed = ['query_id%3DAA', 'user%3D%257B%257D', `hash%3D${hash}`].join('%26');
    const url = `https://example.test/#tgWebAppData=${signed}&tgWebAppVersion=7.0`;

    expect(redact(url)).toBe(`https://example.test/#tgWebAppData=${REDACTION_MARKER}&tgWebAppVersion=7.0`);
  });

  it('removes init data fields from a decoded string', () => {
    const initData = ['query_id=AAH', 'user=%7B%7D', 'auth_date=1', `hash=${hash}`].join('&');

    const expected = ['query_id=MARK', 'user=MARK', 'auth_date=1', 'hash=MARK'].join('&').replaceAll('MARK', REDACTION_MARKER);

    expect(redact(initData)).toBe(expected);
  });

  it('removes literal secrets from JSON error text', () => {
    const error = JSON.stringify({ message: `PHONE_CODE_INVALID for ${fakePhone}`, apiHash: fakeApiHash, bot: 'some_test_bot' });
    const redacted = redact(error);

    expect([fakePhone, fakeApiHash, 'some_test_bot'].some((value) => redacted.includes(value))).toBe(false);
  });

  it('keeps plain text and ignores secrets shorter than 4 characters', () => {
    expect(redact('chat list loaded, ab')).toBe('chat list loaded, ab');
  });
});

describe(collectSecrets.name, () => {
  it('keeps chat ids, app names and switches visible', () => {
    const secrets = collectSecrets(
      {
        E2E_API_HASH: 'hash-value',
        E2E_STAGE_BOT: 'some_test_bot',
        E2E_STAGE_APP: 'settings',
        E2E_STAGE_CHAT_ID: '-100',
        E2E_IGNORE_HTTPS_ERRORS: 'true',
      },
      ['session-value', 'Owner'],
    );

    expect(secrets).toEqual(['hash-value', 'some_test_bot', 'session-value', 'Owner']);
  });

  it('hides a bot name written with @ in any letter case', () => {
    const redact = createRedactor(collectSecrets({ E2E_STAGE_BOT: '@Some_Test_Bot' }, []));

    expect(redact('t.me/some_test_bot/settings and /settings@SOME_TEST_BOT')).toBe(
      `t.me/${REDACTION_MARKER}/settings and /settings@${REDACTION_MARKER}`,
    );
  });
});
