# Tasks

## 1. Shared reader
- [ ] 1.1 Add `iterateUniqueChatRecords()` to `src/shared/db/redis.client.ts` with tests for repeated keys across batches

## 2. Commands
- [ ] 2.1 `/updates`: count and collect target ids from batches; `bulkSending` takes ids; update tests
- [ ] 2.2 `/feature_poll`: bounded top-60 list, ranks 11–60, qualifying count; update tests, including ties and more than 60 groups
- [ ] 2.3 `/session`: stream the dump to a temp file, send it, delete it; test that the content equals `JSON.stringify({ sessions }, null, 2)` and the file is removed on error

## 3. Verification
- [ ] 3.1 Stage: `/session` returns the file; `/updates` shows the count and cancel works
- [ ] 3.2 Production: `/session` returns the file while the bot stays healthy
- [ ] 3.3 Run `npm run lint`
