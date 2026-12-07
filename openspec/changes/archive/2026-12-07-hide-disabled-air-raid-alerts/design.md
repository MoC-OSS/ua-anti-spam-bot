# Design

## Context

- The web-app API (`src/server/api.router.ts`) runs inside the bot process
  (`src/bot/bot-server.ts`, `/api`). The web app reads `GET /api/chats/:id` and writes
  `PUT /api/settings`.
- `DISABLE_ALARM_API` defaults to `true` (`src/shared/config/env.schema.ts`). Neither the
  stage nor the production task definition sets it, so alerts are off in both.
- `redisService.updateChatSettings` replaces `chatSettings` as a whole. The web app sends
  the whole settings object on every toggle (`ApiService.updateChatSettings`).
- The web app on `develop` reads `data.states`, which the API no longer returns. The
  web-app branch `feature/UABOT-113-update-air-raid-region-selection` already moves the
  types to `regions`/`alerts` and adds the hierarchical region picker.
- The web-app Karma suite does not compile on `develop` (`app.component.spec.ts` checks a
  removed `title` property).

## Goals / Non-Goals

**Goals:**

- One server-side switch decides whether air-raid alerts are visible and editable.
- The bot change is safe for the web app deployed today; the web-app change is safe for
  a bot that does not send `features` yet.

**Non-Goals:**

- Turning alerts on, or registering the Stfalcon webhook.
- Hiding the in-chat alarm menu of the bot: it is not wired to any command.
- Migrating alarm settings stored in the old `state` shape.

## Decisions

### 1. A `features` object in the chat details response

Response shape of `GET /api/chats/:id`:

```text
before: { chat, settings, regions, alerts }
after:  { chat, settings, regions, alerts, features: { airRaidAlert: boolean } }
```

`features.airRaidAlert = !environmentConfig.DISABLE_ALARM_API`. A `features` object (not
a top-level boolean) leaves room for other switches (`DISABLE_GOOGLE_API`) without a new
contract shape each time.

The web app deployed now ignores unknown fields, so it keeps working; its alarm page stays
as broken as it is today until the new web app ships.

Alternative: a separate `GET /api/features` endpoint. Rejected: one more request per page
and a second source the guard would need to coordinate with the chat details.

### 2. Server keeps stored alarm settings while alerts are off

A pure helper `withLockedAlarmSettings(incoming, stored, isAlarmEnabled)` in
`src/server/chat-settings.util.ts` returns the settings to save: when alerts are off it
copies `airRaidAlertSettings` and `disableChatWhileAirRaidAlert` from `stored` (or from
the defaults when the chat has none) over `incoming`. `PUT /api/settings` reads the chat
session with `redisService.getChatSession(id)` before it saves.

Alternative: reject the request with `400` when it carries alarm settings. Rejected: the
web app always sends the whole settings object, so every toggle of any setting would
fail.

Alternative: strip the alarm fields. Rejected: `updateChatSettings` replaces the whole
object, so stripping would delete stored alarm settings and break the session type.

The chat-settings defaults move from the route handler into the same helper module so the
`GET` and `PUT` handlers share them.

### 3. Web app: hide the entry and guard the route

- `ChatDetails` gets `features?: { airRaidAlert: boolean }`. A helper
  `isAirRaidAlertAvailable(details)` returns `details?.features?.airRaidAlert === true`.
- The chat settings list renders the "Повітряна Тривога" item only when the helper is
  `true`.
- A functional `CanActivateFn` on the `raid-alert-settings` child route resolves the chat
  details and returns `true` or a `UrlTree` to `/chat/<id>`. It uses the details already
  in `GroupSettingsService` when their `chat.id` matches the route's `id`; otherwise it
  loads them with `GroupSettingsService.getChat(id)`. Child-route guards run before the
  parent `SettingsContainerComponent` is created, so a direct link has no details loaded
  yet; waiting for the container's fetch would never complete.

Alternative: redirect from inside `RaidAlertSettingsComponent`. Rejected: the page would
render (and could throw on the missing data) before the redirect.

### 4. Repair the web-app test setup

Fix `app.component.spec.ts` and give the existing component specs the providers they need
(`HttpClientTestingModule`, `RouterTestingModule`, the shared services), so
`ng test --watch=false --browsers=ChromeHeadless` runs. The new helper, the guard and the
settings list get behavior specs.

## Risks / Trade-offs

- [A direct link to the alarm page loads the chat details twice: once in the guard,
  once in the container] → Acceptable: the route is hidden while alerts are off, so the
  double load happens only on a hand-typed address.
- [Admins who saved alarm settings before alerts were switched off keep them in Redis] →
  The server neither changes nor uses them while alerts are off; they apply again only if
  the switch is turned on, which is a deliberate opt-in.
- [Stage web app (old build) keeps its broken alarm page until the web-app PR merges] →
  Merge the web-app PR into `develop` right after the bot PR.

## Migration Plan

1. Merge the bot PR into `develop` → `stage` pipeline deploys the bot.
2. Merge the web-app PR into `develop` → `fe-stage` pipeline deploys the web app.
3. The user checks on stage: no alarm entry, direct link redirects, other settings save.
4. The user releases `develop` to `master` and `main`.

Rollback: revert the merge commit in the affected repository's `develop`. Each side
tolerates the other side's old version.
