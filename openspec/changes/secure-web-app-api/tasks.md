# Tasks

## 1. Signature and age

- [x] 1.1 Add the `auth_date` window, the required user id and the constant-time comparison to `verifyTelegramWebAppData`; Vitest tests in `tests/server/verify-telegram-web-app-data.spec.ts` cover fresh, stale, future, missing and non-integer `auth_date`, no user, bad hash, a hash with extra characters, the `signature` field and a missing header

## 2. Chat access

- [x] 2.1 Add `isNumericChatId` and `isChatAdministrator` in `src/server/chat-access.util.ts` with tests for canonical and non-canonical ids, creator, administrator, member, restricted, left, kicked and a logged Telegram error
- [x] 2.2 Check it first in `GET /api/chats/:id` and `PUT /api/settings`, and answer `400` for settings that are not an object; tests in `tests/server/api.router.spec.ts` cover `403` with no Telegram, alarm or Redis lookup, non-canonical ids, `400`, and `200` for an administrator
- [x] 2.3 Return after the empty-list answer in `GET /api/chats`; a test asserts no chat lookup and one answer

## 3. Stage checks

- [ ] 3.1 Add stage e2e checks: the test group gets `200`, an unknown chat gets `403` on `GET /api/chats/:id` and `PUT /api/settings`, and init data without its user gets `403`; verify with `npm run e2e:stage` after the stage deploy

## 4. Verification

- [ ] 4.1 Run `npm run lint` and verify it passes

## Workflow follow-up

- Open a pull request into `develop`, merge it, and check the stage pipeline and ECS rollout.
- Archive the change after the merge.
