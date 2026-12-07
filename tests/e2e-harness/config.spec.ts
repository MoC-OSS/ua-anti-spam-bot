import { HarnessConfigError, parseHarnessConfig } from '../../e2e/harness/config';

const values = {
  E2E_API_ID: '12345',
  E2E_API_HASH: 'hash-value',
  E2E_STAGE_BOT: '@stage_test_bot',
  E2E_STAGE_APP: 'settings',
  E2E_STAGE_CHAT_ID: '-100',
  E2E_PROD_BOT: 'prod_test_bot',
  E2E_PROD_APP: 'settings',
  E2E_IGNORE_HTTPS_ERRORS: 'true',
};

describe(parseHarnessConfig.name, () => {
  it('builds the stage config', () => {
    const config = parseHarnessConfig('stage', values);

    expect(config).toMatchObject({ apiId: 12_345, bot: 'stage_test_bot', app: 'settings', chatId: '-100', ignoreHttpsErrors: true });
  });

  it('stops when a value is empty', () => {
    expect(() => parseHarnessConfig('stage', { ...values, E2E_API_HASH: ' ' })).toThrow(HarnessConfigError);
  });

  it('stops when the api id is not a number', () => {
    expect(() => parseHarnessConfig('stage', { ...values, E2E_API_ID: 'abc' })).toThrow(/positive integer/);
  });

  it('stops a production run without the opt-in', () => {
    expect(() => parseHarnessConfig('prod', values)).toThrow(/E2E_PROD_CONFIRM=yes/);
  });

  it('stops a production run with the certificate override', () => {
    expect(() => parseHarnessConfig('prod', { ...values, E2E_PROD_CONFIRM: 'yes' })).toThrow(/stage only/);
  });

  it('builds the production config with the opt-in and a checked certificate', () => {
    const config = parseHarnessConfig('prod', { ...values, E2E_PROD_CONFIRM: 'yes', E2E_IGNORE_HTTPS_ERRORS: '' });

    expect(config).toMatchObject({ bot: 'prod_test_bot', ignoreHttpsErrors: false });
  });
});
