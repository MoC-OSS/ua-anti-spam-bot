/**
 * @module frame-selection
 * @description Online drift-based selection of decoded video frames (raw RGB, square) and their check order.
 */

export const FRAME_SIZE = 299;

export const DECODE_FPS = 8;

export const MAX_FRAMES = 32;

export const REDUCED_MAX_FRAMES = 16;

const PRINT_SIDE = 16;
const PRINT_CELLS = PRINT_SIDE * PRINT_SIDE;
const MIN_GAP_SECONDS = 0.25;
const MIN_FORCED_GAP_SECONDS = 2;
const FORCED_GAP_DIVISOR = 16;
const DRIFT_THRESHOLD = 0.05;
const MAX_CANDIDATES = 40;

export interface SelectedFrame {
  pixels: Buffer;
  time: number;
  /** Mean absolute gray difference to the previous taken frame (0..1). */
  drift: number;
  /** First frame or a frame taken because the max gap passed. */
  forced: boolean;
}

export interface FrameSelectorOptions {
  /** Clip duration in seconds from the container, if known. Sets the forced gap. */
  duration?: number;
  size?: number;
  fps?: number;
}

/**
 * Builds a 16x16 gray print of a raw RGB frame, sampling every second pixel.
 * @param frame - Raw rgb24 frame
 * @param size - Frame side in pixels
 * @returns 256 cell means in 0..255
 */
export const grayPrint = (frame: Buffer, size = FRAME_SIZE): Float32Array => {
  const sums = new Float32Array(PRINT_CELLS);
  const counts = new Uint32Array(PRINT_CELLS);
  const cell = size / PRINT_SIDE;

  for (let y = 0; y < size; y += 2) {
    const row = Math.floor(y / cell) * PRINT_SIDE;

    for (let x = 0; x < size; x += 2) {
      const offset = (y * size + x) * 3;
      const key = row + Math.floor(x / cell);

      sums[key] += 0.299 * frame[offset] + 0.587 * frame[offset + 1] + 0.114 * frame[offset + 2];
      counts[key] += 1;
    }
  }

  return sums.map((sum, index) => sum / (counts[index] || 1));
};

/**
 * Mean absolute difference of two gray prints, normalized to 0..1.
 * @param left - First print
 * @param right - Second print
 * @returns The difference
 */
export const printDistance = (left: Float32Array, right: Float32Array): number => {
  let total = 0;

  for (let index = 0; index < PRINT_CELLS; index += 1) {
    total += Math.abs(left[index] - right[index]);
  }

  return total / (255 * PRINT_CELLS);
};

/**
 * Picks `count` frames spread evenly in time.
 * @param frames - Frames in time order
 * @param count - Frames to pick
 * @returns The picked frames
 */
const spread = (frames: SelectedFrame[], count: number): SelectedFrame[] => {
  if (count <= 0) {
    return [];
  }

  if (frames.length <= count) {
    return frames;
  }

  return Array.from({ length: count }, (_, index) => frames[Math.floor(((index + 0.5) * frames.length) / count)]);
};

/**
 * Keeps `limit` frames in time order: the first frame, the largest-drift frames for up to half of the rest,
 * and forced frames spread evenly in time for the remainder. Unused room goes to the other kind.
 * @param frames - Candidate frames in time order
 * @param limit - Frames to keep
 * @returns The kept frames in time order
 */
export const pruneFrames = (frames: SelectedFrame[], limit: number): SelectedFrame[] => {
  if (frames.length <= limit) {
    return frames;
  }

  const [first, ...rest] = frames;
  const room = limit - 1;
  const drifted = rest.filter((frame) => !frame.forced).toSorted((left, right) => right.drift - left.drift);
  const forced = rest.filter((frame) => frame.forced);
  const forcedCount = Math.min(forced.length, Math.max(room - drifted.length, Math.floor(room / 2)));
  const kept = [first, ...drifted.slice(0, room - forcedCount), ...spread(forced, forcedCount)];

  return kept.toSorted((left, right) => left.time - right.time);
};

/**
 * Orders frames for the check: drift frames by drift descending, then forced frames from the middle outwards.
 * @param frames - Selected frames
 * @param duration - Clip duration in seconds
 * @returns Frames in check order
 */
export const orderFrames = (frames: SelectedFrame[], duration: number): SelectedFrame[] => {
  const middle = duration / 2;
  const drifted = frames.filter((frame) => !frame.forced).toSorted((first, second) => second.drift - first.drift);

  const forced = frames
    .filter((frame) => frame.forced)
    .toSorted((first, second) => Math.abs(first.time - middle) - Math.abs(second.time - middle) || first.time - second.time);

  return [...drifted, ...forced];
};

/**
 * Online frame selector. Feed every decoded frame in order; memory stays bounded.
 */
export class FrameSelector {
  private readonly frames: SelectedFrame[] = [];

  private readonly size: number;

  private readonly fps: number;

  private readonly forcedGap: number;

  private lastPrint?: Float32Array;

  private lastTime = 0;

  private decodedCount = 0;

  constructor({ duration, size = FRAME_SIZE, fps = DECODE_FPS }: FrameSelectorOptions = {}) {
    this.size = size;
    this.fps = fps;
    this.forcedGap = Math.max(MIN_FORCED_GAP_SECONDS, (duration ?? 0) / FORCED_GAP_DIVISOR);
  }

  /**
   * Frames decoded so far.
   * @returns The count
   */
  get decoded(): number {
    return this.decodedCount;
  }

  /**
   * Duration measured from decoded frames.
   * @returns Seconds
   */
  get measuredDuration(): number {
    return this.decodedCount / this.fps;
  }

  /**
   * Considers the next decoded frame. Copies it only when taken.
   * @param frame - Raw rgb24 frame; may be reused by the caller afterwards
   */
  push(frame: Buffer): void {
    const time = this.decodedCount / this.fps;

    this.decodedCount += 1;

    if (!this.lastPrint) {
      this.take(frame, time, 0, true);

      return;
    }

    const gap = time - this.lastTime;

    if (gap < MIN_GAP_SECONDS) {
      return;
    }

    const print = grayPrint(frame, this.size);
    const drift = printDistance(print, this.lastPrint);

    if (drift >= DRIFT_THRESHOLD) {
      this.take(frame, time, drift, false, print);
    } else if (gap >= this.forcedGap) {
      this.take(frame, time, drift, true, print);
    }
  }

  /**
   * Returns the selected frames pruned to the budget, in check order.
   * @param budget - Maximum frames to return
   * @returns Frames in check order
   */
  result(budget = MAX_FRAMES): SelectedFrame[] {
    return orderFrames(pruneFrames(this.frames, budget), this.measuredDuration);
  }

  private take(frame: Buffer, time: number, drift: number, forced: boolean, print = grayPrint(frame, this.size)) {
    this.frames.push({ pixels: Buffer.from(frame), time, drift, forced });
    this.lastPrint = print;
    this.lastTime = time;

    if (this.frames.length > MAX_CANDIDATES) {
      const kept = pruneFrames(this.frames, MAX_FRAMES);

      this.frames.splice(0, this.frames.length, ...kept);
    }
  }
}
