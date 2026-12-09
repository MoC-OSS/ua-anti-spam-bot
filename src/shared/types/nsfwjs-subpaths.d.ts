// `moduleResolution: node` ignores package `exports`; these map the nsfwjs subpaths to their types.
declare module 'nsfwjs/core' {
  import type * as core from 'nsfwjs/dist/esm/core';

  export type ModelName = core.ModelName;

  export type NSFWJS = core.NSFWJS;

  export type PredictionType = core.PredictionType;

  export const load: typeof core.load;
}

declare module 'nsfwjs/models/inception_v3' {
  import type { ModelDefinition } from 'nsfwjs/dist/esm/core';

  const inceptionV3Model: ModelDefinition;

  export { inceptionV3Model as InceptionV3Model };
}

declare module 'nsfwjs/models/mobilenet_v2' {
  import type { ModelDefinition } from 'nsfwjs/dist/esm/core';

  const mobileNetV2Model: ModelDefinition;

  export { mobileNetV2Model as MobileNetV2Model };
}
