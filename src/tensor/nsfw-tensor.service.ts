/**
 * @module nsfw-tensor.service
 * @description NSFW image classification service powered by NSFWJS (TensorFlow.js).
 * Classifies images as Hentai, Porn, Sexy, or safe content.
 */

import type { NSFWJS, PredictionType } from 'nsfwjs/core';

import { environmentConfig } from '@shared/config';

import * as tf from '@tensorflow/tfjs-node';

import type { NsfwPredictor, NsfwTensorNegativeResult, NsfwTensorPositiveResult, NsfwTensorResult } from '@app-types/nsfw';

import { logger } from '@utils/logger.util';

import { loadNsfwModel } from './nsfw-model';

export class NsfwTensorService implements NsfwPredictor {
  model!: NSFWJS;

  private inFlight = 0;

  readonly predictionChecks = new Map<PredictionType['className'], number>([
    ['Hentai', 0.85],
    ['Porn', 0.85],
    ['Sexy', 0.8],
  ]);

  /** Loads the NSFW model: InceptionV3, or MobileNetV2 for ENV=local. */
  async load() {
    // For local development, we use the smaller MobileNetV2 model to speed up loading and inference. In production, we use the more accurate InceptionV3 model.
    this.model = await loadNsfwModel(environmentConfig.ENV === 'local' ? 'MobileNetV2' : 'InceptionV3');
  }

  /**
   * Decodes an image buffer into a 3D tensor, runs NSFW classification, and disposes the tensor.
   * @param image - Raw image buffer to classify.
   * @returns An array of prediction results sorted by probability.
   */
  async classify(image: Buffer): Promise<PredictionType[]> {
    const tensor3d = tf.node.decodeImage(image, 3);

    // @ts-ignore
    const predictions = await this.model.classify(tensor3d);

    tensor3d.dispose(); // Tensor memory must be managed explicitly (it is not sufficient to let a tf.Tensor go out of scope for its memory to be released).

    return predictions;
  }

  /**
   * Classifies one raw rgb24 square frame.
   * @param frame - Raw rgb24 bytes
   * @param size - Frame side in pixels
   * @returns An array of prediction results sorted by probability.
   */
  async classifyRaw(frame: Buffer, size: number): Promise<PredictionType[]> {
    const tensor3d = tf.tensor3d(new Uint8Array(frame.buffer, frame.byteOffset, frame.byteLength), [size, size, 3], 'int32');

    // @ts-ignore
    const predictions = await this.model.classify(tensor3d);

    tensor3d.dispose();

    return predictions;
  }

  /**
   * Inference requests that have not finished yet.
   * @returns The number of running predictions
   */
  pendingCount(): number {
    return this.inFlight;
  }

  /**
   * Classifies video frames one at a time and stops as soon as a frame exceeds
   * the spam threshold, avoiding unnecessary inference on remaining frames.
   *
   * Implemented as tail recursion to satisfy both `no-await-in-loop` (no loop
   * construct used) and `unicorn/no-array-reduce` (no reduce used).
   * @param imageArray - Array of image buffers (one per video frame).
   * @param classify - Classifier for one buffer
   * @returns A promise resolving to prediction arrays for every frame that was checked.
   */
  classifyVideo(imageArray: Buffer[], classify = (image: Buffer) => this.classify(image)): Promise<PredictionType[][]> {
    const classifySequentially = async (remaining: Buffer[], accumulated: PredictionType[][]): Promise<PredictionType[][]> => {
      const [current, ...rest] = remaining;

      if (!current) {
        return accumulated;
      }

      const predictions = await classify(current);
      const updated = [...accumulated, predictions];

      if (this.findHighestPrediction(predictions).deletePrediction) {
        return updated;
      }

      return classifySequentially(rest, updated);
    };

    return classifySequentially(imageArray, []);
  }

  /**
   * Classifies a single image and returns a spam/safe verdict with the highest prediction.
   * @param image - Raw image buffer to classify.
   * @returns Prediction result for the image frame.
   */
  async predict(image: Buffer): Promise<NsfwTensorResult> {
    const predictions = await this.classify(image);

    const { deletePrediction, highestPrediction } = this.findHighestPrediction(predictions);

    if (!deletePrediction) {
      return {
        isSpam: false,
        predictions,
        highestPrediction,
      } as NsfwTensorNegativeResult;
    }

    return {
      isSpam: true,
      predictions,
      deletePrediction,
      deleteRank: this.predictionChecks.get(deletePrediction.className),
    } as NsfwTensorPositiveResult;
  }

  /**
   * Classifies an array of video frames and returns a combined spam/safe verdict.
   * Stops early if any frame exceeds the spam threshold.
   * @param imageArray - Array of image buffers representing video frames.
   * @returns Aggregated prediction result across all frames.
   */
  predictVideo(imageArray: Buffer[]): Promise<NsfwTensorResult> {
    return this.predictSequence(imageArray, (image) => this.classify(image));
  }

  /**
   * Classifies raw rgb24 frames and returns a combined verdict. Stops early on the first frame over a threshold.
   * @param frames - Raw rgb24 square frames in check order
   * @param size - Frame side in pixels
   * @returns Aggregated prediction result across the checked frames.
   */
  predictFrames(frames: Buffer[], size: number): Promise<NsfwTensorResult> {
    return this.predictSequence(frames, (frame) => this.classifyRaw(frame, size));
  }

  private async predictSequence(buffers: Buffer[], classify: (buffer: Buffer) => Promise<PredictionType[]>): Promise<NsfwTensorResult> {
    this.inFlight += 1;

    try {
      return this.combine(await this.classifyVideo(buffers, classify));
    } finally {
      this.inFlight -= 1;
    }
  }

  private combine(framesPredictions: PredictionType[][]): NsfwTensorResult {
    let highestPrediction!: PredictionType;
    let deletePrediction: PredictionType | undefined;

    framesPredictions.some((predictions) => {
      const predictionResult = this.findHighestPrediction([highestPrediction, ...predictions].filter(Boolean));

      deletePrediction = predictionResult.deletePrediction;
      highestPrediction = predictionResult.highestPrediction;

      return !!deletePrediction;
    });

    if (!deletePrediction) {
      return {
        isSpam: false,
        predictions: framesPredictions,
        highestPrediction,
      } as NsfwTensorNegativeResult;
    }

    return {
      isSpam: true,
      predictions: framesPredictions,
      deletePrediction,
      deleteRank: this.predictionChecks.get(deletePrediction.className),
    } as NsfwTensorPositiveResult;
  }

  /**
   * Finds the highest NSFW prediction and the first prediction that exceeds the class threshold.
   * @param predictions - Array of NSFW prediction results to analyze.
   * @returns An object containing the highest prediction and the first prediction exceeding its threshold.
   */
  private findHighestPrediction(predictions: PredictionType[]) {
    let highestPrediction!: PredictionType;

    const deletePrediction = predictions.find((currentPrediction) => {
      const spamThreshold = this.predictionChecks.get(currentPrediction.className);

      if (!spamThreshold) {
        return false;
      }

      const isNoHighestPredictionYet = !highestPrediction;
      const isMoreHighPrediction = highestPrediction && currentPrediction.probability > highestPrediction.probability;

      if (isNoHighestPredictionYet || isMoreHighPrediction) {
        highestPrediction = currentPrediction;
      }

      return currentPrediction.probability > spamThreshold;
    });

    return { highestPrediction, deletePrediction };
  }
}

/**
 * Creates and initializes an {@link NsfwTensorService} instance.
 * Skips model loading during unit tests.
 * @returns A fully initialized NsfwTensorService instance.
 */
export const initNsfwTensor = async () => {
  const tensorService = new NsfwTensorService();

  if (!environmentConfig.UNIT_TESTING) {
    logger.info('Loading NSFW tensor model...');
    const start = Date.now();

    await tensorService.load();
    logger.info(`NSFW tensor model loaded in ${((Date.now() - start) / 1000).toFixed(2)}s.`);
  }

  return tensorService;
};
