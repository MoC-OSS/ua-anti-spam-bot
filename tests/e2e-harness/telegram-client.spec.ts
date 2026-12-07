import { assertCanSend, ProductionSendError } from '../../e2e/harness/telegram-client';

describe(assertCanSend.name, () => {
  it('refuses to send on production', () => {
    expect(() => assertCanSend('prod')).toThrow(ProductionSendError);
  });

  it('allows sending on stage', () => {
    expect(() => assertCanSend('stage')).not.toThrow();
  });
});
