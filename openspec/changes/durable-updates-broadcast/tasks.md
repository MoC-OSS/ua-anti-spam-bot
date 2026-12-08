# Tasks

## 1. Store and sender
- [ ] 1.1 Bump docker-compose Redis to 7
- [ ] 1.2 `src/services/broadcast/broadcast.store.ts`: keys, lease, lease-checked Lua scripts (take next, record outcome, set status, fill queue), create, status, cleanup
- [ ] 1.3 Outcome classifier, 429 retry, live sender (`Api` with 20 s timeout), dry run without `Api`

## 2. Worker
- [ ] 2.1 `BroadcastWorker`: lease polling, startup checks (bot id, preparing, stale → paused, inflight), loop, pacing 200 ms, progress, summary, stop
- [ ] 2.2 Start and stop it in `src/bot/index.ts`

## 3. Command
- [ ] 3.1 Confirmation menu with live (second confirmation), test, dry run, cancel; creator's private chat only; create the job; reply at once
- [ ] 3.2 `/updates_status`, `/updates_cancel`, `/updates_resume` in the creator composer; i18n strings

## 4. Tests
- [ ] 4.1 Unit tests: classifier, command (no job without the second confirmation, private chat only, modes)
- [ ] 4.2 Integration tests with Redis 7 (see design, Testing)

## 5. Verification
- [ ] 5.1 Stage: dry run, live run, stop the task mid-run and check the resume
- [ ] 5.2 Production: dry run and test run
- [ ] 5.3 Run `npm run lint`
