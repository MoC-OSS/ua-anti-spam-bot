# Design

## Context

`UpdatesCommand` (creator only) walks the session steps `confirmation` → `messageSending`. On approve it awaits `bulkSending` with Bottleneck `minTime 2000` inside the menu handler; the grammY runner has no handler timeout and `sequentialize` holds the creator's chat until the end. Text and entities live in the creator's session, counters in memory. SIGTERM only stops the runner; ECS kills the task 30 s later. Production ElastiCache runs Redis 7; local docker-compose runs 6.0 (no `LMOVE`). Research with sources: `research-updates-broadcast.md` in the autopilot run.

## Decisions (owner, 2026-12-08)

Durable job in Redis; 5 messages per second; after a crash during a send, skip that one chat (at-most-once); live, test and dry-run modes.

## Redis keys

All under `broadcast:`, which no session selector matches. Every key gets `EXPIRE` 3 days when the job is created.

| Key | Type | Content |
|---|---|---|
| `broadcast:job` | hash | `id`, `botId`, `mode` (`live`, `test`, `dry`), `status` (`preparing`, `running`, `cancelled`), `creatorChatId`, `text`, `entities` (JSON), `total`, `sent`, `blocked`, `failed`, `unknown`, `startedAt`, `nextReportAt` |
| `broadcast:queue:supergroup` | list | chat ids |
| `broadcast:queue:private` | list | chat ids |
| `broadcast:inflight` | list | the one chat id being sent |
| `broadcast:lock` | string | lease owner id, `PX 60000` |

## Flow

1. Confirmation menu: "Send to all (N) ✅", "Test: me and logs chat 🧪", "Dry run 🔍", "Cancel ⛔️". The text and entities come from the creator's session, as today.
2. Create: `HSETNX broadcast:job id <uuid>`; 0 means a job exists → reply "already running" and stop. Then `HSET` the fields with `status preparing` and `EXPIRE`. Fill the queues: live from the batched SCAN read (supergroups and private chats, bot not removed, each chat once); test with the creator's chat id (private queue) and the logs chat id (supergroup queue); dry from the same SCAN as live. `RPUSH` in chunks of 1000. Set `total`, then `status running`, reply "started" with the total, and wake the worker. Nothing sends while `status` is `preparing`.
3. Worker (`BroadcastWorker`, one per process): started in `src/bot/index.ts` after `bot.init()` with a dedicated `Api` (same token) that uses `@grammyjs/auto-retry` `{ maxRetryAttempts: 5, maxDelaySeconds: 600, rethrowHttpErrors: true, rethrowInternalServerErrors: true }`. It runs when woken and once on startup; it is never awaited by an update handler.
   - Read the job. No job → idle. `botId` differs from this bot → idle and log. `status preparing` on startup → delete all keys, tell the creator nothing was sent.
   - Take the lease: `SET broadcast:lock <processId> NX PX 60000`; fail → idle (another process sends). Renew every 20 s with a Lua script that checks the value; a failed renewal sets the stop flag.
   - Startup: if `broadcast:inflight` is not empty, `HINCRBY unknown 1` and delete it (skip, at-most-once). Tell the creator that the job resumes and how many chats are left.
   - Loop while not stopped: read `status`; `cancelled` → finish. `LMOVE queue:supergroup inflight LEFT RIGHT`, or from `queue:private` when the first is empty; both empty → finish. Send (skipped in `dry`). Then `MULTI: DEL inflight; HINCRBY <outcome> 1`. Report progress when `sent+blocked+failed+unknown` passes `nextReportAt` (every 10 % of `total`). Wait so that sends start at least 200 ms apart.
   - Finish: summary to the creator (mode, sent, blocked, failed, unknown, duration; dry run adds the time a live run would take: total × 0.2 s), delete all keys, release the lease with a value-checked Lua `DEL`.
4. Outcomes: success → `sent`; `GrammyError` 403 → `blocked`; 400 with `parameters.migrate_to_chat_id` → one send to the new id, its outcome counts; other 400 → `blocked` when the description says the chat is not found, else `failed`; 429 after the retries and every other error → `failed`. A network error is not retried, because the first request may have reached Telegram.
5. `/updates_status`: counters, queue lengths, mode, start time; "no broadcast" without a job. `/updates_cancel`: `MULTI: HSET status cancelled; DEL queue:supergroup queue:private`; the worker finishes after its current send. With no worker running (no lease), cancel also deletes the job and replies with the summary.
6. SIGTERM/SIGINT: `index.ts` calls `worker.stop()` next to `runner.stop()`; the loop ends after the current send and releases the lease; the queue stays for the next task.

## Safety against accidental sends

- Jobs are created only by the approve button in the creator-only composer, after the confirmation with the count.
- `sendMessage` is reached only through the worker's sender; the dry-run sender has no `Api` at all.
- A job runs only in the bot whose id created it, so a local or stage bot pointed at another Redis sends nothing.
- `preparing` never sends; an interrupted prepare is deleted on startup.
- Keys expire after 3 days, so a forgotten job cannot resume weeks later.
- Tests assert: no `sendMessage` without approve; none in dry run; test mode sends to exactly two chats; a crash at every step of a run sends no chat twice.

## Rollout safety

- With no `broadcast:job`, startup adds one `HGETALL`. A worker error is caught and logged; it never throws into the bot startup or the runner.
- Rollback to the previous task definition: the old code ignores `broadcast:*` keys, so an unfinished job stays until it expires or a new version resumes it.

## Testing

- Unit: outcome classifier; the store against an in-memory fake of the used Redis commands.
- Integration (`tests/integration/broadcast.int.spec.ts`, runs when `REDIS_TEST_URL` is set; local Redis 7 in Docker): the same suite against real Redis; crash at random steps (about 50 runs, 300 fake chats each) then resume, asserting each chat at most once and at most one unknown per crash; two workers share one job and only one sends; lease renewal failure stops the worker; SIGTERM stops within 2 s and keeps the queue.
- Stage: dry run; live run to the stage chats; stop the stage task mid-run and check the resume.
- Production: dry run (counts and time), then a test run (creator and logs chat). The live production broadcast stays the creator's decision.

## Alternatives

- Minimal fix (not awaited, auto-retry): a restart still loses the broadcast. Rejected by the owner.
- `grammy-broadcast` community plugin: needs `ioredis`, low adoption, resume behaviour unverified.
- Re-send the in-doubt chat (at-least-once): a duplicate in a group is worse than one missed chat (owner).

## Risks

- The worker shares the bot's Telegram rate limit: 5/s leaves about 25/s for moderation.
- A Redis failover can lose the last writes: a few chats may get a duplicate or the tail is replayed. Accepted on a single ElastiCache node.
- Chats that join during the broadcast are not in the snapshot.
