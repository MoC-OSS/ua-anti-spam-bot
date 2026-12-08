# Proposal

## Why

`/updates`, `/feature_poll` and `/session` load every chat session into memory before they use it. On production that is 32,366 parsed sessions (8.9M keys scanned), and `/session` also builds the whole pretty-printed JSON dump as one string. `/statistics` showed that a batched read with small state keeps the bot healthy at this size; these three commands still hold the full list.

## What Changes

- A shared reader yields chat sessions batch by batch through `SCAN` + `MGET` and drops chats it already yielded in this run, so a key that `SCAN` returns twice reaches the caller once.
- `/updates` counts the target chats while it reads and, on approve, keeps only the target chat ids (supergroups, then private chats). The texts, menu, rate limit and progress messages stay as they are.
- `/feature_poll` keeps only the 60 largest supergroups while it reads and polls ranks 11–60, as before.
- `/session` writes the dump batch by batch to a temporary file, sends the file and deletes it. The JSON shape and file name stay as they are.

## Capabilities

### New Capabilities
- `owner-chat-commands`: owner commands that act on every chat session (`/updates`, `/feature_poll`, `/session`) and how they read the sessions.

### Modified Capabilities

## Impact

- Code: `src/shared/db/redis.client.ts`, `src/bot/commands/private/updates.command.ts`, `src/bot/commands/private/session.command.ts`, `src/bot/composers/feature-poll.composer.ts`, their tests.
- Stage and production: owner-only commands read in batches; peak memory of these commands drops from the full session list to one batch plus ids. A full pass takes about 30 s on production, as `/statistics` does. No env or infra change.
- Web app: no change; the API is untouched.
