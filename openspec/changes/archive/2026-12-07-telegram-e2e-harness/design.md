# Design

## Context

- The web app stores `Telegram.WebApp.initData` and sends it raw as `Authorization` (`ua-anti-spam-bot-fe/src/app/app.component.ts:18`, `auth.interceptor.ts:17-21`). The bot checks its HMAC with `BOT_TOKEN` (`src/server/verify-telegram-web-app-data.ts`). Stage and production bots have different tokens, so each environment needs its own signed URL.
- Telegram clients get that URL with `messages.requestAppWebView`; the fragment `#tgWebAppData=...` carries the signed data. Both bots expose the web app under the short name `settings` (`WEB_VIEW_URL`).
- The bot does not check `auth_date` and does not check that the caller administers the chat in `GET /chats/:id` and `PUT /settings` (`src/server/api.router.ts:47-95`). A leaked `initData` therefore works with no time limit. That gap is out of scope here and needs its own change.
- `GET /chats` rewrites the stored chat title when it changed (`src/server/helpers.util.ts:87-97`). Every bot update saves user and chat sessions (`src/bot/middleware/redis.middleware.ts:70-71`).
- `/settings` in a group links the chat to each admin's user session only when the bot is an admin there (`src/bot/commands/public/settings.command.ts:38-58`).
- The bot skips messages from chat admins (`onlyNotAdmin` in `src/bot/composers/messages.composer.ts:68`). The owner uses one account and is the admin of the test group.
- `src/userbot` uses `@mtproto/core` 6.3.0 (2023, layer 158). GramJS (`telegram`) is archived on npm and points to its fork `teleproto`.
- ESLint ignores `e2e/.local/**`; `tsconfig.json` includes `e2e/**`; Vitest runs `tests/**` only. The Dockerfile runs `COPY . .`.

## Goals / Non-Goals

**Goals:**
- One command per environment that checks the deployed bot and web app.
- Credentials and personal data never leave `e2e/.local/` or the owner's own terminal.

**Non-Goals:**
- Spam-filter, NSFW and swindler checks (they need a non-admin sender).
- Runs in CI, in `npm test` or in `pre-push`.
- Fixing the missing `auth_date` and chat-ownership checks in the bot API.

## Decisions

### D1. Location: `e2e/` in the bot repository

The bot owns the API contract and serves the API, and the checks cover the bot and the web app together. The router repository holds no code.

```
e2e/
  README.md               setup, login, runs, logout, what stays local
  env.example             variable names, no values
  playwright.config.ts    projects "stage" and "prod"
  harness/                config, redaction, Telegram client, web-app URL, prod guard, reporter
  scripts/login.ts        login in the owner's terminal
  scripts/setup-group.ts  creates the stage test group once
  scripts/logout.ts       ends the session and deletes the session file
  specs/stage/*.e2e.ts
  specs/prod/*.e2e.ts
  .local/                 gitignored: .env, session/owner.txt, owner-ids.json, artifacts/
```

### D2. Telegram client: `teleproto` 1.236.0, pinned

`teleproto` is the maintained fork of GramJS (layer 236), with typed `Api.*` calls, `StringSession` and `floodSleepThreshold`. It is a dev dependency pinned to `1.236.0` with the lockfile; it pins `cifrante` 0.8.1 itself. An exact pin matters twice: the publisher has one account and no npm provenance, and older releases use a `<layer>.x.y` scheme (`214.1.7`) that a loose range would resolve to.

The review of the pinned tarballs found no install scripts, no obfuscated code and no network access other than Telegram data centres, with optional proxies only when the caller sets them; `cifrante` wraps Node crypto and I/O-free WASM. The harness uses only `StringSession` and the default TCP transport. Any upgrade repeats that review.

Alternatives: `@mtproto/core` (installed, but stale and low-level); GramJS (archived).

### D3. Credentials, session and login

`e2e/.local/.env` holds `E2E_API_ID`, `E2E_API_HASH` and, per environment, the bot username, the web-app short name and the test chat id. Bot usernames are local values: tracked files, test titles and the PR say only "the stage bot" and "the production bot". `e2e/env.example` lists the names with no values. The harness reads this file only and never the bot's `.env`.

The owner runs `npm run e2e:login` in their own terminal, so nothing of the login reaches an agent conversation. The script reads the phone, the code and the password with hidden input, sets the client log level to none, prints only "logged in", and writes the session string to `e2e/.local/session/owner.txt` (one session serves both environments) with mode `0600` in a `0700` folder.

### D4. Signed web-app URL

The harness resolves the bot, calls `messages.requestAppWebView` with `inputBotAppShortName` and `platform: "web"`, and takes a new URL for each run. The URL goes only to Playwright, which opens it in a fresh, non-persistent context. The checks move inside the app by clicks, so the signed data stays in the session the web app built from the fragment.

`E2E_IGNORE_HTTPS_ERRORS=true` works for stage only; the config loader rejects it for production, because the signed data must not go to a host with an unchecked certificate. The production smoke therefore waits for a valid certificate.

### D5. Runner: Playwright Test

One config with projects `stage` and `prod`; Vitest stays on `tests/**`. A fixture per project loads the config, connects the client, gets the URL and keeps it in memory. Bot command checks send through the same client and poll the history until the reply comes, often enough to see a self-deleting reply. Scripts: `e2e:login`, `e2e:setup-group`, `e2e:logout`, `e2e:stage`, `e2e:prod`. Pure helpers (config, redaction, prod guard) have Vitest tests in `tests/e2e-harness/`.

### D6. Personal data in run output

- A custom reporter replaces `list`: it prints test status and redacted error text only. No HTML report, traces or videos; `outputDir` is `e2e/.local/artifacts/`, where a failed test leaves one screenshot and Playwright's error context.
- The redactor covers signed web-app fields, every value from the local `.env`, the session string, and the owner's first name, username and id from `users.getFullUser` at run start.
- Checks assert on bot replies without printing them. Test titles use no chat titles or names.
- `.dockerignore` gets `e2e/`, so a local `docker build` cannot copy the session into an image.

### D7. Environment guards

- **Stage:** the run sends messages only to the test group and the private chat with the stage bot, and changes settings only of the test group. The toggle check saves the original value and restores it in `finally`. The air-raid checks read `features.airRaidAlert` from the API first and skip with a note when it is true.
- **Production:** needs `E2E_PROD_CONFIRM=yes` on the command line of that run; the file value is ignored, so a stored yes cannot start a later run. On production the client is a proxy that refuses every request that sends or changes data, whichever helper calls it. A page fixture routes `**/api/**` for every production test: it lets GET, HEAD and OPTIONS through, aborts any other method, and the run fails on any aborted request. Opening the web app can still refresh a stored chat title, as for any admin; the README states this.
- **Test group:** a supergroup created once by `e2e:setup-group`; its id is stored in Bot API form (`-100<id>`). The script makes the stage bot an admin and sends `/settings` there, then exits with no change when a group id is already set.

## Risks / Trade-offs

- [The session gives full access to the owner's account] –> `0600` file, gitignored and docker-ignored, never printed; login only in the owner's terminal; `e2e:logout` when the owner says.
- [A future `teleproto` or `cifrante` release could take the session] –> exact pin, lockfile, review before any upgrade.
- [`initData` has no expiry on the bot side] –> it never leaves memory and redacted output; production runs only with a valid certificate; the API gap goes to a separate change.
- [Telegram limits an account that sends many messages] –> a few messages per run, `floodSleepThreshold`, no spam-like content.
- [The web-app UI changes and selectors break] –> selectors use visible text and routes.

## Migration Plan

Nothing deploys. Rollback is removing `e2e/`, the scripts, the dev dependencies and the ignore lines.
