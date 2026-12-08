import { getBackendUrl } from '@shared/config/backend-url';
import { environmentSchema } from '@shared/config/env.schema';

describe('getBackendUrl', () => {
  it('should keep the http address by default', () => {
    expect(getBackendUrl(environmentSchema.parse({}))).toBe('http://localhost:3000');
  });

  it('should use https when BACKEND_PROTOCOL is https', () => {
    const config = environmentSchema.parse({ BACKEND_PROTOCOL: 'https', HOST: 'backend.example.com', PORT: '443' });

    expect(getBackendUrl(config)).toBe('https://backend.example.com:443');
  });
});
