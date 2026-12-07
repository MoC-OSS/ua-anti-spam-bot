/* eslint-disable no-secrets/no-secrets -- the fixtures are fake signed data and fake secrets */
import { createRedactor, REDACTION_MARKER } from '../../e2e/harness/redact';

const hash = 'a'.repeat(64);

describe(createRedactor.name, () => {
  const redact = createRedactor(['0123456789abcdef', '+380000000000', 'some_test_bot', undefined, 'ab']);

  it('removes signed web-app data from a URL fragment', () => {
    const url = `https://example.test/#tgWebAppData=query_id%3DAA%26user%3D%257B%257D%26hash%3D${hash}&tgWebAppVersion=7.0`;

    expect(redact(url)).toBe(`https://example.test/#tgWebAppData=${REDACTION_MARKER}&tgWebAppVersion=7.0`);
  });

  it('removes init data fields from a decoded string', () => {
    const initData = `query_id=AAH&user=%7B%22id%22%3A1%7D&auth_date=1&hash=${hash}`;

    expect(redact(initData)).toBe(`query_id=${REDACTION_MARKER}&user=${REDACTION_MARKER}&auth_date=1&hash=${REDACTION_MARKER}`);
  });

  it('removes literal secrets from JSON error text', () => {
    const error = JSON.stringify({ message: 'PHONE_CODE_INVALID for +380000000000', apiHash: '0123456789abcdef', bot: 'some_test_bot' });

    expect(redact(error)).not.toMatch(/380000000000|0123456789abcdef|some_test_bot/);
  });

  it('keeps plain text and ignores secrets shorter than 4 characters', () => {
    expect(redact('chat list loaded, ab')).toBe('chat list loaded, ab');
  });
});
