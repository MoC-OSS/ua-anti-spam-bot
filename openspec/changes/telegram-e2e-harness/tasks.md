# Tasks

## 1. Setup

- [x] 1.1 Review the pinned `teleproto` 1.236.0 and `cifrante` 0.8.1 tarballs and their direct dependencies for install scripts and non-Telegram network or file access, and record the verdict in design.md D2
- [x] 1.2 Add `e2e/.local/` to `.gitignore` and `e2e/` to `.dockerignore`, add `teleproto@1.236.0` (exact) and `@playwright/test` as dev dependencies, install Chromium, and verify `git check-ignore e2e/.local/.env` matches and `package.json` has no range on `teleproto`
- [x] 1.3 Include `e2e/**` in ESLint and `tsconfig.json` (Vitest stays on `tests/**`), and verify `npm run lint` passes

## 2. Harness core

- [x] 2.1 Add the config loader for `e2e/.local/.env` with per-environment values, the production opt-in and the stage-only certificate override; Vitest tests cover a missing value, a bad API id, production without the opt-in and production with the override
- [x] 2.2 Add the redactor for signed web-app fields and literal values; Vitest tests cover a URL fragment, decoded init data, JSON error text and short values
- [x] 2.3 Add the Telegram client wrapper (string session file `0600` in a `0700` folder, `floodSleepThreshold`, log level none, refuses sends on production, stops when the session file is missing) and the web-app URL helper; Vitest tests cover the production send refusal and the missing session
- [x] 2.4 Add `e2e:login` and `e2e:logout` with hidden input for the phone, code and password; verify by the owner's login in their own terminal and by the session file mode

## 3. Stage checks

- [x] 3.1 Add the Playwright config (projects `stage` and `prod`, `outputDir` `e2e/.local/artifacts`, no traces, videos or HTML report), the redacting reporter, the per-project fixture and the certificate warning line; verify a deliberately failing check shows only redacted text and the warning
- [x] 3.2 Add `e2e:setup-group` (supergroup, stage bot as admin, `/settings`, id in Bot API form written to the local `.env`, no change on a second run); verify the stage web app lists the group
- [x] 3.3 Add the web-app checks: the chat list holds the test group, and while `features.airRaidAlert` is false the settings page has no air-raid entry and the air-raid route returns to the chat settings page; verify with `npm run e2e:stage`
- [x] 3.4 Add the toggle check that restores the original value in `finally`; verify with `npm run e2e:stage` and the setting's value after the run
- [x] 3.5 Add the `/help` reply check in the private chat with the stage bot, asserting without printing the reply; verify with `npm run e2e:stage`

## 4. Production smoke

- [x] 4.1 Add the production route guard (GET, HEAD and OPTIONS pass, other methods abort and fail the run); Vitest tests cover each method
- [x] 4.2 Add the production smoke (web app opens, chat list loads, one chat opens, no message sent); verify that `npm run e2e:prod` stops before any network call without the opt-in and with the certificate override, then run it once when the production certificate is valid

## 5. Docs and verification

- [x] 5.1 Write `e2e/README.md` (my.telegram.org setup, login in your own terminal, group setup, runs, production side effects, logout, what stays local) and a short e2e section in `CLAUDE.md`; verify each documented command runs as written
- [x] 5.2 Verify that `git status` shows no file from `e2e/.local/`, and that `git grep` finds no value from `e2e/.local/.env` (bot usernames included), no phone number and no `tgWebAppData` value in tracked files, the diff or the PR text
- [x] 5.3 Run `npm run lint` and verify it passes

## Workflow follow-up

- Open a pull request into `develop`, merge it, and check the stage pipeline.
- Archive the change after the merge.
- Run `npm run e2e:logout` when the owner asks.
- Propose a separate change for the `auth_date` and chat-ownership checks in the bot API.
