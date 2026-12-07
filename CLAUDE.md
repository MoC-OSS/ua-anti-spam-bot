# UA Anti Spam Bot — agent rules

The README covers setup and the directory map. This file holds only the rules that the
code does not show.

## Three services, one codebase

| Service | Entry point | Runs in ECS as |
|---|---|---|
| Telegram bot (grammY) and the REST API for the web app (`/api`, `BOT_PORT`) | `src/bot/index.ts` → `src/bot/bot-server.ts` | `bot` |
| ML server (`/process`, `/tensor`, `/swindlers`, `/image`, `/parse-video`) and the alarm webhook | `src/server/index.ts` | `backend` |
| Research userbot (MTProto) | `src/userbot/index.ts` | not deployed |

The web-app API is defined in `src/server/api.router.ts` but served by the bot process.
It is a contract with the web app (`ua-anti-spam-bot-fe`), which mirrors it in its
`src/app/shared/type/`. A response change must stay readable by the web app that is
deployed now: add fields, do not rename or remove them in the same release. A change that
needs the web app is one OpenSpec change here, with the web-app tasks in its `tasks.md`.

## Branches, commits, deploys

- Branch from `develop`: `feature|fix|hotfix|release/UABOT-<n>_<short_desc>`. `UABOT-0`
  is the number for work with no ticket. `pre-push` rejects other names.
- Commits: `type(UABOT-<n>): subject`, types from `.commitlintrc.json`.
- A merge into `develop` deploys stage; a merge into `master` deploys production. Open
  pull requests into `develop` only. Never push or open a pull request into `master`.

## Quality gate

Run before you say the work is done (`pre-push` runs the same):

```bash
nvm use            # Node from .nvmrc
npm run lint       # ESLint + tsc --noEmit + vitest
```

- Tests live in `tests/`, mirroring `src/`. Import through the `tsconfig.json` path
  aliases (`@bot/*`, `@services/*`, `@shared/*`, …), never deep relative paths.
- Coverage thresholds are 80 % (`npm run test:coverage`). Do not lower them or add
  `eslint-disable` to pass the gate.
- Bot behavior is tested with `grammy-testing` (an npm package); see existing specs under
  `tests/bot/` before you write a new one.

## Telegram e2e harness

`e2e/` checks the deployed stage and production bot and web app through the owner's
Telegram account (`npm run e2e:stage`, `npm run e2e:prod`). `e2e/README.md` describes
setup and runs. The owner runs `npm run e2e:login` in their own terminal, never through
an agent. `e2e/.local/` holds the session and other personal data: never print, copy or
commit anything from it, and name the bots only as "the stage bot" and "the production
bot" in tracked files. A production run needs the owner's yes for that run, given as
`E2E_PROD_CONFIRM=yes npm run e2e:prod`.

## Configuration and feature switches

- Every environment variable is declared and validated in `src/shared/config/`
  (`env.schema.ts`, `bot.schema.ts`, `server.schema.ts`) and documented in
  `.env.template`. Add a new variable in both places. Read config only through
  `environmentConfig`.
- `DISABLE_*` variables switch integrations off: `DISABLE_ALARM_API` (air-raid alarms,
  default `true`), `DISABLE_GOOGLE_API`, `DISABLE_LOGS_CHAT`. Code that touches a
  switched-off integration checks the switch first, so the service starts and runs
  without that integration's keys.
- User-facing text lives in `src/locales/uk.ftl` and `en.ftl` (Fluent). Ukrainian is the
  primary language.

## Secrets

`.env`, `.env.*` and `.env.real` hold real tokens. Never print their values, commit them
or copy them into specs, tests or pull requests. Use `.env.template` for names.

## OpenSpec

This repository hosts an OpenSpec root (`openspec/`). Check `openspec/specs/` and
`openspec/changes/archive/` before you change existing behavior: they record what the
behavior is and why. Plan a non-trivial change with `/opsx:propose`, implement it with
`/opsx:apply`, and archive it once it merges.
