# Tasks

## 1. Store and sender
- [ ] 1.1 Add `@grammyjs/auto-retry`; bump docker-compose Redis to 7
- [ ] 1.2 `src/services/broadcast/broadcast.store.ts`: keys, create (HSETNX, preparing → running), queues, LMOVE, outcomes, cancel, status, cleanup, lease with value-checked Lua
- [ ] 1.3 Outcome classifier and senders (live `Api` with auto-retry, dry run without `Api`)

## 2. Worker
- [ ] 2.1 `BroadcastWorker`: startup checks (bot id, preparing, inflight), loop, pacing 200 ms, progress, summary, stop
- [ ] 2.2 Start and stop it in `src/bot/index.ts`

## 3. Command
- [ ] 3.1 Confirmation menu with live, test, dry run, cancel; create the job; reply at once
- [ ] 3.2 `/updates_status`, `/updates_cancel` in the creator composer; i18n strings

## 4. Tests
- [ ] 4.1 Unit tests: classifier, store on a fake, command (no send without approve, modes)
- [ ] 4.2 Integration tests with Redis 7: crash and resume, two workers, lease loss, SIGTERM

## 5. Verification
- [ ] 5.1 Stage: dry run, live run, stop the task mid-run and check the resume
- [ ] 5.2 Production: dry run and test run
- [ ] 5.3 Run `npm run lint`
