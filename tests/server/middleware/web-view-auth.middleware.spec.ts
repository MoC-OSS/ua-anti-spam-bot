import express from 'express';
import request from 'supertest';

import { validateMiddleware } from '@server/middleware/web-view-auth.middleware';

vi.mock('@shared/config', () => ({ environmentConfig: { BOT_TOKEN: ['fake', 'token'].join('-') } }));

const createApp = () => {
  const app = express();

  app.use(validateMiddleware);

  app.get('/', (_request, response) => {
    response.status(200).json({ ok: true });
  });

  return app;
};

describe('validateMiddleware', () => {
  it('answers 403 without an Authorization header', async () => {
    const response = await request(createApp()).get('/');

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ message: 'Unauthorized' });
  });

  it('answers 403 for init data with a wrong signature', async () => {
    const response = await request(createApp())
      .get('/')
      .set('Authorization', `user=${encodeURIComponent('{"id":1}')}&auth_date=${Math.floor(Date.now() / 1000)}&hash=${'0'.repeat(64)}`);

    expect(response.status).toBe(403);
  });
});
