# Tasks

## 1. nsfwjs 4.4.0

- [x] 1.1 Record InceptionV3 predictions for fixed test images on 4.2.1 in a test fixture
- [x] 1.2 Upgrade `nsfwjs` to 4.4.0 and load only InceptionV3 through its per-model import in `src/tensor/*`
- [x] 1.3 Test that predictions match the fixture and that the worker starts

## 2. Topics

- [x] 2.1 Add `PORN_OTHER: 2807123` to `LOGS_CHAT_THREAD_IDS` and the topic to `create-logs-chat.composer.ts`
- [x] 2.2 Route stickers, video stickers, animations and video notes to `PORN_OTHER`; photos and videos to `PORN`

## 3. Dedup

- [x] 3.1 pHash helper (sharp 32x32 gray, DCT, 64-bit hex) with the flat-image guard, with unit tests
- [x] 3.2 Dedup service: Redis keys `nsfw:log:fu:*` and `nsfw:log:ph:*`, `SET NX EX` 30 days, value = first entry link, release on send failure, fail open
- [x] 3.3 `saveNsfwMessage`: first entry posts media with the hash; repeat posts a text entry with hash and link
- [x] 3.4 Tests: first, repeat by file id, repeat by hash, flat image, Redis error, `DISABLE_LOGS_CHAT`

## 4. Deny list

- [x] 4.1 `NSFW_LOGS_TEXT_ONLY_CHAT_IDS` in `env.schema.ts` and `.env.template`
- [x] 4.2 Text-only entry with caption and deny-list note, no dedup keys; tests

## 5. Verification

- [x] 5.1 `npm run lint` passes
- [ ] 5.2 Stage: send the same NSFW photo twice and from a second upload; check one media post and text repeats with a link; check that a video note lands in `Porn Other`
