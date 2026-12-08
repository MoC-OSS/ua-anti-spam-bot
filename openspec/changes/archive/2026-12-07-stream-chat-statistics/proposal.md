## Why

`/statistics` hangs the production bot. Each call runs `KEYS *` on prod Redis (about 8.9M keys on a `cache.t3.small`), then one `MGET` of every chat session, then parses all of them on the main thread. `KEYS` blocks Redis for every other client, and the parse blocks the Node event loop, so the bot stops checking messages, the ALB health check times out and ECS restarts the task. On failure the command reads all sessions a second time and sends them as a file. The same `KEYS *` read sits behind `getAllChatRecords`, which crashed the bot at startup in the 2026-12-07 release.

## What Changes

- Read chat sessions with `SCAN` in batches and `MGET` per batch, as an async iterator. `getAllChatRecords` collects from it, so no caller runs `KEYS *` any more.
- `/statistics` folds each batch into counters and keeps no session list, so memory stays flat and the event loop is free between batches.
- One `/statistics` run at a time; a second call while one runs gets a short "already running" reply.
- The error path reports the error message only. It no longer reads all sessions again or sends them as a file.
- The command logs how many keys it scanned, how many chats it counted and how long it took.

## Capabilities

### New Capabilities
- `bot-statistics`: how `/statistics` reads chat sessions and what it reports.

### Modified Capabilities

## Impact

- Code: `src/shared/db/redis.client.ts`, `src/bot/commands/private/statistics.command.ts`, a new statistics accumulator, tests.
- Stage and production: the reply texts and the Google Sheets row keep their format. The command takes longer on prod (one pass over the keyspace in batches) but the bot keeps working while it runs. Startup paths that call `getAllChatRecords` (alarm init when alarms are on) stop blocking Redis.
- Web app: no change.
