# Proposal

## Why

The creator's `/updates` broadcast to every supergroup and private chat (about 32k chats on production) runs inside the menu handler with all state in memory, one message every 2 s (about 18 h). A restart, crash or deploy in that time loses the broadcast without a record of who got it, and a manual restart sends duplicates. The handler also holds the creator's chat for the whole run, so nothing can cancel it. 429 errors drop chats, and an empty supergroup list stops the private chats from getting the message. The broadcast cannot be tested on production, because it messages every chat.

## What Changes

- Approving `/updates` stores a broadcast job in Redis (text, entities, mode, counters, queues of chat ids) and replies at once. A broadcast worker outside the update handlers sends from the queues and resumes after a restart or deploy.
- One job at a time. A Redis lease lets only one process send. A job runs only in the bot that created it.
- Pace 5 messages per second (about 1 h 50 min for 32k chats). 429 is retried after `retry_after`; a chat that blocked or removed the bot is skipped and counted; a group that moved to a supergroup gets the message at its new id.
- After a crash during one send, that one chat is skipped and counted as unknown, so no chat gets the message twice.
- Three modes on the confirmation menu: live (every target chat, after a second confirmation with the count), test (only the creator's private chat, plus the logs chat on production) and dry run (the full job loop without any Telegram send).
- A job left untouched for 15 minutes pauses and waits for `/updates_resume` or `/updates_cancel` instead of resuming on its own.
- `/updates_status` shows progress, `/updates_cancel` stops the job, `/updates_resume` continues a paused one. Progress goes to the creator every 10 %.
- SIGTERM stops the worker after the current send and keeps the queue.

## Capabilities

### New Capabilities
- `updates-broadcast`: the creator's broadcast to all chats: job, modes, delivery rules, restart behaviour, control commands.

### Modified Capabilities

## Impact

- Code: `src/bot/commands/private/updates.command.ts`, a new `src/services/broadcast/` (job store, worker, sender), `src/bot/composers/creator-command.composer.ts`, `src/bot/index.ts` (start and stop the worker), `src/locales/*.ftl`, `docker-compose.yaml` (Redis 7 for `LMOVE`), tests.
- Redis: new keys under `broadcast:*`, at most one job; the queues hold chat ids only (about 1 MB at 32k chats). Keys expire three days after the job's last step.
- Stage and production: the bot starts the worker on startup; with no job it only reads one key. No env or infra change. Production ElastiCache runs Redis 7.
- Web app: no change.
