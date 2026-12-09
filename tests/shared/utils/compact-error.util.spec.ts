import { GrammyError } from 'grammy';

import { AxiosError } from 'axios';

import { cleanUrl, compactError, maskSecrets } from '@utils/compact-error.util';

describe('compact-error.util', () => {
  describe('maskSecrets', () => {
    it('masks every bot token', () => {
      expect(maskSecrets('a bot123:AA-b_c/x and bot9:zz')).toBe('a bot<masked>/x and bot<masked>');
    });

    it('keeps text without a token', () => {
      expect(maskSecrets('robot rules')).toBe('robot rules');
    });
  });

  describe('cleanUrl', () => {
    it('removes the query and masks the token', () => {
      expect(cleanUrl('https://api.telegram.org/file/bot123:ABC/videos/file_1.mp4?x=1')).toBe(
        'https://api.telegram.org/file/bot<masked>/videos/file_1.mp4',
      );
    });
  });

  describe('compactError', () => {
    it('keeps only safe fields of an axios error', () => {
      const error = new AxiosError('timeout of 15000ms exceeded', 'ECONNABORTED', {
        method: 'get',
        url: 'https://api.telegram.org/file/bot123:ABC/v.mp4?q=secret',
        data: 'user text',
        headers: {} as never,
      });

      const result = compactError(error);

      expect(result).toEqual({
        name: 'AxiosError',
        message: 'timeout of 15000ms exceeded',
        code: 'ECONNABORTED',
        method: 'GET',
        url: 'https://api.telegram.org/file/bot<masked>/v.mp4',
      });

      expect(JSON.stringify(result)).not.toContain('secret');
      expect(JSON.stringify(result)).not.toContain('user text');
    });

    it('reads the HTTP status from an axios response', () => {
      const error = Object.assign(new Error('fail'), { response: { status: 502, data: 'big body' }, config: { url: '/video-check' } });

      expect(compactError(error)).toEqual({ name: 'Error', message: 'fail', status: 502, url: '/video-check' });
    });

    it('reads the error code and method of a grammY error', () => {
      const error = new GrammyError(
        'Call to deleteMessage failed',
        { ok: false, error_code: 400, description: 'not found' },
        'deleteMessage',
        {},
      );

      expect(compactError(error)).toMatchObject({ name: 'GrammyError', status: 400, method: 'deleteMessage' });
    });

    it('masks secrets in the message and cuts it to 500 characters', () => {
      const result = compactError(new Error(`bot1:AAA ${'x'.repeat(600)}`));

      expect(result.message?.startsWith('bot<masked> ')).toBe(true);
      expect(result.message).toHaveLength(500);
    });

    it('handles non-object values', () => {
      expect(compactError('bot1:abc failed')).toEqual({ message: 'bot<masked> failed' });
      expect(compactError(null)).toEqual({ message: 'null' });
    });
  });
});
