import { checkVideo, getFrameBudget } from '@video/video-check.service';

const frame = (time: number) => ({ pixels: Buffer.alloc(3), time, drift: 0, forced: true });

const buildPredictor = (pending: number) => ({
  predictVideo: vi.fn(),
  predictFrames: vi.fn().mockResolvedValue({ isSpam: true, predictions: [[]], deletePrediction: { className: 'Porn', probability: 0.9 } }),
  pendingCount: vi.fn().mockReturnValue(pending),
});

describe('video-check.service', () => {
  describe('getFrameBudget', () => {
    it('returns 32 when the queue is short and 16 when it holds more than 2 requests', () => {
      expect(getFrameBudget({ pendingCount: () => 2 })).toBe(32);
      expect(getFrameBudget({ pendingCount: () => 3 })).toBe(16);
    });
  });

  describe('checkVideo', () => {
    it('classifies the selected frames in order with the load budget', async () => {
      const predictor = buildPredictor(3);

      const selectFrames = vi.fn(async (_video: Buffer, _name: string, getBudget: () => number) => {
        expect(getBudget()).toBe(16);

        return { frames: [frame(1), frame(0)], decoded: 10, duration: 1.25, budget: 16, complete: true };
      });

      const result = await checkVideo(predictor, Buffer.from('video'), 'a.mp4', { service: { selectFrames } as never });

      expect(predictor.predictFrames).toHaveBeenCalledWith([Buffer.alloc(3), Buffer.alloc(3)], 299);
      // A reduced budget never counts as a complete check
      expect(result).toMatchObject({ frames: 1, selected: 2, complete: false, result: { isSpam: true } });
      expect(result.ms).toBeGreaterThanOrEqual(0);
    });

    it('returns a clean verdict without inference when no frame was selected', async () => {
      const predictor = buildPredictor(0);
      const selectFrames = vi.fn().mockResolvedValue({ frames: [], decoded: 0, duration: 0, budget: 32, complete: true });

      const result = await checkVideo(predictor, Buffer.from('x'), 'a.mp4', { service: { selectFrames } as never });

      expect(predictor.predictFrames).not.toHaveBeenCalled();
      expect(result).toMatchObject({ frames: 0, selected: 0, complete: true, result: { isSpam: false } });
    });

    it('marks a complete decode with the full budget as complete', async () => {
      const selectFrames = vi.fn().mockResolvedValue({ frames: [frame(0)], decoded: 8, duration: 1, budget: 32, complete: true });

      const result = await checkVideo(buildPredictor(0), Buffer.from('x'), 'a.mp4', { service: { selectFrames } as never });

      expect(result.complete).toBe(true);
    });

    it('skips inference when the request was aborted', async () => {
      const predictor = buildPredictor(0);
      const selectFrames = vi.fn().mockResolvedValue({ frames: [frame(0)], decoded: 8, duration: 1, budget: 32, complete: false });

      const result = await checkVideo(predictor, Buffer.from('x'), 'a.mp4', {
        service: { selectFrames } as never,
        signal: AbortSignal.abort(),
      });

      expect(predictor.predictFrames).not.toHaveBeenCalled();
      expect(result.complete).toBe(false);
      expect(selectFrames.mock.calls[0][3]).toBeInstanceOf(AbortSignal);
    });
  });
});
