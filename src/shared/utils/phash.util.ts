/**
 * @module phash.util
 * @description 64-bit perceptual hash (pHash) of an encoded image.
 */

import sharp from 'sharp';

const SIDE = 32;
const BLOCK = 8;

/** Images with a lower 32x32 grey standard deviation are too flat to hash. */
export const FLAT_STDDEV_LIMIT = 8;

const COSINES = Array.from({ length: BLOCK }, (_, frequency) =>
  Float64Array.from({ length: SIDE }, (_unused, position) => Math.cos((Math.PI / SIDE) * (position + 0.5) * frequency)),
);

/**
 * Standard deviation of grey values.
 * @param grey - Grey pixels
 * @returns The standard deviation
 */
const standardDeviation = (grey: Uint8Array): number => {
  const mean = grey.reduce((sum, value) => sum + value, 0) / grey.length;
  const variance = grey.reduce((sum, value) => sum + (value - mean) ** 2, 0) / grey.length;

  return Math.sqrt(variance);
};

/**
 * Top-left 8x8 block of the 2-D DCT-II of a 32x32 grey image, row by row.
 * @param grey - 32x32 grey pixels
 * @returns 64 coefficients, DC first
 */
const lowFrequencies = (grey: Uint8Array): number[] => {
  const rows = Array.from({ length: SIDE }, (_, y) =>
    Array.from({ length: BLOCK }, (_unused, kx) =>
      grey.subarray(y * SIDE, y * SIDE + SIDE).reduce((sum, value, x) => sum + value * COSINES[kx][x], 0),
    ),
  );

  return Array.from({ length: BLOCK * BLOCK }, (_, index) => {
    const ky = Math.floor(index / BLOCK);
    const kx = index % BLOCK;

    return rows.reduce((sum, row, y) => sum + row[kx] * COSINES[ky][y], 0);
  });
};

/**
 * pHash: 32x32 grey, DCT, top-left 8x8 compared with the median of its 63 coefficients without DC.
 * @param image - Encoded image (JPEG, PNG, WebP)
 * @returns 16 hex characters, or null for a flat image
 */
export async function perceptualHash(image: Buffer): Promise<string | null> {
  const grey = new Uint8Array(await sharp(image).removeAlpha().greyscale().resize(SIDE, SIDE, { fit: 'fill' }).raw().toBuffer());

  if (standardDeviation(grey) < FLAT_STDDEV_LIMIT) {
    return null;
  }

  const coefficients = lowFrequencies(grey);
  const sorted = coefficients.slice(1).toSorted((left, right) => left - right);
  const median = sorted[Math.floor(sorted.length / 2)];
  const bytes = Buffer.alloc(BLOCK);

  coefficients.forEach((value, index) => {
    if (value > median) {
      bytes[Math.floor(index / BLOCK)] |= 0x80 >> (index % BLOCK);
    }
  });

  return bytes.toString('hex');
}
