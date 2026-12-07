## Context

Prod Redis (`prod-restored-001`, `cache.t3.small`, 1.5 GB) holds about 8.9M keys at 87% memory. Most are user sessions `<userId>:<chatId>`; chat sessions are keys that are a bare chat id. The bot task has 1 vCPU and 3 GB. `/statistics` and `getAllChatRecords` run `KEYS *`, then one `MGET` of all chat keys, then `JSON.parse` of each value, all before the first await returns control.

## Goals / Non-Goals

**Goals:** `/statistics` answers on prod; the bot keeps processing updates while it runs; memory stays flat; Redis is not blocked.

**Non-Goals:** worker threads (separate research), a chat-id index in Redis, changes to the reply texts or the Sheets row.

`getAllRecords` (`KEYS *` plus a `GET` per key) has no caller and is removed. `getAllUserKeys` and `getAllUserRecords` stay for `scripts/migrate-redis-user-session.script.ts`.

## Decisions

1. **`SCAN` with `COUNT 1000` through `client.scanIterator`.** node-redis 5 yields one array of keys per `SCAN` reply. Each `SCAN` call does bounded work on the Redis side, so other clients are served between calls. The glob cannot express "no colon", so the filter stays the existing `chatSessions` regex on the client. Considered: a Redis set of chat ids. It makes the read O(chats) but needs every write path to keep it in sync; rejected for this fix.
2. **`MGET` per batch, parse per batch.** A batch holds at most about 1000 keys, so a parse step is short and the event loop gets control back at each await. `iterateChatRecords()` is an async generator in `redis.client.ts`; `getAllChatRecords()` collects from it for the callers that need the full list.
3. **Accumulator in its own module.** `createChatStatisticsAccumulator()` takes sessions batch by batch and returns the same numbers the command computed before. The command keeps the same messages and the same Sheets row. Tests compare the accumulator with the old computation on the same sessions.
4. **Single-flight run started without awaiting.** `sequentialize` queues updates per chat and user, so an awaited scan would hold a second call from the same owner until the first ends. The middleware starts the scan, keeps the promise in `currentRun` and returns. A second call sees `currentRun` and replies "already running". `getAllChatRecords` shares one running scan between concurrent callers the same way.
5. **Error path** replies with the message only. The old path read all sessions again and sent them, which doubled the load during a failure and sent chat data as a file.
6. **Log line** `{ scannedKeys, chats, durationMs }` at the end, to measure the run on prod.

## Risks / Trade-offs

- A full `SCAN` over 8.9M keys takes about 9000 round trips; expect tens of seconds. The command sends a "typing" action first. Acceptable for an owner-only command.
- `SCAN` may return a key twice during a rehash. The accumulator and `getAllChatRecords` keep one record per chat id.
- A value that is missing (deleted between `SCAN` and `MGET`), not JSON or not an object is skipped. The old code counted a missing value as an empty session.
- Keys added or removed during the scan may or may not count.

## Migration Plan

Ship through develop (stage check with `/statistics`), then master. Rollback: `aws ecs update-service` to the previous bot task definition.
