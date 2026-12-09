import sharp from 'sharp';

import { perceptualHash } from '@utils/phash.util';

const SIZE = 256;

const rawImage = (pixel: (x: number, y: number) => number) => {
  const pixels = Buffer.alloc(SIZE * SIZE * 3);

  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      pixels.fill(pixel(x, y), (y * SIZE + x) * 3, (y * SIZE + x) * 3 + 3);
    }
  }

  return sharp(pixels, { raw: { width: SIZE, height: SIZE, channels: 3 } });
};

const pattern = (x: number, y: number) => (Math.sin(x / 17) * Math.cos(y / 23) > 0 ? 200 : 40) + ((x * y) % 13);

describe('perceptualHash', () => {
  it('returns 16 hex characters', async () => {
    const hash = await perceptualHash(await rawImage(pattern).png().toBuffer());

    expect(hash).toMatch(/^[\da-f]{16}$/);
  });

  it('gives the same hash for a re-encoded and resized copy', async () => {
    const original = await rawImage(pattern).png().toBuffer();
    const copy = await sharp(original).resize(180, 180).jpeg({ quality: 70 }).toBuffer();

    expect(await perceptualHash(copy)).toBe(await perceptualHash(original));
  });

  it('gives a different hash for a different image', async () => {
    const first = await perceptualHash(await rawImage(pattern).png().toBuffer());

    const second = await perceptualHash(
      await rawImage((x, y) => (x + y < SIZE ? 220 : 30))
        .png()
        .toBuffer(),
    );

    expect(second).not.toBe(first);
  });

  it('returns null for a flat image', async () => {
    expect(
      await perceptualHash(
        await rawImage(() => 120)
          .png()
          .toBuffer(),
      ),
    ).toBeNull();

    expect(
      await perceptualHash(
        await rawImage((x) => 120 + (x % 3))
          .png()
          .toBuffer(),
      ),
    ).toBeNull();
  });
});
