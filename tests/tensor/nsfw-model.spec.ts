import type { NSFWJS } from 'nsfwjs/core';

import type { NsfwModelType } from '@tensor/nsfw-model';
import { loadNsfwModel } from '@tensor/nsfw-model';
import * as tf from '@tensorflow/tfjs-node';

import { FIXTURE_SIZE, fixtureImages } from '@test-helpers/nsfw-fixture-images';

import recorded from '../fixtures/nsfwjs-4.2.1-predictions.json';

const TOLERANCE = 1e-4;

describe.each(['InceptionV3', 'MobileNetV2'] as NsfwModelType[])('nsfw model %s', (modelType) => {
  let model: NSFWJS;

  beforeAll(async () => {
    model = await loadNsfwModel(modelType);
  }, 120_000);

  afterAll(() => {
    model.dispose();
  });

  it.each(Object.keys(fixtureImages))('matches the nsfwjs 4.2.1 predictions for %s', async (name) => {
    const tensor = tf.tensor3d(fixtureImages[name], [FIXTURE_SIZE, FIXTURE_SIZE, 3], 'int32');
    const predictions = await model.classify(tensor, 5);
    const expected = (recorded[modelType] as Record<string, Record<string, number>>)[name];

    tensor.dispose();

    expect(predictions).toHaveLength(5);

    predictions.forEach(({ className, probability }) => {
      expect(Math.abs(probability - expected[className])).toBeLessThan(TOLERANCE);
    });
  });
});
