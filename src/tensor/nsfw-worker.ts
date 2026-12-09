/**
 * @module nsfw-worker
 * @description Worker thread entry point for NSFW image classification.
 *
 * This module runs in a dedicated worker thread so that the synchronous
 * {@link https://js.tensorflow.org/api_node/latest/#node.decodeImage tf.node.decodeImage}
 * call and all subsequent tensor operations are kept off the main event loop.
 *
 * Protocol
 * --------
 * Outgoing (worker → parent):
 *   - `{ type: 'ready' }` — posted once the NSFW model has finished loading.
 *   - `{ type: 'result', id: string, result: NsfwTensorResult }` — response to a predict request.
 *   - `{ type: 'error', id: string, error: string }` — when a predict call throws.
 *
 * Incoming (parent → worker):
 *   - `{ type: 'predictVideo', id: string, buffers: ArrayBuffer[] }` — classify a set of encoded image
 *     buffers (one per video frame). Buffers are received as transferable ArrayBuffers.
 *   - `{ type: 'predictFrames', id: string, buffers: ArrayBuffer[], size: number }` — the same for raw
 *     rgb24 square frames of `size` px.
 */

// @tensorflow/tfjs-node must be imported so it registers the native TF backend.
// nsfwjs depends on @tensorflow/tfjs; having tfjs-node imported in the same
// module ensures the native backend is registered before any model inference.
import { parentPort, workerData } from 'node:worker_threads';

import type { NSFWJS, PredictionType } from 'nsfwjs/core';
import { load } from 'nsfwjs/core';
import { InceptionV3Model } from 'nsfwjs/models/inception_v3';
import { MobileNetV2Model } from 'nsfwjs/models/mobilenet_v2';

import * as tf from '@tensorflow/tfjs-node';

import type { NsfwTensorNegativeResult, NsfwTensorPositiveResult, NsfwTensorResult } from '@app-types/nsfw';

/** Shape of the data passed to this worker when it is created. */
interface NsfwWorkerData {
  /** The NSFW model variant to load: 'InceptionV3' for production, 'MobileNetV2' for local. */
  modelType: 'InceptionV3' | 'MobileNetV2';
}

/** Incoming message shape from the parent thread. */
interface PredictVideoMessage {
  type: 'predictFrames' | 'predictVideo';
  /** Correlation ID used by the parent to match the response to its pending Promise. */
  id: string;
  /** Raw image data for each video frame (transferred as ArrayBuffers for zero-copy IPC). */
  buffers: ArrayBuffer[];
  /** Frame side in pixels, for `predictFrames`. */
  size?: number;
}

const { modelType } = workerData as NsfwWorkerData;

// Enable TensorFlow production mode to skip expensive dtype/shape validation
// and NaN/Infinity checks, reducing per-inference overhead.
// The worker inherits process.env from the parent, so ENV is available.
if (process.env['ENV'] === 'production') {
  tf.enableProdMode();
}

/** Spam probability thresholds per NSFW class (mirrors NsfwTensorService.predictionChecks). */
const PREDICTION_CHECKS = new Map([
  ['Hentai', 0.85],
  ['Porn', 0.85],
  ['Sexy', 0.8],
]);

/** Loaded NSFW model – available after the 'ready' message is posted. */
let nsfwModel: NSFWJS;

/**
 * Finds the highest spam prediction and the first prediction exceeding its class threshold.
 * Mirrors the private `findHighestPrediction` method of {@link NsfwTensorService}.
 * @param predictions - Array of NSFW prediction results to analyze.
 * @returns Object with the highest probability prediction and the first prediction over its spam threshold.
 */
function findHighestPrediction(predictions: PredictionType[]) {
  let highestPrediction!: PredictionType;
  let deletePrediction: PredictionType | undefined;

  for (const currentPrediction of predictions) {
    const spamThreshold = PREDICTION_CHECKS.get(currentPrediction.className);

    if (spamThreshold !== undefined) {
      const isNoHighestYet = !highestPrediction;
      const isHigher = highestPrediction && currentPrediction.probability > highestPrediction.probability;

      if (isNoHighestYet || isHigher) {
        highestPrediction = currentPrediction;
      }

      if (!deletePrediction && currentPrediction.probability > spamThreshold) {
        deletePrediction = currentPrediction;
      }
    }
  }

  return { highestPrediction, deletePrediction };
}

/**
 * Classifies a single image buffer using the loaded NSFW model.
 * @param imageData - Raw image bytes.
 * @returns Array of class predictions.
 */
async function classifySingleFrame(imageData: ArrayBuffer): Promise<PredictionType[]> {
  const buffer = Buffer.from(imageData);
  const tensor3d = tf.node.decodeImage(buffer, 3);

  // @ts-ignore — nsfwjs type mismatch with tfjs tensor type
  const predictions = await nsfwModel.classify(tensor3d);

  tensor3d.dispose();

  return predictions;
}

/**
 * Classifies a single raw rgb24 square frame.
 * @param frameData - Raw frame bytes.
 * @param size - Frame side in pixels.
 * @returns Array of class predictions.
 */
async function classifyRawFrame(frameData: ArrayBuffer, size: number): Promise<PredictionType[]> {
  const tensor3d = tf.tensor3d(new Uint8Array(frameData), [size, size, 3], 'int32');

  // @ts-ignore — nsfwjs type mismatch with tfjs tensor type
  const predictions = await nsfwModel.classify(tensor3d);

  tensor3d.dispose();

  return predictions;
}

/**
 * Classifies video frames sequentially, stopping early on the first frame that
 * exceeds a spam threshold.
 * @param buffers - ArrayBuffers for each video frame.
 * @param classify - Classifier for one frame.
 * @returns Aggregated {@link NsfwTensorResult}.
 */
async function predictVideo(
  buffers: ArrayBuffer[],
  classify: (frameData: ArrayBuffer) => Promise<PredictionType[]> = classifySingleFrame,
): Promise<NsfwTensorResult> {
  const allPredictions: PredictionType[][] = [];
  let highestPrediction!: PredictionType;
  let deletePrediction: PredictionType | undefined;

  for (const imageData of buffers) {
    // eslint-disable-next-line no-await-in-loop
    const framePredictions = await classify(imageData);

    allPredictions.push(framePredictions);

    const combined = highestPrediction ? [highestPrediction, ...framePredictions] : framePredictions;
    const result = findHighestPrediction(combined);

    highestPrediction = result.highestPrediction;
    deletePrediction = result.deletePrediction;

    if (deletePrediction) {
      break;
    }
  }

  if (!deletePrediction) {
    return {
      isSpam: false,
      predictions: allPredictions,
      highestPrediction,
    } as NsfwTensorNegativeResult;
  }

  return {
    isSpam: true,
    predictions: allPredictions,
    deletePrediction,
    deleteRank: PREDICTION_CHECKS.get(deletePrediction.className),
  } as NsfwTensorPositiveResult;
}

// ─── Bootstrap ───────────────────────────────────────────────────────────────

if (!parentPort) {
  throw new Error('nsfw-worker.ts must be run as a worker thread');
}

const port = parentPort;

port.on('message', (message: PredictVideoMessage) => {
  if (message.type !== 'predictVideo' && message.type !== 'predictFrames') {
    return;
  }

  const { id, buffers, size = 0 } = message;
  const classify = message.type === 'predictFrames' ? (frameData: ArrayBuffer) => classifyRawFrame(frameData, size) : classifySingleFrame;

  predictVideo(buffers, classify)
    .then((result) => port.postMessage({ type: 'result', id, result }))
    .catch((error: unknown) => {
      const errorMessage = error instanceof Error ? error.message : String(error);

      port.postMessage({ type: 'error', id, error: errorMessage });
    });
});

// Load the NSFW model then signal readiness to the parent thread.
// Same as loadNsfwModel in nsfw-model.ts. An extensionless relative import failed to resolve in the worker thread (ERR_MODULE_NOT_FOUND), so it imports packages only.
load(modelType, { modelDefinitions: [InceptionV3Model, MobileNetV2Model] })
  .then((model) => {
    nsfwModel = model;
    port.postMessage({ type: 'ready' });
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);

    port.postMessage({ type: 'init-error', error: message });
    process.exit(1);
  });
