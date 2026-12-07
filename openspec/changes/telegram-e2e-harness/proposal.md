# Proposal

## Why

Stage and production checks of the bot and its web app are manual today. The web app authenticates with Telegram `initData`, which only a real Telegram account can get, so no automated test reaches the deployed web app and the real API together. A repeatable local harness lets the owner and agents check stage after each deploy and run a read-only smoke on production.

## What Changes

- Add a local-only Telegram end-to-end harness under `e2e/` in this repository.
- A `teleproto` client signs in as the owner's Telegram account once, by a login script that the owner runs in their own terminal. Credentials, the session and run output stay in a folder that git and Docker builds ignore.
- The harness asks Telegram for the signed web-app URL of the bot under test and opens it in headless Playwright, so the web app calls the real bot API with real authorization.
- A setup command creates one stage test group (a supergroup with the stage bot as admin) and keeps its id locally for later runs.
- Stage run: web-app checks (chat list, chat settings, hidden air-raid alerts, one setting toggled and restored) and a `/help` check in the private chat with the stage bot.
- Production run: a smoke that needs an explicit opt-in and a valid certificate, sends no Telegram message and blocks every API request other than GET, HEAD and OPTIONS. Opening the web app can still refresh a stored chat title, as it does for any admin.
- A logout script ends the MTProto session and deletes the local session file.
- Spam-filter checks stay out of scope: the bot skips messages from chat admins, and the owner's account is the admin of the test group.
- The harness does not run in `npm test`, the `pre-push` hook or any pipeline. ESLint and `tsc` cover its code.

## Capabilities

### New Capabilities

- `telegram-e2e-harness`: local end-to-end checks of the deployed bot and web app through a real Telegram account, with the guards that keep credentials and personal data on the owner's machine.

### Modified Capabilities

None.

## Impact

- New folder `e2e/` (code, config, docs) and gitignored `e2e/.local/` (credentials, session, run output); `.dockerignore` excludes `e2e/`.
- New dev dependencies `teleproto` (pinned to an exact version) and `@playwright/test`, plus a local Chromium download. `src/userbot` keeps `@mtproto/core`.
- `package.json` scripts `e2e:login`, `e2e:logout`, `e2e:stage`, `e2e:prod`. ESLint and `tsconfig.json` start to cover `e2e/`; Vitest keeps `tests/**` only.
- Stage: the run writes only to the test group and the private chat with the stage bot, and restores the setting it changes. Production: opt-in, no setting change; it can refresh a stored chat title. No deployed code changes, so the web app needs no change.
