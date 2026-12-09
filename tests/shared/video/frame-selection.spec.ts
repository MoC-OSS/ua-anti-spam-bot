import type { SelectedFrame } from '@video/frame-selection';
import { FrameSelector, grayPrint, orderFrames, printDistance, pruneFrames } from '@video/frame-selection';

const SIZE = 32;

const solid = (value: number) => Buffer.alloc(SIZE * SIZE * 3, value);

const frame = (time: number, drift: number, forced: boolean): SelectedFrame => ({ pixels: Buffer.alloc(1), time, drift, forced });

/**
 * Feeds frames at 8 fps produced by `valueAt(second)` for `seconds`.
 * @param selector - Selector under test
 * @param seconds - Clip length
 * @param valueAt - Gray value per time
 */
const feed = (selector: FrameSelector, seconds: number, valueAt: (time: number) => number) => {
  for (let index = 0; index < seconds * 8; index += 1) {
    selector.push(solid(valueAt(index / 8)));
  }
};

describe('frame-selection', () => {
  describe('grayPrint and printDistance', () => {
    it('gives 0 for equal frames and 1 for black against white', () => {
      const black = grayPrint(solid(0), SIZE);
      const white = grayPrint(solid(255), SIZE);

      expect(printDistance(black, black)).toBe(0);
      expect(printDistance(black, white)).toBeCloseTo(1, 5);
    });
  });

  describe('FrameSelector', () => {
    it('takes the first frame of a one-frame clip', () => {
      const selector = new FrameSelector({ size: SIZE });

      selector.push(solid(10));

      expect(selector.result()).toHaveLength(1);
      expect(selector.result()[0]).toMatchObject({ time: 0, forced: true });
    });

    it('takes a forced frame about every 2 s in a static clip', () => {
      const selector = new FrameSelector({ size: SIZE, duration: 10 });

      feed(selector, 10, () => 50);

      expect(
        selector
          .result()
          .map((item) => item.time)
          .toSorted((first, second) => first - second),
      ).toEqual([0, 2, 4, 6, 8]);
    });

    it('takes a frame inside a 1 s insert of a long clip', () => {
      const selector = new FrameSelector({ size: SIZE, duration: 38 });

      feed(selector, 38, (time) => (time >= 19 && time < 20 ? 200 : 50));

      const times = selector.result().map((item) => item.time);

      expect(times.some((time) => time >= 19 && time < 20)).toBe(true);
    });

    it('keeps at least 0.25 s between taken frames', () => {
      const selector = new FrameSelector({ size: SIZE, duration: 3 });

      // Every frame differs from the previous one
      feed(selector, 3, (time) => (Math.round(time * 8) % 2 === 0 ? 0 : 255));

      const times = selector
        .result()
        .map((item) => item.time)
        .toSorted((first, second) => first - second);

      times.slice(1).forEach((time, index) => {
        expect(time - times[index]).toBeGreaterThanOrEqual(0.25);
      });
    });

    it('measures the duration from decoded frames', () => {
      const selector = new FrameSelector({ size: SIZE, duration: 3 });

      feed(selector, 2.5, () => 0);

      expect(selector.decoded).toBe(20);
      expect(selector.measuredDuration).toBe(2.5);
    });

    it('prunes online and returns at most the budget', () => {
      const selector = new FrameSelector({ size: SIZE, duration: 60 });

      // Large drift every 0.25 s gives about 240 candidates
      feed(selector, 60, (time) => (Math.floor(time * 4) % 2 === 0 ? 0 : 255));

      expect(selector.result()).toHaveLength(32);
      expect(selector.result(16)).toHaveLength(16);
      expect(selector.result(16).some((item) => item.time === 0)).toBe(true);
    });
  });

  describe('pruneFrames', () => {
    it('keeps the first frame, the largest drift for half of the rest and spread forced frames, in time order', () => {
      const frames = [
        frame(0, 0, true),
        frame(1, 0.1, false),
        frame(2, 0.02, true),
        frame(3, 0.3, false),
        frame(4, 0.06, false),
        frame(6, 0, true),
      ];

      expect(pruneFrames(frames, 4).map((item) => item.time)).toEqual([0, 1, 3, 6]);
    });

    it('keeps drift frames when forced frames alone exceed the budget', () => {
      const forced = Array.from({ length: 40 }, (_, index) => frame(index * 2, 0.01, true));
      const insert = frame(41, 0.4, false);

      const kept = pruneFrames(
        [...forced, insert].toSorted((left, right) => left.time - right.time),
        16,
      );

      expect(kept).toHaveLength(16);
      expect(kept).toContain(insert);
      expect(kept[0].time).toBe(0);
    });

    it('gives unused drift room to forced frames', () => {
      const frames = [frame(0, 0, true), ...Array.from({ length: 10 }, (_, index) => frame(index + 1, 0, true)), frame(12, 0.2, false)];

      expect(pruneFrames(frames, 6)).toHaveLength(6);
    });

    it('returns the input when it fits', () => {
      const frames = [frame(0, 0, true)];

      expect(pruneFrames(frames, 3)).toBe(frames);
    });
  });

  describe('orderFrames', () => {
    it('orders drift frames by drift, then forced frames from the middle outwards', () => {
      const frames = [frame(0, 0, true), frame(1, 0.1, false), frame(4, 0.01, true), frame(5, 0.4, false), frame(8, 0.01, true)];

      expect(orderFrames(frames, 10).map((item) => item.time)).toEqual([5, 1, 4, 8, 0]);
    });
  });
});
