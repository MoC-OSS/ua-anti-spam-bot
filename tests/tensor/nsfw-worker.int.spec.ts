/**
 * Starts the real NSFW worker thread (`src/tensor/nsfw-worker.ts`) and classifies one fixture image.
 */
import { environmentConfig } from '@shared/config';

import { NsfwWorkerService } from '@tensor/nsfw-worker-service';

import { FIXTURE_SIZE, fixtureImages } from '@test-helpers/nsfw-fixture-images';

import recorded from '../fixtures/nsfwjs-4.2.1-predictions.json';

describe('NSFW worker thread', () => {
  it('starts and classifies a raw frame like the recorded model', async () => {
    const service = await NsfwWorkerService.create();
    const expected: Record<string, number> = environmentConfig.ENV === 'local' ? recorded.MobileNetV2.skin : recorded.InceptionV3.skin;

    try {
      const result = await service.predictFrames([Buffer.from(fixtureImages['skin'])], FIXTURE_SIZE);
      const [top] = (result.predictions as { className: string; probability: number }[][])[0];

      expect(result.isSpam).toBe(false);
      expect(top.probability).toBeCloseTo(expected[top.className], 4);
    } finally {
      await service.terminate();
    }
  }, 120_000);
});
