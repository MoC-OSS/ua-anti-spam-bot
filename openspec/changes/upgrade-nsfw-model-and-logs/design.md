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

- **What the filter keeps.** The checked image lives in `context.state.photo`. For video media this is the thumbnail. After `fix-nsfw-media-checks`, the frame that crossed the threshold is also available.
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

   Either hit means the media is a repeat. A first post writes both keys with `SET NX EX 2592000` (30 days). The value is the logs-chat message link (`https://t.me/c/<internal id>/<thread>/<message id>`). The pHash comes from the checked image: the photo, the sticker image, or the video frame that crossed the threshold, falling back to the thumbnail.
   - *Alternative:* sha256 of the bytes. Rejected: Telegram clients re-encode, so sha256 matched only 0.1 % of pairs (E-004).
2. **pHash.**
   - Steps: 32x32 grayscale via `sharp`, then a DCT, then the top-left 8x8 block without DC, compared with the median. Pure TypeScript, no new dependency.
   - Flat-image guard: an image whose 32x32 grayscale standard deviation is below 8 gets no pHash key. Flat images collide too easily.
   - Speed: 2–8 ms per image (E-004).
3. **Race.** The first-post write uses `SET NX` on the `file_unique_id` key before the media is sent. A second update for the same media that arrives meanwhile sees the key and sends text. The text entry then links to the first post once it is known, or names only the hash while the first post is still in flight. If the media send fails after the claim, the keys are deleted, so the next copy posts media.
4. **Deny list.** `NSFW_LOGS_TEXT_ONLY_CHAT_IDS`:
   - parsed in `env.schema.ts` as a comma-separated list of integers;
   - empty by default;
   - documented in `.env.template`.

   A chat in the list gets a text entry with the usual fields (prediction, user, chat, caption) and a line saying the media is hidden because the chat is in the deny list. No dedup keys are written for these chats, so the same media from another chat still posts once.
5. **Topics.**
   - `LOGS_CHAT_THREAD_IDS` gains `PORN_OTHER: 2807123`.
   - Routing: photos and videos go to `PORN`; stickers, video stickers, animations and video notes go to `PORN_OTHER`.
   - `create-logs-chat.composer.ts` gains the topic, so a newly created logs chat matches.
6. **Text-entry format.** It is the same caption as the media entry. The media line is replaced by `media hash <hex>` and `first: <link>`, or by the deny-list line. The hash is printed in `<code>` so that search in the logs chat finds every entry of one image.
7. **nsfwjs 4.4.0.**
   - The import uses the per-model subpath for InceptionV3 (`nsfwjs/models/inception_v3`, as the package exports declare), and `nsfw.load` gets the InceptionV3 definition.
   - `MobileNetV2` for `ENV=local` stays unless the subpath API cannot load it; local then also uses InceptionV3 (slower start only).
   - A test classifies fixed images and compares the result with the values recorded on 4.2.1.

## Risks / Trade-offs

- **pHash false match on similar NSFW images.** A text entry would then link to a different image. Mitigation: exact match only (0 collisions at distance ≤ 12 in E-004), plus the flat-image guard. The owner can still open the first post.
- **Redis unavailable.** The dedup check fails open and the media is posted, as today.
- **Lost keys.** A Redis flush or the 30-day TTL makes a repeat post media again. Acceptable.
- **nsfwjs engines warning (Node 22.13).** Harmless on Node 24. The Docker image becomes smaller.
