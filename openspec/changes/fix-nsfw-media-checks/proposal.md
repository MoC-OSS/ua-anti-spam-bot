# Proposal

## Why

The NSFW filter misses real cases. Live tests on stage (2026-12-09) showed:
- the bot kept a 2.4 s video note;
- it kept a 1 s insert in a 10 s clip and in a 38 s clip;
- it kept a 200 px photo.

Five faults cause these misses:
- A: a failed delete skips the logs-chat entry.
- B: error reports with an HTML stack trace never reach the logs chat.
- C: Telegram rounds `duration` up, so the last screenshot timestamp falls past the end, and one missing screenshot drops all frames.
- D: one Telegram download timeout aborts the whole check.
- E: only `photo[2]` is checked, so photos with fewer than three sizes pass.

Error logs are also too large. Each handled error carries the whole axios object, about 12 KB, with user text and, for file downloads, the bot token in the URL. On 2026-12-08 this produced 827 MB of logs in 7 hours.

## What Changes

- Photos: check the largest size that does not exceed 1280 px, so every photo is checked.
- Telegram file downloads: add a timeout and one retry. A download failure ends only that media check and logs one compact line.
- Video, animation, video note and video sticker frames come from one ffmpeg pass that does not depend on the `duration` from Telegram:
  - the pass decodes at 8 fps and scales to 299x299;
  - a frame is taken when its 16x16 gray print differs from the last taken frame by at least 0.05 (drift), or when no frame was taken for `max(2 s, duration / 16)`;
  - at most 4 frames per second, at most 32 frames;
  - video stickers are decoded with libvpx-vp9 on a white background.
- Frame order: the thumbnail first, then frames with the largest drift, then the rest from the middle outwards. Frames are classified one by one, and the check stops at the first frame over a threshold.
- The ML backend gets one endpoint that extracts frames and classifies them in one call. Frames no longer travel back to the bot, and the 10-image upload limit of `/image` does not apply.
- Load guards:
  - a verdict cache keyed by `file_unique_id` (Redis, 7 days);
  - the frame budget drops to 16 while the inference queue holds more than 2 requests;
  - one info log line per check with media type, frame count, duration in milliseconds and the verdict.
- The delete and the logs-chat entry are independent. A failed delete still writes the entry and marks the media as not deleted.
- Error reports to the logs chat escape HTML. Handled errors log a compact object with name, message, code, HTTP status, method and a URL without its query and with any bot token masked.
- Backend-unavailable errors are logged at most once per minute, with a count of suppressed repeats.

## Capabilities

### New Capabilities
- `nsfw-media-check`: which media the NSFW filter checks, how it selects and orders frames, how it handles download and backend failures, the delete-then-log behavior and the load guards.
- `error-logging`: the shape of handled-error log lines, secret masking, error reports to the logs chat and repeat suppression.

### Modified Capabilities
- `ml-backend-address`: the list of backend routes the bot calls changes: the new video endpoint replaces the `/parse-video` then `/image` sequence for video media.

## Impact

- Code:
  - `src/bot/middleware/parse-photo.middleware.ts`, `parse-video-frames.middleware.ts`;
  - `src/bot/composers/messages/nsfw-filter.composer.ts`, `src/bot/composers/photos.composer.ts`;
  - `src/shared/video/video.service.ts`, `src/shared/utils/video.util.ts`, `src/shared/utils/error-handler.util.ts`;
  - `src/tensor/nsfw-worker*.ts`, `src/server/index.ts`;
  - new Redis keys for the verdict cache.
- Load (measured on an M3, 1 thread): a clean 60 s video note costs about 5.4 s instead of about 1.9 s today. On average a video sends about 21 frames to the model instead of about 9. Backend CPU averaged 3.5 % of 1 vCPU over 7 days. The verdict cache and the reduced budget under load limit peaks. Fargate timing is measured on stage through the new log line.
- Stage and production:
  - more video media are deleted, including short video notes and short inserts;
  - logs-chat error reports start to arrive;
  - CloudWatch volume for handled errors drops sharply.
- The bot and the backend deploy together. The bot falls back to local inference when the backend is unavailable, so the deploy order does not matter.
- No API change for the web app; `ua-anti-spam-bot-fe` needs no change.
- No new environment variables.
