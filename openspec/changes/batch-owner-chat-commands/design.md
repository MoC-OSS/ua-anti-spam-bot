# Design

## Context

`getAllChatRecords()` already reads through `iterateChatRecords()` (`SCAN COUNT 1000` + `MGET` per batch) but collects every parsed session into one array. `/updates` calls it twice (count, then send), `/feature_poll` once, `/session` once and then `JSON.stringify(…, null, 2)` the whole array. Prod: 32,366 chats, 8.9M keys; one batch is about 1000 keys.

## Decisions

### Shared reader: `iterateUniqueChatRecords()`
A generator in `redis.client.ts` wraps `iterateChatRecords()` and keeps a `Set` of chat ids yielded in this run, filled record by record, so a repeat inside one reply is also removed. It yields `ChatSession[]` per batch. A repeated chat keeps its first value; when a session changes between two SCAN replies, the commands see the earlier value. This is accepted: a full pass already misses changes made during the scan. 32k ids cost about 2 MB; the parsed sessions they replace cost far more. `/statistics` keeps its own dedupe and does not change.

### `/updates`
- Confirmation: count sessions with `chatType` `private` or `supergroup` and `botRemoved` false. Only a number stays in memory.
- Approve: two `string[]` of ids, supergroups and private chats, in scan order. `bulkSending` takes ids instead of sessions; it reads only `.id` today. Send behaviour (Bottleneck 2 s, progress every 10 %) is unchanged.
- The handler still awaits the read and the send; the owner's chat stays busy during a send, as now.

### `/feature_poll`
Keep a list of at most 60 `{ id, membersCount }` sorted by `membersCount` descending. A new entry goes after entries with an equal count, so ties keep scan order, the same as the stable `toSorted` today. Also count every qualifying supergroup for the "no sessions" reply. Poll `list.slice(10, 60)`.

### `/session`
A generator `sessionDumpParts()` yields `{\n  "sessions": [`, then per record a separator (`\n` for the first record written, `,\n` after it; empty batches write nothing) and `'    ' + JSON.stringify(record, null, 2).replaceAll('\n', '\n    ')`, then `\n  ]\n}`, or `]\n}` with no records. JSON escapes newlines inside strings, so the result is byte-for-byte `JSON.stringify({ sessions }, null, 2)`. `pipeline(Readable.from(sessionDumpParts()), createWriteStream(path))` handles backpressure, errors and finish. The path is `os.tmpdir()/<uuid>-<file name>`. Send `new InputFile(path, '<old name>')`; grammY opens the path during the upload. `rm(path, { force: true })` in `finally` runs after a read, write or send error too.

## Alternatives

- Collect then sort for `/feature_poll`: simpler, but keeps every qualifying supergroup; the top-60 list is a few lines more and bounded.
- Build the dump in memory with a `Buffer` per batch: no temp file, but the whole dump still sits in memory (tens of MB). The temp file keeps memory flat.
- Run these commands in the background like `/statistics`: not needed for the memory goal; the owner's chat waits about 30 s for the read.

## Out of scope

- `alarmChatService.init` (alarms are off on production) and other callers of `getAllChatRecords` keep the collected list.
- `bulkSending` never resolves for an empty list (`chunkSize` 0 makes the progress check `NaN`, and Bottleneck emits no `empty`). The `/updates` broadcast rework in this change handles it; `/feature_poll` replies "no sessions" before it sends.

## Risks

- Ids of chats created during the scan may be missing; the same holds today with `getAllChatRecords`.
- The temp file sits on the container's ephemeral disk for a few seconds; the dump is a few tens of MB and is deleted after sending.
