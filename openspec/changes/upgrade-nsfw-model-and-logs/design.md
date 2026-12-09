# Design

## Context

- **Where NSFW entries come from.** `saveNsfwMessage` in `src/bot/composers/messages/nsfw-filter.composer.ts` writes every NSFW logs-chat entry into `LOGS_CHAT_THREAD_IDS.PORN` (36).
- **What it sends per media type:**

  | Media | What goes to the logs chat |
  |---|---|
  | photo | `sendPhoto` |
  | sticker | `sendSticker` and a reply text |
  | animation, video | `sendVideo` |
  | video note | `sendVideoNote` and a reply text |

- **What the filter keeps.** The checked image lives in `context.state.photo`. For video media this is the thumbnail. The frames stay where they were checked: the backend answers `/video-check` with the verdict only, without pixels.
- **The logs chat.** One forum serves stage and production. The owner's account created the topic `Porn Other` there: thread id 2807123.
- **Earlier measurements:**
  - nsfwjs 4.2.1 and 4.4.0 ship identical weights, and InceptionV3 predictions match to 6 decimals (E-001).
  - pHash64 matched exactly for 69 % of re-encoded pairs overall and for 85.6 % of natural photos. It had 0 false matches; the closest different image was 16 bits away (E-004).

## Goals / Non-Goals

**Goals:**
- One logs-chat media post per distinct NSFW media within 30 days. Repeats become text entries that link to the first post.
- Media from chats on the deny list never reaches the logs chat.
- Photos and videos stay in `Porn`. Stickers, GIFs and video notes go to `Porn Other`.
- nsfwjs 4.4.0 with only the InceptionV3 model bundled into the import graph.

**Non-Goals:**
- Near-duplicate matching (Hamming distance). Only an exact pHash match counts.
- Dedup of deletion notices in the source chat. Users still see the bot's notice every time.
- Managing the deny list from the web app or chat commands. The list is env only.

## Decisions

1. **Dedup key.** Two keys per entry, checked in order:
   - `nsfw:log:fu:<file_unique_id>`;
   - `nsfw:log:ph:<pHash hex>`.

   Either hit means the media is a repeat. A first post claims both keys with `SET NX EX 2592000` (30 days) and the value `pending:<claim id>` (a random UUID per claim). After the media message is sent, the claim replaces its own pending values with the logs-chat message link (`https://t.me/c/<internal id>/<thread>/<message id>`). Confirm and release are Lua compare-and-set / compare-and-delete scripts, so a claim never overwrites or deletes a key that another claim owns. The pHash comes from the image the bot holds: the photo, the sticker image, or for video media the thumbnail. The frame that crossed the threshold is not used: on production it exists only on the backend, and adding pixels to the `/video-check` response would grow every answer for a logs-only feature. A video without a thumbnail gets only the `file_unique_id` key. The `file_unique_id` is the one of the checked photo size, the sticker, or the video, animation or video-note file.
   - *Alternative:* sha256 of the bytes. Rejected: Telegram clients re-encode, so sha256 matched only 0.1 % of pairs (E-004).
2. **pHash.**
   - Steps: 32x32 grayscale via `sharp` (alpha removed, `fit: fill`), then a 2-D DCT-II, then the top-left 8x8 block. Each of the 64 coefficients is compared with the median of the 63 coefficients without DC; bits are packed row by row, most significant bit first, into 16 hex characters. Pure TypeScript, no new dependency (`src/shared/utils/phash.util.ts`).
   - Flat-image guard: an image whose 32x32 grayscale standard deviation is below 8 gets no pHash key. Flat images collide too easily.
   - Speed: 2–8 ms per image (E-004).
3. **Race and ownership.**
   - The claim takes the `file_unique_id` key first, then the hash key. A second update for the same media that arrives meanwhile sees a key and sends text. The text entry links to the first post once it is known, or names only the hash while the first post is still in flight.
   - Hash hit for a new `file_unique_id`: if the first entry is already confirmed, this claim's file key is set to the first link; if it is still pending, this claim deletes its own file key. A later copy of the same image finds the hash key either way.
   - A Redis error during the claim returns a first-entry claim with the keys it owns so far; the caller confirms or releases them like any claim, so no pending key is left without an owner.
   - If the media send fails, the claim releases its keys, so the next copy posts media.
   - For stickers and video notes the keys are confirmed as soon as the sticker or note is sent. The text reply follows; if it fails, one compact warning is logged and the keys stay.
4. **Deny list.** `NSFW_LOGS_TEXT_ONLY_CHAT_IDS`:
   - parsed in `env.schema.ts` as a comma-separated list of integers;
   - empty by default;
   - documented in `.env.template`.

   A chat in the list gets a text entry with the usual fields (prediction, user, chat, caption) and a line saying the media is hidden because the chat is in the deny list. No dedup keys are written for these chats, so the same media from another chat still posts once.
5. **Topics.**
   - `LOGS_CHAT_THREAD_IDS` gains `PORN_OTHER: 2807123`.
   - Routing: photos and videos go to `PORN`; stickers, video stickers, animations and video notes go to `PORN_OTHER`.
   - `create-logs-chat.composer.ts` gains the topic, so a newly created logs chat matches.
6. **Text-entry format.** One builder makes the entry for every media type: `Looks like nsfw <type> by <preview|frame>[ from <set> sticker-pack] (<p>%) from <class> by user <user>:`, the chat, the caption (HTML-escaped, at most 500 characters) and, after a failed delete, the not-deleted line. A first entry adds `media hash <code><hex></code>`. A repeat is a text message with `media hash <code><hex></code>` and `first: <link>` (each line only when known). A deny-list entry ends with `Media hidden: this chat is in the NSFW logs deny list`. The hash is printed in `<code>` so that search in the logs chat finds every entry of one image. The link points to the media message (for stickers and video notes, the sticker or note itself). The chat title, the user name and the invite link are HTML-escaped before they enter the entry. Video media without a thumbnail have no `meta`; the entry then uses the video, animation or video-note file.
7. **nsfwjs 4.4.0.**
   - `load` comes from `nsfwjs/core` with `modelDefinitions: [InceptionV3Model, MobileNetV2Model]` from `nsfwjs/models/inception_v3` and `nsfwjs/models/mobilenet_v2`. The definitions load weights lazily, so only the chosen model is read. `MobileNetV2` stays for `ENV=local`.
   - The project resolves types with `moduleResolution: node`, which ignores package `exports`; `src/shared/types/nsfwjs-subpaths.d.ts` maps the three subpaths to their declaration files. Runtime resolution (tsx, Node) uses the `exports` map.
   - In the worker thread an extensionless relative import (`./nsfw-model`) failed with `ERR_MODULE_NOT_FOUND`, so the worker imports the nsfwjs subpaths directly instead of the shared `src/tensor/nsfw-model.ts`. `tests/tensor/nsfw-worker.int.spec.ts` starts the real worker and checks one prediction.
   - 4.4.0 imports `buffer` instead of `buffer/`, so `patches/nsfwjs+4.2.1.patch` is removed.
   - `tests/tensor/nsfw-model.spec.ts` classifies four synthetic images (`tests/helpers/nsfw-fixture-images.ts`) with both models and compares every class with the values recorded on 4.2.1 (`tests/fixtures/nsfwjs-4.2.1-predictions.json`, tolerance 1e-4). The values match, so the verdict cache keeps its key `nsfw:verdict:v1:`.

## Risks / Trade-offs

- **pHash false match on similar NSFW images.** A text entry would then link to a different image. Mitigation: exact match only (0 collisions at distance ≤ 12 in E-004), plus the flat-image guard. The owner can still open the first post.
- **Redis unavailable.** The dedup check fails open and the media is posted, as today.
- **Lost keys.** A Redis flush or the 30-day TTL makes a repeat post media again. Acceptable.
- **nsfwjs engines warning (Node 22.13).** Harmless on Node 24. The Docker image becomes smaller.
