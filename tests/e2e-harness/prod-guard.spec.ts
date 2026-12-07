import { isAllowedProductionApiMethod } from '@e2e/harness/prod-guard';

describe(isAllowedProductionApiMethod.name, () => {
  it.each(['GET', 'HEAD', 'OPTIONS', 'get'])('lets %s through', (method) => {
    expect(isAllowedProductionApiMethod(method)).toBe(true);
  });

  it.each(['PUT', 'POST', 'PATCH', 'DELETE'])('blocks %s', (method) => {
    expect(isAllowedProductionApiMethod(method)).toBe(false);
  });
});
