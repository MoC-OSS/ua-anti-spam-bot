# Design

## Context

See `proposal.md` for the faults and the measured load. The current flow for video media:

1. `parsePhoto` downloads the thumbnail; the NSFW filter checks it (pass 1).
2. `parseVideoFrames` downloads the video and gets PNG screenshots from the backend (`/parse-video`) or from the local `videoService`.
3. The NSFW filter uploads the screenshots to `/image` (at most 10 files) or classifies them locally (pass 2).

The backend (`src/server/index.ts`) runs `NsfwTensorService` in its main thread. The bot runs `NsfwWorkerService` (one worker thread). Both classify frames one by one and stop at the first frame over a threshold. Production runs with `USE_SERVER=true`; the bot falls back to local work when a backend call fails.

## Goals / Non-Goals

**Goals:**
- One frame pipeline, shared by the backend and the bot fallback.
- Bounded memory and CPU per check, and fewer repeated checks.
- Compact, secret-free error logs.

**Non-Goals:**
- No model, threshold or logs-chat topic change (planned in `upgrade-nsfw-model-and-logs`).
- No parallel or batched inference: on 1 vCPU it gives no gain.
- No change to the web-app API.

## Decisions

### D1. Streamed single-pass decode with online drift selection
`VideoService.selectFrames` writes the upload to a temp file, reads duration and codec with ffprobe (10 s deadline; on expiry the child is killed and duration and codec stay unknown), and spawns ffmpeg once (45 s deadline):
`-threads 1 [-c:v libvpx-vp9] -i <file> -an -vf fps=8,scale=299:299:flags=bilinear -pix_fmt rgb24 -f rawvideo pipe:1`.
For VP9 (video stickers) the filter starts with `format=rgba,split[a][b];[a]drawbox=c=white:t=fill[bg];[bg][b]overlay=format=auto,format=rgb24,`, so transparent pixels become white.

Both children run through `runProcess`, which kills the child at the deadline or when an abort signal fires and never rejects. The selection reports `complete` when ffmpeg exited 0 without a timeout, an abort or any stderr output (decode error). The `FFMPEG_DECODE` warning replaces the temp path and file name in stderr with `<input>`.

A pure `FrameSelector` gets each raw frame with its time (`index / 8`). It computes a 16x16 gray print (every second pixel) and applies the drift rule from the spec. It copies only the frames it takes and prunes to 32 when it holds more than 40 (same rule as D4), so memory stays below about 11 MB per check. The ffprobe duration only sets the forced gap `max(2 s, duration / 16)`; without it the gap is 2 s. The frame order uses the duration measured from decoded frames. Telegram's `duration` is not used.

Alternatives: a fixed fps grid (misses short inserts, E-007), ffmpeg scene detection (misses fades and slow changes, E-007), two passes (double decode cost).

### D2. Raw frames go straight to the model
Frames stay raw RGB 299x299. `NsfwPredictor.predictFrames(frames, size)` builds the tensor with `tf.tensor3d` and skips PNG/JPEG encoding and decoding. The worker gets a `predictFrames` message with transferable buffers. `predictVideo` (encoded images) stays for photos, thumbnails and `/image`.

### D3. One backend call per video check
`POST /video-check` (multipart field `video`) runs selection, ordering and inference, and returns:

```json
{ "result": NsfwTensorResult, "frames": 12, "ms": 2140, "complete": true, "time": 2140.3, "expressStartTime": "..." }
```

Limits on the route (`src/server/video-check.router.ts`):
- multer `fileSize` limit of 20 MB (`MAX_VIDEO_SIZE`, the Bot API download limit);
- at most 2 checks in flight; a third request gets `503` at once. A queue would hold uploads in memory and add waiting time on top of the 45 s decode cap; a 503 lets the bot start its local check at once and keeps backend memory bounded. The bot logs it as `API_DOWN` (rate-limited) and falls back;
- when the client disconnects before the answer (`response` closes unfinished), the abort signal kills ffmpeg and inference is skipped.

`result` has the shape of the `/image` result, so the bot handles both in one way. `/parse-video` keeps its response shape (`{ screenshots, time, expressStartTime }`) but builds the screenshots with the new selection (at most 10, JPEG) for a bot of the previous release during a deploy. `/image` is unchanged.

The bot calls `/video-check` with a 90 s timeout when `USE_SERVER` is on, longer than the backend decode cap (45 s) plus inference, so the bot does not give up while the backend is still inside its budget. On any error it logs `API_DOWN` and runs the same check locally (`checkVideo` with the worker predictor). A failed local check is logged once (`NSFW_VIDEO_CHECK`, compact) and the handler chain continues.

### D4. Check order and budget
`checkVideo` (in `src/shared/video/video-check.service.ts`) asks the predictor for its pending request count after the decode. With more than 2 pending requests the budget is 16 frames, else 32. The selector prunes to the budget like this: the first frame is always kept; the drift frames with the largest drift get half of the remaining room (rounded up); forced frames spread evenly in time fill the rest; room that one kind cannot use goes to the other kind. `checkVideo` reports `complete` only when the selection was complete and used the full budget (32). The order for inference: drift frames by drift descending, then forced frames (the first frame included) by distance from the middle of the clip. The thumbnail pass (pass 1) runs before, as it does now.

### D5. Verdict cache in Redis
Key `nsfw:verdict:v1:<file_unique_id>` (the version segment lets a later model or rule change start a fresh cache), value `{ isSpam, className, probability, deleteRank? }`, `EX` 7 days, through the shared Redis client of the bot. Read before the video download. An NSFW verdict is always written. A clean verdict is written only when the check reports `complete: true`; a backend answer without the field counts as incomplete. A Redis error counts as a miss and does not stop the check. Session key patterns (`^-?\d+$`, `^-?\d+:-?\d+$`) never match these keys. Only video media use the cache: a photo check is one frame.

### D6. Composer split
`getNsfwFilterComposer` returns `nsfwFilterComposer` (photo, sticker and thumbnail check) and `nsfwVideoFilterComposer` (download, cache, video check). `photos.composer.ts` registers the second one in place of `parseVideoFrames` + the second filter run, behind the same `disableNsfwFilter` setting, so a chat with the filter off no longer downloads videos. The video pass skips a message whose thumbnail was already found NSFW, also when its delete failed. `parse-video-frames.middleware.ts` is removed. The creator-only frame gallery (`logParsedPhotosMiddleware`) gets no frames for video any more, because frames stay on the backend.

### D7. Delete and log are independent
`deleteMessage` runs in its own try/catch; the logs-chat entry is written in any case, with the line `The message was not deleted` when the delete failed. The user notice is sent only after a successful delete. Logs-chat texts are English constants in `src/bot/messages/logs.message.ts` (not Fluent), so the new text goes there.

### D8. Compact errors and masking
`src/shared/utils/compact-error.util.ts`:
- `maskSecrets(text)` replaces `bot<digits>:<token>` with `bot<masked>`.
- `compactError(error)` returns `{ name, message, code, status, method, url }`: `url` without its query and masked, `message` masked and cut to 500 characters. It reads axios fields (`config.method`, `config.url`, `response.status`) and grammY fields (`error_code`, `method`) and never copies `config`, `request`, `response.data` or headers.

`handleError` logs `{ reason, ...compactError(error) }`. For `API_DOWN` it logs at most once per 60 s and adds `suppressed: <count>` to the next line. `globalErrorHandler` uses `compactError` too. `wrapperErrorHandler` escapes HTML in the message and stack (`escape-html`) and masks them before it sends the report.

### D9. Downloads
`downloadTelegramFile(api, fileId)` in `src/shared/utils/telegram-file.util.ts` resolves the file path, then downloads with a 15 s timeout and one retry. On a final failure it logs one warn line `{ reason: 'TELEGRAM_DOWNLOAD', ...compactError }` and returns `null`. The caller skips only that media check.

### D10. Photo size
`selectPhotoSize(sizes)` returns the largest `PhotoSize` with both sides at most 1280 px, else the smallest one.

## Risks / Trade-offs

- [More frames reach the model, more CPU] → verdict cache, budget 16 under load, early stop; the per-check log line shows frames and ms on Fargate.
- [More cartoon false positives with more frames (E-007)] → accepted by the owner; follow-up research in the next change.
- [libvpx-vp9 missing in an ffmpeg build] → the decode fails, the check returns no frames and logs; the thumbnail pass still ran.
- [Old bot and new backend during a deploy] → `/parse-video` and `/image` stay; new bot and old backend → `/video-check` returns 404, the bot falls back to local work.
- [Budget 16 on a long clip drops half of the frames] → the split keeps both the strongest changes and an even time spread; such checks are not cached as clean.
- [503 under bursts moves work to the bot] → the bot worker has its own budget guard; the fallback keeps checks running instead of queueing them on the backend.

## Migration Plan

Deploy the bot and the backend together (one image). No data migration; cache keys expire in 7 days. Rollback: redeploy the previous image; the stale `nsfw:verdict:*` keys are ignored by the old code.
