# bot-statistics Specification

## Purpose

The owner-only `/statistics` command counts chats and enabled features from the chat sessions in Redis, replies with the totals and appends them to the statistics sheet, without blocking Redis or the bot while it reads.

## Requirements

### Requirement: Statistics read chat sessions in batches
The `/statistics` command SHALL read chat sessions from Redis with `SCAN` and a per-batch `MGET`, and SHALL NOT use `KEYS`. It SHALL fold each batch into counters and SHALL NOT keep the full list of sessions in memory.

#### Scenario: Large keyspace
- **WHEN** a whitelisted user sends `/statistics` and Redis holds millions of keys
- **THEN** the bot reads the keys in `SCAN` batches, keeps answering other updates while the command runs, and replies with the chat statistics and the feature statistics

#### Scenario: Only chat sessions count
- **WHEN** the keyspace holds user sessions (`<userId>:<chatId>`) and service keys next to chat sessions
- **THEN** only keys that are a chat id count towards the statistics

### Requirement: One statistics run at a time
The bot SHALL run at most one `/statistics` command at a time. A call that arrives while one runs SHALL get a short reply that statistics are already being collected.

#### Scenario: Second call during a run
- **WHEN** a whitelisted user sends `/statistics` while an earlier `/statistics` still runs
- **THEN** the bot replies that statistics are already being collected and starts no second scan

### Requirement: Statistics errors do not dump sessions
When `/statistics` fails, the bot SHALL reply with the error message and SHALL NOT read the sessions again or send them as a file.

#### Scenario: Redis error during the scan
- **WHEN** the Redis read fails during `/statistics`
- **THEN** the bot replies with the error message and "Cannot get statistics", and sends no session file

### Requirement: Chat session lists avoid KEYS
Every reader that lists all chat sessions SHALL use the batched `SCAN` read.

#### Scenario: Alarm init with alarms on
- **WHEN** `DISABLE_ALARM_API` is off and the bot starts
- **THEN** `alarmChatService.init` lists chat sessions through the batched `SCAN` read

#### Scenario: Alarms switched off
- **WHEN** `DISABLE_ALARM_API` is on and the bot starts
- **THEN** the bot does not list chat sessions at startup
