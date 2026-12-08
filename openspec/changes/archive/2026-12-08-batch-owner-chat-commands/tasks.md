# Tasks

## 1. Shared reader
- [x] 1.1 Add `iterateUniqueChatRecords()` to `src/shared/db/redis.client.ts` with tests for repeated keys across batches

## 2. Commands
- [x] 2.1 `/updates`: count and collect target ids from batches; `bulkSending` takes ids; update tests
- [x] 2.2 `/feature_poll`: bounded top-60 list, ranks 11–60, qualifying count; update tests, including ties and more than 60 groups
- [x] 2.3 `/session`: stream the dump to a temp file, send it, delete it; test that the content equals `JSON.stringify({ sessions }, null, 2)` and the file is removed on error

## 3. Verification
- [x] 3.1 Stage: `/updates` shows the count (14 chats); the dry run and test run cover the read
- [x] 3.2 Production: `/session` returned the 16.4 MB file in 42 s, bot healthy, memory up to 36 %
- [x] 3.3 Run `npm run lint`
