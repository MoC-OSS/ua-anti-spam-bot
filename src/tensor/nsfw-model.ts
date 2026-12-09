/**
 * @module nsfw-model
 * @description Loads the NSFW model through the per-model nsfwjs imports, so only the chosen weights are read.
 */

import type { ModelName } from 'nsfwjs/core';
import { load } from 'nsfwjs/core';
import { InceptionV3Model } from 'nsfwjs/models/inception_v3';
import { MobileNetV2Model } from 'nsfwjs/models/mobilenet_v2';

export type NsfwModelType = Extract<ModelName, 'InceptionV3' | 'MobileNetV2'>;

/**
 * Loads a bundled NSFW model.
 * @param modelType - InceptionV3 (all deployed environments) or MobileNetV2 (ENV=local)
 * @returns The loaded model
 */
export const loadNsfwModel = (modelType: NsfwModelType) => load(modelType, { modelDefinitions: [InceptionV3Model, MobileNetV2Model] });
