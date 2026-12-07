# Design

## Context

- `validateMiddleware` (`src/server/middleware/web-view-auth.middleware.ts`) runs on every `/api` route and calls `verifyTelegramWebAppData`, which checks the HMAC only and compares with `===`.
- `GET /api/chats/:id` passes the id straight to `bot.api.getChat`; an unknown id fails with `500`. `PUT /api/settings` saves for any id. Neither checks the caller.
- `GET /api/chats` lists the caller's linked chats and already calls `getChatAdministrators` per chat.
- The web app stores `initData` when it opens and sends it on every request; it ignores the status of a failed request.

## Goals / Non-Goals

**Goals:** a leaked `initData` expires; a caller reaches only chats they administer; the deployed web app keeps working.

**Non-Goals:** changing response shapes; checks on `DELETE /api/chats/:id`, which edits only the caller's own linked-chat list.

## Decisions

### D1. Age window of 24 hours, 5 minutes of clock skew

Telegram signs `auth_date` but leaves its age to the receiver. The web app keeps one `initData` for as long as it is open, so the window must cover a long session; 24 hours does, and it bounds a leak to a day. Five minutes in the future covers clock skew between Telegram and the server. Both are constants next to the check; a config variable adds nothing while no environment needs another value.

Alternative: 1 hour. Rejected: an admin who leaves the web app open loses saves with no message, because the web app hides errors.

### D2. Constant-time hash comparison and required fields

The received hash must be 64 lowercase hex characters; then `crypto.timingSafeEqual` compares the two strings as UTF-8 bytes. Decoding them as hex instead would stop at the first non-hex character and accept a valid hash with extra characters. `auth_date` must be a plain integer and `user` must hold a positive integer id, so the route's user lookup never fails after a passed check. The `crypto-js` HMAC stays, so the signature result does not change, and the newer `signature` field stays inside the signed data.

### D3. Live admin check with `getChatMember`

`isChatAdministrator(bot, chatId, userId)` first requires a canonical numeric id (`-?[1-9]\d{0,18}`: no username, no leading zeros), so Telegram and Redis see the same key. It then calls `bot.api.getChatMember(chatId, userId)` and accepts `creator` and `administrator`; an anonymous admin reports `administrator`. Any error (unknown chat, bot removed, rate limit) counts as "not an administrator" and is logged with the chat id and the reason, so an outage is visible. The routes call it before any other lookup and answer `403 { message: 'Forbidden' }`. `PUT /api/settings` answers `400` when `settings` is not an object.

The chat list (`GET /api/chats`) keeps showing linked chats where the user lost admin rights, with a remove button; it shows only the title, photo and member count the user saw as an admin.

Alternative: the linked-chat list in Redis. Rejected: it is filled once by `/settings` and keeps a chat after the user loses admin rights.

### D4. Status codes

Both checks answer `403`, the status the middleware already uses, so clients see one failure status.

## Risks / Trade-offs

- [An extra Telegram call per request] –> one `getChatMember` per `GET /chats/:id` and `PUT /settings`; the web app makes a few of these per session, far below Bot API limits.
- [Sessions older than 24 hours fail silently in the web app] –> reopening the web app gives fresh data; the window is long enough for a normal session.
- [Server clock drift] –> the 5-minute future allowance; ECS hosts use NTP.

## Migration Plan

Merge into `develop` deploys stage; the owner releases to production. Rollback is reverting the merge commit.
