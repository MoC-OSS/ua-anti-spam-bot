import axios from 'axios';

import { logger } from '@utils/logger.util';
import { downloadTelegramFile, TELEGRAM_DOWNLOAD_TIMEOUT_MS } from '@utils/telegram-file.util';

vi.mock('axios', () => ({ default: { get: vi.fn() } }));

vi.mock('@shared/config', () => ({ environmentConfig: { BOT_TOKEN: '123:SECRET' } }));

const buildApi = (filePath = 'videos/file_1.mp4') => ({
  getFile: vi.fn().mockResolvedValue({ file_id: 'id', file_unique_id: 'u', file_path: filePath }),
});

describe('downloadTelegramFile', () => {
  beforeEach(() => {
    vi.mocked(axios.get).mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('downloads the file with a timeout', async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: Buffer.from('ok') });

    await expect(downloadTelegramFile(buildApi() as never, 'id')).resolves.toEqual(Buffer.from('ok'));

    expect(axios.get).toHaveBeenCalledWith('https://api.telegram.org/file/bot123:SECRET/videos/file_1.mp4', {
      responseType: 'arraybuffer',
      timeout: TELEGRAM_DOWNLOAD_TIMEOUT_MS,
    });
  });

  it('retries once after a failure', async () => {
    vi.mocked(axios.get)
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ data: Buffer.from('ok') });

    await expect(downloadTelegramFile(buildApi() as never, 'id')).resolves.toEqual(Buffer.from('ok'));
    expect(axios.get).toHaveBeenCalledTimes(2);
  });

  it('returns null and logs one masked line after two failures', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined as never);

    const error = Object.assign(new Error('timeout'), {
      code: 'ECONNABORTED',
      config: { method: 'get', url: `https://api.telegram.org/file/bot123:${'SECRET'}/videos/file_1.mp4?x=1` },
    });

    vi.mocked(axios.get).mockRejectedValue(error);

    await expect(downloadTelegramFile(buildApi() as never, 'id')).resolves.toBeNull();

    expect(axios.get).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warnSpy.mock.calls[0][0])).not.toContain('SECRET');

    expect(warnSpy.mock.calls[0][0]).toMatchObject({
      reason: 'TELEGRAM_DOWNLOAD',
      url: 'https://api.telegram.org/file/bot<masked>/videos/file_1.mp4',
    });
  });

  it('returns null without a download when Telegram gives no file path', async () => {
    await expect(downloadTelegramFile(buildApi('') as never, 'id')).resolves.toBeNull();
    expect(axios.get).not.toHaveBeenCalled();
  });
});
