/**
 * Deterministic synthetic images (raw rgb24) for the nsfwjs prediction pin test.
 */

export const FIXTURE_SIZE = 299;

type PixelFunction = (x: number, y: number) => [number, number, number];

const render = (pixel: PixelFunction): Uint8Array => {
  const pixels = new Uint8Array(FIXTURE_SIZE * FIXTURE_SIZE * 3);

  for (let y = 0; y < FIXTURE_SIZE; y += 1) {
    for (let x = 0; x < FIXTURE_SIZE; x += 1) {
      pixels.set(pixel(x, y), (y * FIXTURE_SIZE + x) * 3);
    }
  }

  return pixels;
};

/**
 * Linear congruential noise, same values on every run.
 * @param first - First coordinate
 * @param second - Second coordinate
 * @returns A byte value
 */
const noise = (first: number, second: number) => ((first * 1_103_515_245 + second * 12_345 + 7) % 2_147_483_647) % 256;

export const fixtureImages: Record<string, Uint8Array> = {
  gradient: render((x, y) => [Math.round((x / FIXTURE_SIZE) * 255), Math.round((y / FIXTURE_SIZE) * 255), 128]),
  skin: render((x, y) => {
    const distance = Math.hypot(x - 150, y - 150) / 150;
    const light = Math.max(0, 1 - distance);

    return [Math.round(150 + 90 * light), Math.round(100 + 70 * light), Math.round(80 + 50 * light)];
  }),
  noise: render((x, y) => [noise(x, y), noise(y, x), noise(x + y, x)]),
  stripes: render((x) => (Math.floor(x / 20) % 2 === 0 ? [20, 20, 20] : [230, 230, 230])),
};
