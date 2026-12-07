## 1. Batched read

- [x] 1.1 Add `iterateChatRecords()` (SCAN + per-batch MGET) in `src/shared/db/redis.client.ts` and make `getAllChatRecords()` collect from it; tests in `tests/shared/db/redis.client.spec.ts`

## 2. Statistics command

- [x] 2.1 Add the statistics accumulator with tests that match the old computation
- [x] 2.2 Rewrite `/statistics` to fold batches, add the single-flight reply, the log line and the short error path; update `tests/bot/commands/private/statistics.command.spec.ts`

## 3. Verification

- [x] 3.1 Send `/statistics` to the stage bot in a private chat and check both replies and the log line
- [x] 3.2 Run `npm run lint` and verify it passes
