# Proposal

## Why

Air-raid alerts are switched off on stage and production (`DISABLE_ALARM_API` defaults
to `true`), but the web app still shows the "Повітряна Тривога" settings page. On the
current API that page breaks (it reads a `states` field the API no longer returns), and
`PUT /api/settings` stores whatever alarm settings the web app sends. Chat admins must not
be able to pick a region or turn on alarm notifications while the feature is off, and the
bot must keep running unchanged.

## What Changes

- `GET /api/chats/:id` adds a `features` object: `features.airRaidAlert` is `true` only
  when `DISABLE_ALARM_API` is `false`. The field is additive; existing fields stay.
- `PUT /api/settings` keeps the chat's stored `airRaidAlertSettings` and
  `disableChatWhileAirRaidAlert` and ignores the incoming values for them while the
  feature is off. Other settings save as before.
- Web app (`ua-anti-spam-bot-fe`, branch `feature/UABOT-113-update-air-raid-region-selection`):
  - hides the "Повітряна Тривога" item in chat settings unless `features.airRaidAlert` is `true`;
  - guards the `raid-alert-settings` route and redirects to the chat settings page when
    the feature is off or `features` is missing;
  - ships the hierarchical region selection UI already on that branch, reachable only
    when the feature is on;
  - repairs the Karma test setup so the web-app tests run.

## Capabilities

### New Capabilities

- `air-raid-alert-availability`: how the server-side air-raid switch controls what the
  web-app API reports and accepts, and what the web app shows.

### Modified Capabilities

None.

## Impact

- Bot code: `src/server/api.router.ts`, `src/shared/types/session.ts`, a new helper in
  `src/server/`, tests under `tests/server/`.
- Web-app code: chat settings component, app routing, a new route guard, `ChatDetails`
  type, specs and the Karma setup.
- Stage: after the bot merges into `develop`, the API reports `airRaidAlert: false` and
  drops incoming alarm settings. The web app on stage (an old build) keeps working for
  every other setting; its alarm page stays broken until the web-app pull request merges
  into `develop`, which hides it.
- Production: no change until the user releases `develop` to `master` and `main`.
  Production's bot already has alarm subscriptions disabled; a web app without
  `features` in the response treats the feature as off.
- The web app must change: yes, in the same release as the bot or after it. The bot's
  change is safe for the web app deployed today.
