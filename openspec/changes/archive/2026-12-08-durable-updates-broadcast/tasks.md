# Tasks

## 1. Store and sender
- [x] 1.1 Bump docker-compose Redis to 7
- [x] 1.2 `src/services/broadcast/broadcast.store.ts`: keys, lease, lease-checked Lua scripts (take next, record outcome, set status, fill queue), create, status, cleanup
- [x] 1.3 Outcome classifier, 429 retry, live sender (`Api` with 20 s timeout), dry run without `Api`

## 2. Worker
- [x] 2.1 `BroadcastWorker`: lease polling, startup checks (bot id, preparing, stale → paused, inflight), loop, pacing 200 ms, progress, summary, stop
- [x] 2.2 Start and stop it in `src/bot/index.ts`

## 3. Command
- [x] 3.1 Confirmation menu with live (second confirmation), test, dry run, cancel; creator's private chat only; create the job; reply at once
- [x] 3.2 `/updates_status`, `/updates_cancel`, `/updates_resume` in the creator composer; i18n strings

## 4. Tests
- [x] 4.1 Unit tests: classifier, command (no job without the second confirmation, private chat only, modes)
- [x] 4.2 Integration tests with Redis 7 (see design, Testing)

## 5. Verification
- [x] 5.1 Stage: dry run (14 of 14, no send), test run (creator only), two live runs (14 of 14 sent, 0 unknown, no duplicates); both task stops landed after the run ended, so the resume is covered by the Redis integration tests
- [x] 5.2 Production: dry run (16,401 chats in 4 min, no send, bot healthy), test run (creator and logs chat, 2 of 2)
- [x] 5.3 Run `npm run lint`
