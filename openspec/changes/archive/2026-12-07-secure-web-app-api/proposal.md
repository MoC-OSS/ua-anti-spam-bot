# Proposal

## Why

The bot API that the web app calls trusts any `initData` that carries a valid signature, for ever, and for any chat. `GET /api/chats/:id` and `PUT /api/settings` never check that the caller administers the chat, and the signature check never looks at `auth_date`. One leaked `initData` therefore lets anyone read or change any chat's settings with no time limit. `GET /api/chats` also answers twice when the user has no linked chat.

## What Changes

- The signature check also requires a fresh `auth_date`: not older than 24 hours and not more than 5 minutes in the future. It compares the hashes in constant time.
- `GET /api/chats/:id` and `PUT /api/settings` answer `403` unless the caller is the creator or an administrator of that chat, by a live check against Telegram.
- `GET /api/chats` answers once when the user has no linked chat.
- The e2e harness gets stage checks for the refusals.

## Capabilities

### New Capabilities

- `web-app-api-authorization`: who may call the web-app API and for which chat.

### Modified Capabilities

None.

## Impact

- Code: `src/server/verify-telegram-web-app-data.ts`, `src/server/api.router.ts`, a new chat-admin helper in `src/server/`, tests in `tests/server/`, checks in `e2e/specs/stage/`.
- Response shapes stay the same, so the deployed web app needs no change. A request that fails a check gets `403`, the status the auth middleware already returns; the web app treats it as any failed request.
- Stage gets it on merge into `develop`. Production gets it when the owner releases `develop` to `master`. A user whose web app stays open for more than 24 hours must reopen it.
