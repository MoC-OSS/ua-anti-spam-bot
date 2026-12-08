import { GrammyError, HttpError } from 'grammy';

import { classifyBroadcastError, MAX_429_RETRIES, sendBroadcastMessage } from '@services/broadcast/broadcast.sender';

const apiError = (code: number, description: string, retryAfter?: number) =>
  new GrammyError(
    description,
    { ok: false, error_code: code, description, parameters: retryAfter ? { retry_after: retryAfter } : {} },
    'sendMessage',
    {},
  );

describe('broadcast.sender', () => {
  describe('classifyBroadcastError', () => {
    it.each([
      [apiError(403, 'Forbidden: bot was blocked by the user'), 'blocked'],
      [apiError(400, 'Bad Request: chat not found'), 'blocked'],
      [apiError(400, 'Bad Request: message text is empty'), 'failed'],
      [apiError(500, 'Internal Server Error'), 'failed'],
      [new HttpError('Network request failed', new Error('socket')), 'failed'],
    ])('should map %s to %s', (error, outcome) => {
      expect(classifyBroadcastError(error)).toBe(outcome);
    });
  });

  describe('sendBroadcastMessage', () => {
    it('should wait out a 429 and send to the same chat', async () => {
      const api = {
        sendMessage: vi
          .fn()
          .mockRejectedValueOnce(apiError(429, 'Too Many Requests', 3))
          .mockResolvedValue({}),
      };

      const sleep = vi.fn<(ms: number) => Promise<void>>(() => Promise.resolve());

      await expect(sendBroadcastMessage(api as never, '-1', 'Hi', [], sleep)).resolves.toBe('sent');
      expect(sleep).toHaveBeenCalledWith(3000);
      expect(api.sendMessage).toHaveBeenCalledTimes(2);
      expect(api.sendMessage).toHaveBeenLastCalledWith('-1', 'Hi', { entities: [] });
    });

    it('should cap one wait at 60 s', async () => {
      const api = {
        sendMessage: vi
          .fn()
          .mockRejectedValueOnce(apiError(429, 'Too Many Requests', 600))
          .mockResolvedValue({}),
      };

      const sleep = vi.fn<(ms: number) => Promise<void>>(() => Promise.resolve());

      await sendBroadcastMessage(api as never, '-1', 'Hi', [], sleep);

      expect(sleep).toHaveBeenCalledWith(60_000);
    });

    it('should give up after the retry limit', async () => {
      const api = { sendMessage: vi.fn().mockRejectedValue(apiError(429, 'Too Many Requests', 1)) };
      const sleep = vi.fn<(ms: number) => Promise<void>>(() => Promise.resolve());

      await expect(sendBroadcastMessage(api as never, '-1', 'Hi', [], sleep)).resolves.toBe('failed');
      expect(api.sendMessage).toHaveBeenCalledTimes(MAX_429_RETRIES + 1);
    });

    it('should not retry a network error', async () => {
      const api = { sendMessage: vi.fn().mockRejectedValue(new HttpError('Network request failed', new Error('socket'))) };

      await expect(sendBroadcastMessage(api as never, '-1', 'Hi', [], vi.fn())).resolves.toBe('failed');
      expect(api.sendMessage).toHaveBeenCalledOnce();
    });
  });
});
