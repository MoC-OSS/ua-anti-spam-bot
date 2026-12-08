# Design

## Context

`UpdatesCommand` (creator only) walks the session steps `confirmation` → `messageSending`. On approve it awaits `bulkSending` with Bottleneck `minTime 2000` inside the menu handler; the grammY runner has no handler timeout and `sequentialize` holds the creator's chat until the end. Text and entities live in the creator's session, counters in memory. SIGTERM only stops the runner; ECS kills the task 30 s later. Production ElastiCache runs Redis 7; local docker-compose runs 6.0 (no `LMOVE`). Research with sources: `research-updates-broadcast.md` in the autopilot run.

## Decisions (owner, 2026-12-08)

Durable job in Redis; 5 messages per second; after a crash during a send, skip that one chat (at-most-once); live, test and dry-run modes; plan review by a subagent and Codex (findings folded in below).

## Redis keys

All under `broadcast:`, which no session selector matches.

| Key | Type | Content |
|---|---|---|
| `broadcast:job` | hash | `id`, `botId`, `mode` (`live`, `test`, `dry`), `status` (`preparing`, `running`, `paused`, `cancelled`), `creatorChatId`, `text`, `entities` (JSON), `inflight` (chat id or empty), `total`, `sent`, `blocked`, `failed`, `unknown`, `startedAt`, `heartbeatAt`, `nextReportAt` |
| `broadcast:queue:supergroup` | list | chat ids |
| `broadcast:queue:private` | list | chat ids |
| `broadcast:lock` | string | lease owner (a random UUID made at process start), `PX 60000` |

Every write of the preparing handler and the worker runs in one Lua script that first checks `GET broadcast:lock == <me>` and `HGET broadcast:job id == <jobId>`, and refreshes `EXPIRE 3 days` on the three job keys. A process that lost the lease therefore cannot change the job, and keys of an active job do not expire; an abandoned job disappears three days after its last step, and the pause message says so. The job is created by one script (`HSETNX`-style check, all fields, `EXPIRE`), so no partial job exists. The creator commands `/updates_cancel` and `/updates_resume` use scripts that check only the job id and the bot id, so they work while the worker holds the lease; they only stop or continue a job and never send.

## Lease

- `SET broadcast:lock <processId> NX PX 60000`; renewal every 20 s with a value-checked `PEXPIRE` script; release with a value-checked `DEL` script. A failed renewal stops the worker before its next send.
- The lease guards preparation as well as sending: the approve handler takes it before it creates the job and keeps it until the job is `running`.
- Fencing for the send itself: the script that takes the next chat also resets the lease to 60 s, and the broadcast `Api` uses `timeoutSeconds: 20`. Each send starts with 60 s of lease left and ends at least 40 s before the lease can pass to another process.
- While a job exists and this process does not hold the lease, the worker tries to take it every 30 s (a new task takes over within about 1.5 min after the old one died).

## Flow

1. The flow works only in the creator's private chat (`chat.id === creatorId`). A command typed where the text is expected ends the draft. Confirmation menu: "Send to all (N) ✅", "Test 🧪", "Dry run 🔍", "Cancel ⛔️". "Send to all" opens a second menu: "Yes, send to all N chats" / "No". The text and entities come from the creator's session.
2. Create (approve handler): take the lease, else reply "a broadcast is running or finishing" and stop. `HSETNX broadcast:job id <uuid>`; 0 → reply "already running", release the lease, stop. Write the fields with `status preparing`. Fill the queues in chunks of 1000 with the lease-checked script:
   - live and dry: the batched SCAN read, supergroups and private chats where the bot is not removed, each chat once;
   - test: the creator's private chat (`creatorId`), and the logs chat only when `ENV` is `production` and `DISABLE_LOGS_CHAT` is off.
   Set `total` and `status running`, release the lease, reply "started" with the total, and wake the worker. Each draft gets a random id that every menu button carries as its payload, and the menus do not redraw outdated buttons (`onMenuOutdated: false`); a press counts only when the payload equals the current draft id and the step matches. The session step goes to `idle` and the draft is cleared before the job is created, so a second press or a button of an older menu does nothing (`sequentialize` handles the two presses one after another). Any error during preparation deletes the job keys, releases the lease and tells the creator nothing was sent.
3. Worker (`BroadcastWorker`, one per process), started in `src/bot/index.ts` after `bot.init()` with a dedicated `Api(token, { timeoutSeconds: 20 })`. Its entry points (startup, wake, timers) catch and log every error; nothing reaches an unhandled rejection.
   - No job → idle. `botId` differs → idle, log once. Take the lease, else retry in 30 s.
   - `preparing` with the lease free: the preparing process died → delete the keys, tell the creator nothing was sent.
   - `running` with `heartbeatAt` older than 15 min: set `paused`, tell the creator the broadcast stopped at that time with the counts, and wait for `/updates_resume` or `/updates_cancel`. Release the lease. This stops a stale broadcast from resuming on its own.
   - `inflight` not empty (running or cancelled job): count it as `unknown` and clear it (at-most-once). For a running job, tell the creator once per job and process that it resumes and how many chats are left.
   - Loop while the worker holds the lease and is not stopped: one lease-checked script reads `status`, `mode` and `id`; anything but `running` with a mode in `live|test|dry` and the expected id ends the loop. The same script pops the next id (supergroups first), writes it to `inflight` and `heartbeatAt`. No id → finish. Send (dry: no call). Record the outcome with the lease-checked script (clear `inflight`, `HINCRBY`). Report progress every 10 % of `total`. Live and test sends start at least 200 ms apart; a dry run pauses 10 ms between chats, so its Redis calls do not crowd out the bot's own.
   - Finish (`running` with empty queues, or `cancelled`): summary to the creator (mode, sent, blocked, failed, unknown, duration; dry run adds total × 0.2 s as the time a live run takes), delete the keys, release the lease.
4. Outcomes: success → `sent`. 429 → wait `retry_after` (an interruptible sleep, at most 60 s per wait; the lease timer keeps renewing) and retry the same chat, up to 5 times, then `failed`. 403, and 400 "chat not found" → `blocked`. Other 400, 5xx and network errors → `failed`, never retried, because a request may have reached Telegram.
5. Commands, creator's private chat only, acting only on a job with this bot's id: `/updates_status` (counters, queue lengths, mode, start time, state); `/updates_cancel` (set `cancelled`, delete the queues; the lease holder finishes; with the lease free the command takes it and finishes itself); `/updates_resume` (a `paused` job → `running`, heartbeat now, wake).
6. SIGTERM/SIGINT: `index.ts` calls `worker.stop()` next to `runner.stop()`. Stop interrupts any sleep, clears the timers, lets the current send end (at most 20 s), and releases the lease; the queue stays.

## Safety against accidental sends

- Jobs start only from the creator's private chat, after a count and a second confirmation for live.
- `sendMessage` is reached only through the worker's live sender; dry run has no `Api`; a mode outside the white list ends the loop.
- A job runs only in the bot whose id created it; status and cancel check the id too, so a stage or local bot on another Redis cannot touch a production job.
- `preparing` never sends; a job not touched for 15 min pauses instead of resuming; keys expire three days after the last step.
- Lease-checked scripts and the 20 s send timeout keep two processes from sending in parallel.
- Tests assert: no `sendMessage` without the second confirmation; none in dry run; test mode reaches exactly the creator's private chat (and the logs chat on production); a crash at any step sends no chat twice; stale jobs pause.

## Rollout safety

- With no `broadcast:job`, startup adds one `HGETALL`. A worker error is caught and logged; it never throws into the bot startup or the runner.
- Rollback to the previous task definition: the old code ignores `broadcast:*` keys, so an unfinished job stays until it expires or a new version resumes it.

## Testing

- Unit: outcome classifier; the command with a mocked store (menus, second confirmation, private-chat check).
- Integration (`tests/integration/broadcast.int.spec.ts`, runs only when `REDIS_TEST_URL` is set; local Redis 7 in Docker): store and worker against real Redis with a fake `Api`; crash at random steps (about 50 runs, 300 fake chats each) then resume, asserting each chat at most once and at most one unknown per crash; two workers, only one sends; restart while the old lease lives (takeover after expiry); lease loss stops sending; stale job pauses; preparation error and preparation crash; job deleted mid-loop; unknown mode; cancel from another bot id; SIGTERM during a 429 wait stops within 2 s and keeps the queue.
- Stage: dry run; live run to the stage chats; stop the stage task mid-run and check the resume.
- Production: dry run (counts and time), then a test run (creator and logs chat). The live production broadcast stays the creator's decision.

## Alternatives

- Minimal fix (not awaited, auto-retry): a restart still loses the broadcast. Rejected by the owner.
- `grammy-broadcast` community plugin: needs `ioredis`, low adoption, resume behaviour unverified.
- Re-send the in-doubt chat (at-least-once): a duplicate in a group is worse than one missed chat (owner).

## Risks

- The worker shares the bot's Telegram rate limit: 5/s leaves about 25/s for moderation.
- A Redis failover or restore that loses the last writes can replay a few chats. The production node has no automatic failover; this sits outside what the bot can prevent.
- `@grammyjs/auto-retry` is not used: its waits can outlast the lease, and our own retry keeps the lease check in front of each send.
- Chats that join during the broadcast are not in the snapshot.
