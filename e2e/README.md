# Telegram e2e harness

Local checks of the deployed bot and web app through the owner's Telegram account. A
`teleproto` client asks Telegram for the signed web-app URL, and headless Playwright opens
it, so the web app calls the real bot API with real authorization. The harness runs only
on the owner's machine: not in `npm test`, `pre-push` or any pipeline.

## What stays local

`e2e/.local/` is ignored by git and by Docker builds. It holds:

| Path                | Content                                                                 |
| ------------------- | ----------------------------------------------------------------------- |
| `.env`              | API id and hash, bot usernames, test chat id, switches                  |
| `session/owner.txt` | the Telegram session (mode `0600`); it gives full access to the account |
| `owner-ids.json`    | the owner's names and id, so the reporter can hide them                 |
| `artifacts/`        | screenshot and error context of a failed check                          |

The reporter prints test status and errors only, with signed web-app data, every value
from `.env`, the session and the owner's identifiers replaced by `[REDACTED]`. Bot replies
are counted, never printed. Tracked files name the bots only as "the stage bot" and "the
production bot".

## Setup

1. Create an app at <https://my.telegram.org> (API development tools).
2. Copy `e2e/env.example` to `e2e/.local/.env` and fill in the API id and hash and both bot
   usernames.
3. Log in **in your own terminal**, so the phone, code and password never reach an agent
   conversation. All three are hidden and nothing but the session is stored:

   ```bash
   npm run e2e:login
   ```

   The session shows up in Telegram's device list as `ua-anti-spam-bot e2e harness`.

4. Create the stage test group once. The command creates a supergroup, makes the stage bot
   an admin, sends `/settings` so the bot links the group to you, and writes its id to
   `.env`. Later runs reuse the group:

   ```bash
   npm run e2e:setup-group
   ```

## Runs

```bash
npm run e2e:stage
```

Stage checks: the chat list holds the test group; while `features.airRaidAlert` is false
the settings page has no air-raid entry and the air-raid route returns to the chat
settings; one setting is toggled, saved and restored; the stage bot answers `/help` in the
private chat. Writes go only to the test group and that private chat.
`E2E_IGNORE_HTTPS_ERRORS=true` lets the stage run pass an expired certificate and prints a
warning.

```bash
E2E_PROD_CONFIRM=yes npm run e2e:prod
```

Production smoke: the web app lists your chats and opens one. The opt-in comes only from
the command line of that run, never from `.env`, and the run needs a valid certificate
(`E2E_IGNORE_HTTPS_ERRORS` must be empty). The client refuses every Telegram request that
sends or changes data, and the browser aborts every API request other than GET, HEAD and
OPTIONS. Opening the web app can still refresh a stored chat title, as it does for any
admin.

## Logout

```bash
npm run e2e:logout
```

It ends the session on Telegram's side, then deletes `session/owner.txt`. When Telegram
does not confirm, the file stays so you can retry. Check Settings -> Devices afterwards.

## Dependencies

`teleproto` is pinned to an exact version: it has one publisher and no npm provenance, and
it holds the session. Review the new tarball before any upgrade.
