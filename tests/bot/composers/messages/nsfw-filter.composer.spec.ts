import { Bot } from 'grammy';
import type { Chats, Supergroup, User } from 'grammy-testing';
import { prepareBot } from 'grammy-testing';

import axios from 'axios';
import sharp from 'sharp';

import { getNsfwFilterComposer } from '@bot/composers/messages/nsfw-filter.composer';
import { i18n } from '@bot/i18n';
import { stateMiddleware } from '@bot/middleware/state.middleware';
import { selfDestructedReply } from '@bot/plugins/self-destructed.plugin';
import { disableLogsChatTransformer } from '@bot/transformers/disable-logs-chat.transformer';

import { nsfwLogsDedup } from '@services/nsfw-logs-dedup.service';
import { nsfwVerdictCache } from '@services/nsfw-verdict-cache.service';

import type { GrammyContext } from '@app-types/context';
import { ImageType } from '@app-types/image';
import type { NsfwTensorPositiveResult } from '@app-types/nsfw';

import { mockChatSession } from '@test-helpers/session-mocks';

import { handleError } from '@utils/error-handler.util';
import { logger } from '@utils/logger.util';
import { videoUtility } from '@utils/video.util';

import { checkVideo } from '@video/video-check.service';

// ---------------------------------------------------------------------------
// Hoisted mocks (must be at the top level before any vi.mock calls)
// ---------------------------------------------------------------------------

const { mockPredictVideo, mockNsfwTensorService } = vi.hoisted(() => {
  const predictVideoFunction = vi.fn().mockResolvedValue({ isSpam: false, predictions: [] });

  return {
    mockPredictVideo: predictVideoFunction,
    mockNsfwTensorService: { predictVideo: predictVideoFunction, predictFrames: vi.fn(), pendingCount: vi.fn().mockReturnValue(0) },
  };
});

const { mockEnvironmentConfig } = vi.hoisted(() => ({
  mockEnvironmentConfig: {
    USE_SERVER: false,
    HOST: 'localhost',
    PORT: '3000',
    BOT_TOKEN: 'test-token',
    DEBUG: false,
    DISABLE_LOGS_CHAT: false,
    NSFW_LOGS_TEXT_ONLY_CHAT_IDS: [] as number[],
  },
}));

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

vi.mock('axios');

vi.mock('@shared/config', () => ({
  environmentConfig: mockEnvironmentConfig,
}));

vi.mock('@bot/creator', () => ({
  logsChat: -1_001_111_111_111,
  secondLogsChat: -1_002_222_222_222,
}));

vi.mock('@const/logs.const', () => ({
  LOGS_CHAT_THREAD_IDS: { PORN: 5, PORN_OTHER: 6 },
}));

vi.mock('@utils/error-handler.util', () => ({
  handleError: vi.fn(),
}));

vi.mock('@utils/util-instances.util', () => ({
  telegramUtility: {
    getLogsSaveMessageParts: vi.fn().mockResolvedValue({
      userMention: '@testuser',
      chatMention: 'Test Chat',
    }),
    getChatTitle: vi.fn().mockReturnValue('Test Chat'),
  },
}));

vi.mock('@utils/generic.util', () => ({
  getUserData: vi.fn().mockReturnValue({ writeUsername: '@testuser', userId: 12_345 }),
}));

vi.mock('@message', () => ({
  getDeleteNsfwMessage: vi.fn().mockReturnValue('nsfw-delete-message'),
  nsfwLogsStartMessage: '⚠️ NSFW detected',
  nsfwNotDeletedLogsMessage: 'The message was not deleted',
  nsfwDenyListLogsMessage: 'Media hidden: deny list',
}));

vi.mock('@services/nsfw-verdict-cache.service', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  nsfwVerdictCache: { get: vi.fn(), set: vi.fn() },
}));

vi.mock('@services/nsfw-logs-dedup.service', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  nsfwLogsDedup: { claim: vi.fn(), confirm: vi.fn(), release: vi.fn() },
}));

vi.mock('@utils/video.util', () => ({
  videoUtility: {
    isContextWithVideo: vi.fn(),
    getVideoMeta: vi.fn(),
    downloadVideo: vi.fn(),
  },
}));

vi.mock('@video/video-check.service', () => ({
  checkVideo: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

const testBuffer = Buffer.from('fake-image-data');

/** Spam prediction result for isSpam=true branches */
const positiveResult: NsfwTensorPositiveResult = {
  isSpam: true,
  predictions: [],
  deletePrediction: { className: 'Porn', probability: 0.95 },
  deleteRank: 0.95,
};

/** PHOTO state – single file, no fileFrames → isThumbnail=true */
const testPhotoState = {
  type: ImageType.PHOTO,
  meta: { file_id: 'photo123', file_unique_id: 'unique_photo', width: 100, height: 100, file_size: 1000 },
  file: testBuffer,
};

/** ANIMATION state with file=null and no fileFrames → isThumbnail=true, file===null → next() */
const testNullFileState = {
  type: ImageType.ANIMATION,
  meta: { file_id: 'anim123', file_unique_id: 'unique_anim', width: 100, height: 100 },
  file: null,
  animation: { file_id: 'anim123', file_unique_id: 'unique_anim', width: 100, height: 100, duration: 2, mime_type: 'video/mp4' },
};

/** VIDEO state with a thumbnail */
const testVideoStateWithFrames = {
  type: ImageType.VIDEO,
  meta: { file_id: 'video123', file_unique_id: 'unique_video', width: 100, height: 100 },
  file: testBuffer,
  video: { file_id: 'video123', file_unique_id: 'unique_video', width: 100, height: 100, duration: 5, mime_type: 'video/mp4' },
};

/** STICKER state – single file, no fileFrames */
const testStickerState = {
  type: ImageType.STICKER,
  meta: {
    file_id: 'sticker123',
    file_unique_id: 'unique_sticker',
    width: 100,
    height: 100,
    is_animated: false,
    is_video: false,
    type: 'regular',
  },
  file: testBuffer,
};

/** VIDEO_STICKER state with a thumbnail */
const testVideoStickerState = {
  type: ImageType.VIDEO_STICKER,
  meta: {
    file_id: 'vsticker123',
    file_unique_id: 'unique_vsticker',
    width: 100,
    height: 100,
    is_animated: false,
    is_video: true,
    type: 'regular',
  },
  thumb: { file_id: 'thumb123', file_unique_id: 'unique_thumb', width: 50, height: 50 },
  file: testBuffer,
};

/** VIDEO_NOTE state – single file, no fileFrames */
const testVideoNoteState = {
  type: ImageType.VIDEO_NOTE,
  meta: { file_id: 'vidnote123', file_unique_id: 'unique_vn', width: 100, height: 100 },
  file: testBuffer,
  videoNote: { file_id: 'vidnote123', file_unique_id: 'unique_vn', length: 100, duration: 3 },
};

/** ANIMATION state with a file buffer – single file, no fileFrames */
const testAnimationState = {
  type: ImageType.ANIMATION,
  meta: { file_id: 'anim_buf', file_unique_id: 'unique_anim_buf', width: 100, height: 100 },
  file: testBuffer,
  animation: { file_id: 'anim_buf', file_unique_id: 'unique_anim_buf', width: 100, height: 100, duration: 2, mime_type: 'video/mp4' },
};

// ---------------------------------------------------------------------------
// Bot setup
// ---------------------------------------------------------------------------

let chats: Chats<GrammyContext>;
let user: User<GrammyContext>;
let group: Supergroup<GrammyContext>;
let photoState: unknown;
let shouldFailDelete = false;
let shouldFailMediaSend = false;
let shouldFailLogsReply = false;
const firstClaim = { isRepeat: false, keys: ['key'], token: 't' };
let isLogsChatDisabled = false;

const bot = new Bot<GrammyContext>('mock');

const { chatSession, mockChatSessionMiddleware } = mockChatSession({
  chatSettings: {
    disableDeleteMessage: false,
  },
});

const findRequest = (method: string) => chats.outgoing.requests.find((request) => request.method === method);

const { nsfwFilterComposer, nsfwVideoFilterComposer } = getNsfwFilterComposer({ nsfwTensorService: mockNsfwTensorService as any });

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('nsfwFilterComposer', () => {
  beforeAll(async () => {
    bot.use(i18n);
    bot.use(selfDestructedReply());
    bot.use(stateMiddleware);
    bot.use(mockChatSessionMiddleware);

    // Inject photo state before the composer so each test controls what photo is set
    bot.use(async (context, next) => {
      context.state.photo = photoState as any;

      context.api.config.use((previous, method, payload, signal) => {
        if (shouldFailMediaSend && method === 'sendPhoto') {
          return Promise.resolve({ ok: false, error_code: 400, description: 'Bad Request: wrong file' } as any);
        }

        if (shouldFailDelete && method === 'deleteMessage') {
          return Promise.resolve({ ok: false, error_code: 400, description: 'Bad Request: message to delete not found' } as any);
        }

        if (isLogsChatDisabled) {
          return disableLogsChatTransformer(previous, method, payload, signal);
        }

        if (shouldFailLogsReply && method === 'sendMessage' && (payload as { reply_to_message_id?: number }).reply_to_message_id) {
          return Promise.resolve({ ok: false, error_code: 400, description: 'Bad Request: cannot parse entities' } as any);
        }

        if (['sendPhoto', 'sendVideo', 'sendSticker', 'sendVideoNote'].includes(method)) {
          // The test server answers without a message; give the entry a message id for its link
          return previous(method, payload, signal).then((response) => ({ ...response, result: { message_id: 77 } }) as any);
        }

        return previous(method, payload, signal);
      });

      return next();
    });

    bot.use(nsfwFilterComposer);
    bot.use(nsfwVideoFilterComposer);

    ({ chats } = await prepareBot<GrammyContext>(bot));

    user = chats.newUser();
    group = chats.newSupergroup();
  }, 5000);

  beforeEach(() => {
    chats.clear();
    mockPredictVideo.mockClear();
    mockPredictVideo.mockResolvedValue({ isSpam: false, predictions: [] });
    vi.mocked(handleError).mockClear();
    vi.mocked(axios.post).mockClear();
    chatSession.chatSettings.disableDeleteMessage = false;
    mockEnvironmentConfig.USE_SERVER = false;
    photoState = undefined;
    shouldFailDelete = false;
    shouldFailMediaSend = false;
    shouldFailLogsReply = false;
    isLogsChatDisabled = false;
    mockEnvironmentConfig.DISABLE_LOGS_CHAT = false;
    mockEnvironmentConfig.NSFW_LOGS_TEXT_ONLY_CHAT_IDS = [];

    vi.mocked(nsfwLogsDedup.claim).mockReset().mockResolvedValue(firstClaim);

    vi.mocked(nsfwLogsDedup.confirm).mockReset().mockResolvedValue();
    vi.mocked(nsfwLogsDedup.release).mockReset().mockResolvedValue();
    vi.mocked(videoUtility.isContextWithVideo).mockReturnValue(false);
  });

  // -------------------------------------------------------------------------
  // Branch: photo state not set
  // -------------------------------------------------------------------------

  it('should call next() without any processing when photo state is undefined', async () => {
    await user.sendText('test', { chat: group });

    expect(chats.outgoing.length).toEqual(0);
    expect(mockPredictVideo).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // Branch: isThumbnail && parsedPhoto.file === null → next()
  // -------------------------------------------------------------------------

  describe('thumbnail with null file', () => {
    beforeEach(() => {
      photoState = testNullFileState;
    });

    it('should call next() without prediction when parsedPhoto.file is null', async () => {
      await user.sendText('test', { chat: group });

      expect(chats.outgoing.length).toEqual(0);
      expect(mockPredictVideo).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // Branch: USE_SERVER=false → nsfwTensorService.predictVideo
  // -------------------------------------------------------------------------

  describe('prediction via nsfwTensorService (USE_SERVER=false)', () => {
    beforeEach(() => {
      photoState = testPhotoState;
    });

    it('should call nsfwTensorService.predictVideo with the image buffer', async () => {
      await user.sendText('test', { chat: group });

      expect(mockPredictVideo).toHaveBeenCalledWith([testBuffer]);
    });

    it('should not trigger any API calls when isSpam is false', async () => {
      await user.sendText('test', { chat: group });

      expect(chats.outgoing.length).toEqual(0);
    });

    it('should deleteMessage, log photo, and reply when isSpam is true and disableDeleteMessage=false', async () => {
      mockPredictVideo.mockResolvedValueOnce(positiveResult);

      await user.sendText('test', { chat: group });

      const methods = chats.outgoing.getMethods();

      expect(methods).toContain('deleteMessage');
      expect(methods).toContain('sendPhoto'); // saveNsfwMessage: PHOTO type logs to logsChat
      // eslint-disable-next-line no-secrets/no-secrets
      expect(methods).toContain('sendMessage'); // replyWithSelfDestructedHTML notification
    });

    it('should deleteMessage and log but NOT reply when isSpam is true and disableDeleteMessage=true', async () => {
      chatSession.chatSettings.disableDeleteMessage = true;
      mockPredictVideo.mockResolvedValueOnce(positiveResult);

      await user.sendText('test', { chat: group });

      const methods = chats.outgoing.getMethods();

      expect(methods).toContain('deleteMessage');
      expect(methods).toContain('sendPhoto');
      expect(methods).not.toContain('sendMessage');
    });
  });

  // -------------------------------------------------------------------------
  // Branch: USE_SERVER=true → axios.post
  // -------------------------------------------------------------------------

  describe('prediction via axios (USE_SERVER=true)', () => {
    beforeEach(() => {
      photoState = testPhotoState;
      mockEnvironmentConfig.USE_SERVER = true;

      vi.mocked(axios.post).mockResolvedValue({
        data: { result: { isSpam: false, predictions: [] } },
      });
    });

    it('should call axios.post and NOT call nsfwTensorService when USE_SERVER is true', async () => {
      await user.sendText('test', { chat: group });

      expect(vi.mocked(axios.post)).toHaveBeenCalled();
      expect(mockPredictVideo).not.toHaveBeenCalled();
    });

    it('should delete when axios returns isSpam=true', async () => {
      vi.mocked(axios.post).mockResolvedValue({
        data: { result: positiveResult },
      });

      await user.sendText('test', { chat: group });

      expect(chats.outgoing.getMethods()).toContain('deleteMessage');
    });
  });

  // -------------------------------------------------------------------------
  // Branch: try/catch in prediction → handleError + fallback
  // -------------------------------------------------------------------------

  describe('prediction error handling', () => {
    beforeEach(() => {
      photoState = testPhotoState;
    });

    it('should call handleError and fall back to nsfwTensorService.predictVideo on prediction error', async () => {
      const testError = new Error('Service unavailable');

      // First call (inside try) throws; second call (fallback in catch) returns non-spam
      mockPredictVideo.mockRejectedValueOnce(testError);

      await user.sendText('test', { chat: group });

      expect(vi.mocked(handleError)).toHaveBeenCalledWith(testError, 'API_DOWN');
      // predictVideo should have been called twice: once in try (throws) and once as fallback
      expect(mockPredictVideo).toHaveBeenCalledTimes(2);
    });

    it('should still delete if fallback predictVideo returns isSpam=true', async () => {
      const testError = new Error('Server down');

      mockPredictVideo.mockRejectedValueOnce(testError);
      mockPredictVideo.mockResolvedValueOnce(positiveResult);

      await user.sendText('test', { chat: group });

      expect(vi.mocked(handleError)).toHaveBeenCalledWith(testError, 'API_DOWN');
      expect(chats.outgoing.getMethods()).toContain('deleteMessage');
    });
  });

  // -------------------------------------------------------------------------
  // Branch: hasFrames (parsedPhoto has fileFrames) → reason='frame'
  // -------------------------------------------------------------------------

  describe('video thumbnail', () => {
    beforeEach(() => {
      photoState = testVideoStateWithFrames;
    });

    it('should check the thumbnail of a video', async () => {
      await user.sendText('test', { chat: group });

      expect(mockPredictVideo).toHaveBeenCalledWith([testBuffer]);
    });

    it('should call sendVideo for VIDEO type when spam', async () => {
      mockPredictVideo.mockResolvedValueOnce(positiveResult);

      await user.sendText('test', { chat: group });

      const methods = chats.outgoing.getMethods();

      expect(methods).toContain('deleteMessage');
      // saveNsfwMessage sends VIDEO type → sendVideo
      expect(methods).toContain('sendVideo');
    });
  });

  // -------------------------------------------------------------------------
  // Branch: !hasFrames (single file) → reason='preview'
  // -------------------------------------------------------------------------

  describe('photo without fileFrames (hasFrames=false)', () => {
    beforeEach(() => {
      photoState = testPhotoState;
    });

    it('should pass single file buffer to nsfwTensorService.predictVideo', async () => {
      await user.sendText('test', { chat: group });

      expect(mockPredictVideo).toHaveBeenCalledWith([testBuffer]);
    });

    it('should call sendPhoto in saveNsfwMessage (PHOTO type, reason="preview")', async () => {
      mockPredictVideo.mockResolvedValueOnce(positiveResult);

      await user.sendText('test', { chat: group });

      expect(chats.outgoing.getMethods()).toContain('sendPhoto');
    });
  });

  // -------------------------------------------------------------------------
  // Branch: saveNsfwMessage – image type handling
  // -------------------------------------------------------------------------

  describe('saveNsfwMessage image type handling', () => {
    beforeEach(() => {
      mockPredictVideo.mockResolvedValue(positiveResult);
    });

    it('PHOTO type → calls sendPhoto to logsChat', async () => {
      photoState = testPhotoState;

      await user.sendText('test', { chat: group });

      expect(chats.outgoing.getMethods()).toContain('sendPhoto');
    });

    it('STICKER type → calls sendSticker + sendMessage to logsChat', async () => {
      photoState = testStickerState;

      await user.sendText('test', { chat: group });

      const methods = chats.outgoing.getMethods();

      expect(methods).toContain('sendSticker');
      expect(methods).toContain('sendMessage');
    });

    it('VIDEO_STICKER type → calls sendSticker + sendMessage to logsChat', async () => {
      photoState = testVideoStickerState;

      await user.sendText('test', { chat: group });

      const methods = chats.outgoing.getMethods();

      expect(methods).toContain('sendSticker');
      expect(methods).toContain('sendMessage');
    });

    it('VIDEO type (with frames) → calls sendVideo to logsChat', async () => {
      photoState = testVideoStateWithFrames;

      await user.sendText('test', { chat: group });

      expect(chats.outgoing.getMethods()).toContain('sendVideo');
    });

    it('ANIMATION type → calls sendVideo to logsChat', async () => {
      photoState = testAnimationState;

      await user.sendText('test', { chat: group });

      expect(chats.outgoing.getMethods()).toContain('sendVideo');
    });

    it('VIDEO_NOTE type → calls sendVideoNote + sendMessage to logsChat', async () => {
      photoState = testVideoNoteState;

      await user.sendText('test', { chat: group });

      const methods = chats.outgoing.getMethods();

      expect(methods).toContain('sendVideoNote');
      expect(methods).toContain('sendMessage');
    });
  });

  // -------------------------------------------------------------------------
  // Delete and logs-chat entry are independent
  // -------------------------------------------------------------------------

  describe('delete and log', () => {
    beforeEach(() => {
      photoState = testVideoStateWithFrames;
      mockPredictVideo.mockResolvedValue(positiveResult);
    });

    it('writes the logs-chat entry with the not-deleted line and sends no notice when the delete fails', async () => {
      shouldFailDelete = true;

      await user.sendText('test', { chat: group });

      const logEntry = chats.outgoing.requests.find((request) => request.method === 'sendVideo');

      expect(logEntry?.payload).toMatchObject({ caption: expect.stringContaining('The message was not deleted') });
      expect(chats.outgoing.getMethods()).not.toContain('sendMessage');
      expect(vi.mocked(handleError)).toHaveBeenCalledWith(expect.anything(), 'NSFW_DELETE');
    });

    it('writes the entry without the not-deleted line after a successful delete', async () => {
      await user.sendText('test', { chat: group });

      const logEntry = chats.outgoing.requests.find((request) => request.method === 'sendVideo');

      expect(logEntry?.payload).not.toMatchObject({ caption: expect.stringContaining('The message was not deleted') });
    });

    it('deletes and notifies but writes no logs-chat entry when DISABLE_LOGS_CHAT is on', async () => {
      isLogsChatDisabled = true;

      await user.sendText('test', { chat: group });

      const methods = chats.outgoing.getMethods();

      expect(methods).toContain('deleteMessage');
      expect(methods).not.toContain('sendVideo');
      expect(methods).toContain('sendMessage');
    });
  });

  // -------------------------------------------------------------------------
  // Video frame pass
  // -------------------------------------------------------------------------

  describe('video frame pass', () => {
    const videoMeta = { file_id: 'video123', file_unique_id: 'unique_video', width: 100, height: 100, duration: 3, file_size: 1000 };
    const videoFile = Buffer.from('video-bytes');
    const checkResult = { result: positiveResult, frames: 2, selected: 5, ms: 10, complete: false };

    beforeEach(() => {
      photoState = { ...testVideoStateWithFrames, file: null };
      vi.mocked(videoUtility.isContextWithVideo).mockReturnValue(true);
      vi.mocked(videoUtility.getVideoMeta).mockReturnValue({ video: videoMeta as any, fileName: 'a.mp4' });
      vi.mocked(videoUtility.downloadVideo).mockReset().mockResolvedValue({ videoFile, videoName: 'unique_video-a.mp4' });
      vi.mocked(nsfwVerdictCache.get).mockReset().mockResolvedValue(null);
      vi.mocked(nsfwVerdictCache.set).mockReset().mockResolvedValue();
      vi.mocked(checkVideo).mockReset().mockResolvedValue(checkResult);
    });

    it('checks the video locally when USE_SERVER is off, caches the verdict and deletes', async () => {
      await user.sendText('test', { chat: group });

      expect(checkVideo).toHaveBeenCalledWith(mockNsfwTensorService, videoFile, 'unique_video-a.mp4');
      expect(nsfwVerdictCache.set).toHaveBeenCalledWith('unique_video', positiveResult);
      expect(chats.outgoing.getMethods()).toContain('deleteMessage');
    });

    it('sends one request to /video-check when USE_SERVER is on', async () => {
      mockEnvironmentConfig.USE_SERVER = true;
      vi.mocked(axios.post).mockResolvedValue({ data: { result: positiveResult, frames: 1, ms: 5 } });

      await user.sendText('test', { chat: group });

      expect(vi.mocked(axios.post)).toHaveBeenCalledOnce();
      expect(vi.mocked(axios.post).mock.calls[0][0]).toMatch(/\/video-check$/);
      expect(checkVideo).not.toHaveBeenCalled();
      expect(chats.outgoing.getMethods()).toContain('deleteMessage');
    });

    it('falls back to the local check when the backend fails', async () => {
      mockEnvironmentConfig.USE_SERVER = true;
      const backendError = new Error('502');

      vi.mocked(axios.post).mockRejectedValue(backendError);

      await user.sendText('test', { chat: group });

      expect(vi.mocked(handleError)).toHaveBeenCalledWith(backendError, 'API_DOWN');
      expect(checkVideo).toHaveBeenCalledOnce();
    });

    it('reuses a cached verdict without a download', async () => {
      vi.mocked(nsfwVerdictCache.get).mockResolvedValue({ isSpam: true, className: 'Porn', probability: 0.9, deleteRank: 0.85 });

      await user.sendText('test', { chat: group });

      expect(videoUtility.downloadVideo).not.toHaveBeenCalled();
      expect(checkVideo).not.toHaveBeenCalled();
      expect(chats.outgoing.getMethods()).toContain('deleteMessage');
    });

    it('writes one info line per check', async () => {
      const infoSpy = vi.spyOn(logger, 'info');

      await user.sendText('test', { chat: group });

      expect(infoSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          mediaType: ImageType.VIDEO,
          reason: 'frame',
          frames: 2,
          isSpam: true,
          cached: false,
          ms: expect.any(Number),
        }),
        'NSFW check',
      );

      infoSpy.mockRestore();
    });

    it('skips the check when the download failed', async () => {
      vi.mocked(videoUtility.downloadVideo).mockResolvedValue({ videoFile: null, videoName: 'x' });

      await user.sendText('test', { chat: group });

      expect(checkVideo).not.toHaveBeenCalled();
      expect(chats.outgoing.getMethods()).not.toContain('deleteMessage');
    });

    it('does not cache a clean verdict of an incomplete check', async () => {
      vi.mocked(checkVideo).mockResolvedValue({
        result: { isSpam: false, predictions: [] } as any,
        frames: 3,
        selected: 3,
        ms: 1,
        complete: false,
      });

      await user.sendText('test', { chat: group });

      expect(nsfwVerdictCache.set).not.toHaveBeenCalled();
    });

    it('caches a clean verdict of a complete check', async () => {
      const clean = { isSpam: false, predictions: [] } as any;

      vi.mocked(checkVideo).mockResolvedValue({ result: clean, frames: 3, selected: 3, ms: 1, complete: true });

      await user.sendText('test', { chat: group });

      expect(nsfwVerdictCache.set).toHaveBeenCalledWith('unique_video', clean);
    });

    it('does not cache a clean verdict from a backend without the complete field', async () => {
      mockEnvironmentConfig.USE_SERVER = true;
      vi.mocked(axios.post).mockResolvedValue({ data: { result: { isSpam: false, predictions: [] }, frames: 3, ms: 5 } });

      await user.sendText('test', { chat: group });

      expect(nsfwVerdictCache.set).not.toHaveBeenCalled();
    });

    it('logs a failed local check and continues', async () => {
      const localError = new Error('worker crashed');

      vi.mocked(checkVideo).mockRejectedValue(localError);

      await user.sendText('test', { chat: group });

      expect(vi.mocked(handleError)).toHaveBeenCalledExactlyOnceWith(localError, 'NSFW_VIDEO_CHECK');
      expect(chats.outgoing.getMethods()).not.toContain('deleteMessage');
    });

    it('calls the backend with a 90 s timeout', async () => {
      mockEnvironmentConfig.USE_SERVER = true;
      vi.mocked(axios.post).mockResolvedValue({ data: { result: positiveResult, frames: 1, ms: 5 } });

      await user.sendText('test', { chat: group });

      expect(vi.mocked(axios.post).mock.calls[0][2]).toMatchObject({ timeout: 90_000 });
    });

    it('skips the video when the thumbnail was NSFW', async () => {
      photoState = testVideoStateWithFrames;
      mockPredictVideo.mockResolvedValue(positiveResult);
      shouldFailDelete = true;

      await user.sendText('test', { chat: group });

      expect(videoUtility.downloadVideo).not.toHaveBeenCalled();
    });

    it('skips videos of 20 MB and more', async () => {
      vi.mocked(videoUtility.getVideoMeta).mockReturnValue({ video: { ...videoMeta, file_size: 20_000_000 } as any, fileName: 'a.mp4' });

      await user.sendText('test', { chat: group });

      expect(nsfwVerdictCache.get).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // Logs-chat entry: topics, dedup, deny list
  // -------------------------------------------------------------------------

  describe('logs-chat entry', () => {
    let patternImage: Buffer;
    let flatImage: Buffer;

    beforeAll(async () => {
      const pixels = Buffer.alloc(64 * 64 * 3);

      pixels.forEach((_value, index) => {
        pixels[index] = (Math.floor(index / 3 / 8) * 37 + Math.floor(index / 3 / 64 / 8) * 91) % 256;
      });

      patternImage = await sharp(pixels, { raw: { width: 64, height: 64, channels: 3 } })
        .png()
        .toBuffer();

      flatImage = await sharp(Buffer.alloc(64 * 64 * 3, 128), { raw: { width: 64, height: 64, channels: 3 } })
        .png()
        .toBuffer();
    });

    beforeEach(() => {
      mockPredictVideo.mockResolvedValue(positiveResult);
    });

    it('posts a photo to the Porn topic with its hash and stores the link', async () => {
      photoState = { ...testPhotoState, file: patternImage };

      await user.sendText('test', { chat: group });

      const entry = findRequest('sendPhoto');

      expect(entry?.payload).toMatchObject({
        message_thread_id: 5,
        caption: expect.stringMatching(/media hash <code>[\da-f]{16}<\/code>/),
      });

      expect(nsfwLogsDedup.claim).toHaveBeenCalledWith('unique_photo', expect.stringMatching(/^[\da-f]{16}$/));
      expect(nsfwLogsDedup.confirm).toHaveBeenCalledWith(firstClaim, 'https://t.me/c/1111111111/5/77');
    });

    it('posts stickers and video notes to the Porn Other topic', async () => {
      photoState = testStickerState;

      await user.sendText('test', { chat: group });

      expect(findRequest('sendSticker')?.payload).toMatchObject({ message_thread_id: 6 });

      chats.clear();
      photoState = testVideoNoteState;

      await user.sendText('test', { chat: group });

      expect(findRequest('sendVideoNote')?.payload).toMatchObject({ message_thread_id: 6 });
    });

    it('keys a video by its video file and posts it to the Porn topic', async () => {
      photoState = testVideoStateWithFrames;

      await user.sendText('test', { chat: group });

      expect(nsfwLogsDedup.claim).toHaveBeenCalledWith('unique_video', null);
      expect(findRequest('sendVideo')?.payload).toMatchObject({ message_thread_id: 5 });
    });

    it('posts a text entry with the hash and the first link for a repeat', async () => {
      photoState = { ...testPhotoState, file: patternImage };
      vi.mocked(nsfwLogsDedup.claim).mockResolvedValue({ isRepeat: true, firstLink: 'https://t.me/c/1/5/9', keys: [], token: 't' });

      await user.sendText('test', { chat: group });

      expect(findRequest('sendPhoto')).toBeUndefined();

      expect(findRequest('sendMessage')?.payload).toMatchObject({
        message_thread_id: 5,
        link_preview_options: { is_disabled: true },
        text: expect.stringMatching(/media hash <code>[\da-f]{16}<\/code>\nfirst: https:\/\/t\.me\/c\/1\/5\/9/),
      });
    });

    it('uses only the file key for a flat image', async () => {
      photoState = { ...testPhotoState, file: flatImage };

      await user.sendText('test', { chat: group });

      expect(nsfwLogsDedup.claim).toHaveBeenCalledWith('unique_photo', null);
    });

    it('releases the keys when the media send fails', async () => {
      photoState = { ...testPhotoState, file: patternImage };
      shouldFailMediaSend = true;

      await user.sendText('test', { chat: group });

      expect(nsfwLogsDedup.release).toHaveBeenCalledWith(firstClaim);
      expect(nsfwLogsDedup.confirm).not.toHaveBeenCalled();
      expect(vi.mocked(handleError)).toHaveBeenCalledWith(expect.anything(), 'NSFW_LOGS_CHAT');
    });

    it('posts a text entry with the caption and no media for a deny-listed chat', async () => {
      photoState = { ...testPhotoState, file: patternImage, caption: 'car <for> sale' };
      mockEnvironmentConfig.NSFW_LOGS_TEXT_ONLY_CHAT_IDS = [group.id];

      await user.sendText('test', { chat: group });

      expect(findRequest('sendPhoto')).toBeUndefined();
      expect(nsfwLogsDedup.claim).not.toHaveBeenCalled();

      expect(findRequest('sendMessage')?.payload).toMatchObject({
        message_thread_id: 5,
        text: expect.stringContaining('car &lt;for&gt; sale'),
      });

      expect((findRequest('sendMessage')?.payload as { text: string }).text).toContain('Media hidden: deny list');
      expect(chats.outgoing.getMethods()).toContain('deleteMessage');
    });

    it('posts nothing and writes no keys when DISABLE_LOGS_CHAT is on', async () => {
      photoState = { ...testPhotoState, file: patternImage };
      mockEnvironmentConfig.DISABLE_LOGS_CHAT = true;

      await user.sendText('test', { chat: group });

      expect(nsfwLogsDedup.claim).not.toHaveBeenCalled();
      expect(findRequest('sendPhoto')).toBeUndefined();
      expect(chats.outgoing.getMethods()).toContain('deleteMessage');
    });

    it('posts animations and video stickers to the Porn Other topic', async () => {
      photoState = testAnimationState;

      await user.sendText('test', { chat: group });

      expect(findRequest('sendVideo')?.payload).toMatchObject({ message_thread_id: 6 });

      chats.clear();
      photoState = testVideoStickerState;

      await user.sendText('test', { chat: group });

      expect(findRequest('sendSticker')?.payload).toMatchObject({ message_thread_id: 6 });
    });

    it('confirms a sticker entry at once and keeps the keys when the text reply fails', async () => {
      photoState = testStickerState;
      shouldFailLogsReply = true;

      await user.sendText('test', { chat: group });

      expect(nsfwLogsDedup.confirm).toHaveBeenCalledWith(firstClaim, 'https://t.me/c/1111111111/6/77');
      expect(nsfwLogsDedup.release).not.toHaveBeenCalled();
      expect(vi.mocked(handleError)).not.toHaveBeenCalledWith(expect.anything(), 'NSFW_LOGS_CHAT');
    });

    it('logs an NSFW video found by frames that has no thumbnail', async () => {
      photoState = { ...testVideoStateWithFrames, meta: undefined, file: null };
      mockPredictVideo.mockClear();
      vi.mocked(videoUtility.isContextWithVideo).mockReturnValue(true);
      vi.mocked(videoUtility.getVideoMeta).mockReturnValue({ video: testVideoStateWithFrames.video as any, fileName: 'a.mp4' });
      vi.mocked(videoUtility.downloadVideo).mockResolvedValue({ videoFile: Buffer.from('video'), videoName: 'a.mp4' });
      vi.mocked(nsfwVerdictCache.get).mockResolvedValue(null);
      vi.mocked(checkVideo).mockResolvedValue({ result: positiveResult, frames: 1, selected: 1, ms: 1, complete: true });

      await user.sendText('test', { chat: group });

      expect(mockPredictVideo).not.toHaveBeenCalled();
      expect(nsfwLogsDedup.claim).toHaveBeenCalledWith('unique_video', null);
      expect(findRequest('sendVideo')?.payload).toMatchObject({ message_thread_id: 5, video: 'video123' });
      expect(vi.mocked(handleError)).not.toHaveBeenCalledWith(expect.anything(), 'NSFW_LOGS_CHAT');
    });
  });
});
