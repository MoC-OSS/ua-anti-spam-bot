# Proposal

## Why

Three problems with the NSFW part of the logs chat:
- **Hard to read.** Bots and people send the same media again and again, so one image fills the logs chat many times.
- **Media from some chats is not wanted.** The owner does not want media from certain chats in the logs chat. For example, a car-sale chat where the model flags photos of cars.
- **One topic for everything.** All NSFW media share the `Porn` topic, so photos and videos are hard to count.

The model package is also old. nsfwjs 4.4.0 has the same model weights, a 41 MB package instead of 116 MB, ESM entry points and per-model imports.

## What Changes

- **Package.** Upgrade `nsfwjs` from 4.2.1 to 4.4.0 and import only the InceptionV3 model, which every environment uses. Predictions stay the same; a test pins this.
- **Logs-chat dedup.**
  - Each NSFW entry gets a media key:
    - the Telegram `file_unique_id`;
    - a 64-bit perceptual hash (pHash) of the checked image: the photo, or for video media the frame that crossed the threshold.
  - The first entry for a key sends the media and shows the hash.
  - A repeat within 30 days sends a text-only entry. It shows the same hash and a link to the first entry.
  - Keys live in Redis and are written with `SET NX EX`.
  - Flat images (too little detail) get no pHash key.
- **Deny list.** `NSFW_LOGS_TEXT_ONLY_CHAT_IDS`, a comma-separated list of chat ids. For these chats:
  - the bot still deletes the media;
  - the logs chat still gets the deletion notice, with the caption;
  - the notice carries no media and says that the media is hidden because the chat is in the deny list.
- **Topics.**
  - The `Porn` topic gets photos and videos.
  - A new `Porn Other` topic gets stickers, GIFs and video notes.
  - Text-only dedup entries and deny-list entries go to the topic their media type would use.

## Capabilities

### New Capabilities
- `nsfw-logs-chat`: what the logs chat receives for NSFW media: topics per media type, dedup of repeated media, and the text-only deny list.

### Modified Capabilities

## Impact

- **Code:** `src/bot/composers/messages/nsfw-filter.composer.ts` (`saveNsfwMessage`), `src/shared/const/logs.const.ts`, `src/tensor/*`, `src/shared/config/*`, `.env.template`, a new dedup service with Redis keys, `package.json`.
- **Dependencies:** `nsfwjs` 4.4.0, a smaller Docker image. The engines field asks for Node 22.13; the project runs Node 24.
- **Stage and production:**
  - repeated NSFW media no longer fills the logs chat;
  - stickers, GIFs and video notes move to the new `Porn Other` topic, which the owner's account creates in the logs chat;
  - deny-list chats appear as text only once the owner sets the variable.
- **`DISABLE_LOGS_CHAT`:** when set, nothing reaches the logs chat and no dedup keys are written.
- **Web app:** no API change; `ua-anti-spam-bot-fe` needs no change.
- **New environment variable:** `NSFW_LOGS_TEXT_ONLY_CHAT_IDS`, optional, empty by default.
