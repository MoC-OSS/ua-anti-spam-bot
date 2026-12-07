# Tasks

## 1. Bot: chat-settings helper

- [x] 1.1 Add `src/server/chat-settings.util.ts` with the default chat settings and `withLockedAlarmSettings(incoming, stored, isAlarmEnabled)`; verify with `tests/server/chat-settings.util.spec.ts` covering alerts on, alerts off with stored settings, and alerts off with no stored session
- [x] 1.2 Add `ChatFeatures` (`airRaidAlert: boolean`) to `src/shared/types/session.ts` and `features` to `ChatData`; verify `npm run lint:type-check` passes

## 2. Bot: API endpoints

- [x] 2.1 `GET /api/chats/:id` returns `features.airRaidAlert = !DISABLE_ALARM_API` and uses the shared defaults; verify with `tests/server/api.router.spec.ts` (supertest) for both switch states, including empty `regions`/`alerts` while off
- [x] 2.2 `PUT /api/settings` saves `withLockedAlarmSettings(...)` built from the stored chat session; verify with `tests/server/api.router.spec.ts` that alarm fields are kept while off, saved while on, and other settings are saved in both states

## 3. Web app (`ua-anti-spam-bot-fe`, branch `feature/UABOT-113-update-air-raid-region-selection`)

- [x] 3.1 Repair the Karma setup (`app.component.spec.ts`, missing test providers in existing specs); verify `npx ng test --watch=false --browsers=ChromeHeadless` runs with zero failures
- [x] 3.2 Add `features?: ChatFeatures` to `ChatDetails` and `isAirRaidAlertAvailable(details)`; verify with a spec covering `true`, `false` and missing `features`
- [x] 3.3 Render the "Повітряна Тривога" item in the chat settings list only when the feature is available; verify with a `ChatSettingsComponent` spec for on, off and missing
- [x] 3.4 Add the `airRaidAlertGuard` `CanActivateFn` to the `raid-alert-settings` route; verify with a guard spec for loaded details (on/off), details of another chat, and nothing loaded yet
- [x] 3.5 Check in a local run with a mocked API (Playwright) that the entry is hidden and `/chat/<id>/raid-alert-settings` redirects to `/chat/<id>` while off, and that the page opens while on

## 4. Verification

- [x] 4.1 Bot: `npm run lint` (ESLint, `tsc`, Vitest) passes
- [x] 4.2 Web app: `npm run lint`, `npx ng test --watch=false --browsers=ChromeHeadless` and `npm run build` pass

## Workflow follow-up

- Push both branches and open pull requests into `develop`; the user merges them (bot first).
- The user checks the stage web app in Telegram and releases `develop` to production.
