# Tasks

## 1. Error logging

- [x] 1.1 Add `maskSecrets` and `compactError` in `src/shared/utils/compact-error.util.ts`; verify `tests/shared/utils/compact-error.util.spec.ts` covers axios, grammY and plain errors, query stripping, token masking and the absence of `config` and `data`
- [x] 1.2 Log `{ reason, ...compactError }` in `handleError` and `globalErrorHandler`, limit `API_DOWN` to one line per 60 s with a `suppressed` count; verify `tests/shared/utils/error-handler.util.spec.ts` covers the line shape and the repeat limit
- [x] 1.3 Escape and mask the message and stack in the `wrapperErrorHandler` report; verify a test with `<anonymous>` in the stack expects `&lt;anonymous&gt;`

## 2. Downloads and photo size

- [x] 2.1 Add `downloadTelegramFile` (15 s timeout, one retry, one compact warn line, `null` on failure) in `src/shared/utils/telegram-file.util.ts`; verify `tests/shared/utils/telegram-file.util.spec.ts` covers success, retry success, double failure and a missing file path
- [x] 2.2 Add `selectPhotoSize` and use it and `downloadTelegramFile` in `parse-photo.middleware.ts`; use `downloadTelegramFile` in `video.util.ts`; verify the middleware and utility specs cover one-size photos, the 1280 px limit and a failed download

## 3. Frame pipeline

- [x] 3.1 Add the pure `FrameSelector`, gray print, pruning and ordering in `src/shared/video/frame-selection.ts`; verify `tests/shared/video/frame-selection.spec.ts` covers the first frame, the 0.25 s gap, drift takes, forced takes, online pruning to at most 40 frames, budget pruning by priority and the check order
- [x] 3.2 Add `VideoService.selectFrames` (ffprobe for duration and codec, one streamed ffmpeg pass, VP9 white background, partial results on decode errors) and rebuild `extractFrames` on it for `/parse-video`; verify `tests/shared/video/video-frames.int.spec.ts` runs the real ffmpeg on generated 2.4 s and 1 s clips and gets frames, and update `video.service.spec.ts`
- [x] 3.3 Add `predictFrames` (raw RGB frames) and `pendingCount` to `NsfwPredictor`, `NsfwTensorService` and the worker service and worker; verify `tests/tensor/nsfw-worker-service.spec.ts` covers the new message and the pending count
- [x] 3.4 Add `checkVideo` in `src/shared/video/video-check.service.ts` (budget 32, or 16 with more than 2 pending requests; ordered frames; result, frames and ms); verify `tests/shared/video/video-check.service.spec.ts` covers the budget under load and an empty selection

## 4. Backend endpoint

- [x] 4.1 Add `POST /video-check` to `src/server/index.ts` and its types to `@app-types/express`; keep `/parse-video` and `/image`; verify `tsc --noEmit` passes

## 5. Bot filter

- [x] 5.1 Add the verdict cache (`nsfw:verdict:<file_unique_id>`, 7 days, errors count as a miss) in `src/services/nsfw-verdict-cache.service.ts`; verify `tests/services/nsfw-verdict-cache.service.spec.ts` covers hit, miss, write with TTL and Redis errors
- [x] 5.2 Make delete and logs-chat entry independent and add the "not deleted" line; verify `nsfw-filter.composer.spec.ts` covers a failing delete that still logs and sends no notice
- [x] 5.3 Add `nsfwVideoFilterComposer` (skip after an NSFW thumbnail, cache, download, `/video-check` with local fallback, one info line per check) and register it in `photos.composer.ts` in place of `parseVideoFrames`; remove `parse-video-frames.middleware.ts`; verify `nsfw-filter.composer.spec.ts` covers server, fallback, cache hit, failed download and the log line

## 6. Limits and cache completeness

- [x] 6.1 Run ffprobe (10 s) and ffmpeg (45 s) through `runProcess` (deadline, abort signal, stderr tail) and strip the temp path from the `FFMPEG_DECODE` warning; verify `tests/shared/video/run-process.spec.ts` and the real-ffmpeg spec
- [x] 6.2 Move `/video-check` into `src/server/video-check.router.ts` with a 20 MB upload limit, at most 2 checks in flight (503 beyond) and abort on client disconnect; verify `tests/server/video-check.router.spec.ts`
- [x] 6.3 Return `complete` from the selection and the check; cache clean verdicts only when complete with the full budget, use key `nsfw:verdict:v1:`, set the bot timeout to 90 s and log a failed local check once; verify `nsfw-filter.composer.spec.ts`, `video-check.service.spec.ts` and `nsfw-verdict-cache.service.spec.ts`
- [x] 6.4 Send a video without a thumbnail to the frame check; verify `parse-photo.middleware.spec.ts`

## 7. Verification

- [x] 7.1 Run `npm run lint` (ESLint, `tsc`, tests) and `openspec validate fix-nsfw-media-checks --strict`, and verify both pass
