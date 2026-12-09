import { GrammyError, HttpError } from 'grammy';

import { globalErrorHandler, handleError, wrapperErrorHandler } from '@utils/error-handler.util';
import { logger } from '@utils/logger.util';

vi.mock('@bot/creator', () => ({
  logsChat: -1_234_567_890,
}));

vi.mock('@shared/config', () => ({
  environmentConfig: {
    DEBUG: false,
  },
}));

vi.mock('@utils/optimize-write-context.util', () => ({
  optimizeWriteContextUtility: vi.fn(() => ({ update: {}, state: {} })),
}));

/**
 *
 * @param apiOverrides
 */
function buildMockContext(apiOverrides: Record<string, unknown> = {}): any {
  return {
    update: { update_id: 42 },
    chat: { id: -100, title: 'Test Chat' },
    from: { id: 1, first_name: 'Test', username: 'testuser' },
    state: { photo: undefined, nsfwResult: undefined },
    tg: {},
    getChat: vi.fn(() => Promise.resolve({ id: -100, title: 'Test Chat' })),
    api: {
      sendMessage: vi.fn(() => Promise.resolve({})),
      sendDocument: vi.fn(() => Promise.resolve({})),
      ...apiOverrides,
    },
  };
}

describe('handleError', () => {
  describe('log line', () => {
    afterEach(() => {
      vi.restoreAllMocks();
      vi.useRealTimers();
    });

    it('logs a compact object without config or data', () => {
      const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => undefined as never);

      const error = Object.assign(new Error('timeout'), {
        code: 'ETIMEDOUT',
        config: { method: 'get', url: 'https://api.telegram.org/file/bot1:AbC/a.mp4?x=1', data: 'secret' },
      });

      handleError(error, 'DOWNLOAD');

      expect(errorSpy).toHaveBeenCalledWith(
        {
          reason: 'DOWNLOAD',
          name: 'Error',
          message: 'timeout',
          code: 'ETIMEDOUT',
          method: 'GET',
          url: 'https://api.telegram.org/file/bot<masked>/a.mp4',
          suppressed: undefined,
        },
        '**** REASON-HANDLED ERROR ****',
      );
    });

    it('logs API_DOWN at most once per minute with a suppressed count', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
      const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => undefined as never);

      for (let index = 0; index < 5; index += 1) {
        handleError(new Error('down'), 'API_DOWN');
      }

      expect(errorSpy).toHaveBeenCalledTimes(1);

      vi.setSystemTime(new Date('2030-01-01T00:01:01Z'));
      handleError(new Error('down'), 'API_DOWN');

      expect(errorSpy).toHaveBeenCalledTimes(2);
      expect(errorSpy.mock.calls[1][0]).toMatchObject({ reason: 'API_DOWN', suppressed: 4 });
    });
  });

  describe('positive cases', () => {
    it('should not throw when called with an Error', () => {
      expect(() => handleError(new Error('test'), 'reason')).not.toThrow();
    });

    it('should not throw when called with no reason', () => {
      expect(() => handleError(new Error('test'))).not.toThrow();
    });

    it('should not throw when called with a string error', () => {
      expect(() => handleError('string error', 'reason')).not.toThrow();
    });

    it('should not throw when called with unknown value', () => {
      expect(() => handleError(null, '')).not.toThrow();
    });
  });
});

describe('globalErrorHandler', () => {
  describe('positive cases', () => {
    it('should not throw for a GrammyError', () => {
      const context = buildMockContext();
      const grammyError = new GrammyError('Bot API error', { ok: false, error_code: 400, description: 'Bad Request' } as any, '', {});
      const botError = { ctx: context, error: grammyError } as any;

      expect(() => globalErrorHandler(botError)).not.toThrow();
    });

    it('should not throw for an HttpError', () => {
      const context = buildMockContext();
      const httpError = new HttpError('connection failed', new Error('connection failed'));
      const botError = { ctx: context, error: httpError } as any;

      expect(() => globalErrorHandler(botError)).not.toThrow();
    });

    it('should not throw for an unknown error', () => {
      const context = buildMockContext();
      const botError = { ctx: context, error: new Error('unknown') } as any;

      expect(() => globalErrorHandler(botError)).not.toThrow();
    });
  });
});

describe('wrapperErrorHandler', () => {
  describe('positive cases', () => {
    it('should call the callback and pass through to next', async () => {
      const callback = vi.fn(async (_context: any, next: any) => next());
      const next = vi.fn(() => Promise.resolve());
      const context = buildMockContext();
      const wrapped = wrapperErrorHandler(callback);

      await wrapped(context, next);

      expect(callback).toHaveBeenCalledOnce();
      expect(next).toHaveBeenCalledOnce();
    });

    it('should catch errors thrown by the callback and call next', async () => {
      const error = new Error('test error');

      const callback = vi.fn(async () => {
        throw error;
      });

      const next = vi.fn(() => Promise.resolve());
      const context = buildMockContext();
      const wrapped = wrapperErrorHandler(callback);

      await expect(wrapped(context, next)).resolves.not.toThrow();
    });

    it('should call sendMessage when error is an Error instance and DEBUG is false', async () => {
      const error = new Error('boom');

      const context = buildMockContext({
        sendMessage: vi.fn(() => Promise.resolve({ ok: true })),
      });

      const callback = vi.fn(async () => {
        throw error;
      });

      const next = vi.fn(() => Promise.resolve());
      const wrapped = wrapperErrorHandler(callback);

      await wrapped(context, next);

      expect(context.api.sendMessage).toHaveBeenCalled();
    });

    it('escapes HTML and masks secrets in the logs-chat report', async () => {
      const error = new Error('failed <b> for bot1:AbC');

      error.stack = 'Error: x\n    at <anonymous>';

      const context = buildMockContext();

      const wrapped = wrapperErrorHandler(
        vi.fn(async () => {
          throw error;
        }),
      );

      await wrapped(
        context,
        vi.fn(() => Promise.resolve()),
      );

      const text = context.api.sendMessage.mock.calls[0][1] as string;

      expect(text).toContain('&lt;anonymous&gt;');
      expect(text).toContain('failed &lt;b&gt; for bot&lt;masked&gt;');
      expect(text).not.toContain('bot1:AbC');
    });

    it('limits logs-chat reports to one per message and 5 per minute', async () => {
      vi.useFakeTimers();
      vi.advanceTimersByTime(120_000);

      const context = buildMockContext();

      const fail = (message: string) =>
        wrapperErrorHandler(
          vi.fn(async () => {
            throw new Error(message);
          }),
        )(
          context,
          vi.fn(() => Promise.resolve()),
        );

      await fail('same');
      await fail('same');
      expect(context.api.sendMessage).toHaveBeenCalledTimes(1);

      await fail('other 1');
      await fail('other 2');
      await fail('other 3');
      await fail('other 4');
      await fail('other 5');

      expect(context.api.sendMessage).toHaveBeenCalledTimes(5);

      vi.advanceTimersByTime(60_000);
      await fail('same');
      expect(context.api.sendMessage).toHaveBeenCalledTimes(6);

      vi.useRealTimers();
    });

    it('should not throw when callback is falsy (logs the error and calls next)', async () => {
      const next = vi.fn(() => Promise.resolve());
      const context = buildMockContext();
      const wrapped = wrapperErrorHandler(null as any);

      // When callback is falsy, it logs an error and throws TypeError - caught internally
      await wrapped(context, next);

      expect(next).toHaveBeenCalled();
    });
  });
});
