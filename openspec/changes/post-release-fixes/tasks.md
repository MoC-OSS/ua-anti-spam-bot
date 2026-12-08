# Tasks

## 1. Clean shutdown

- [x] 1.1 Add `createShutdown` in `src/bot/shutdown.ts` (ordered steps, logged failures, `exit(0)`, 10 s timeout with `exit(1)`, one run per process) and verify `tests/bot/shutdown.spec.ts` covers order, a failing step, idempotence and the timeout
- [x] 1.2 Return the `http.Server` from `startHealthCheckServer` and verify `tsc --noEmit` passes
- [x] 1.3 Wire the steps in `src/bot/index.ts` (runner, broadcast worker, HTTP server, alarm service, Redis client) with `process.on('SIGINT' | 'SIGTERM')` and verify `npm run lint` passes
- [x] 1.4 Add `buildShutdownSteps` (runner and worker in parallel, server when listening, alarm step only with alarms on, Redis `close()` or `destroy()`) and verify `tests/bot/shutdown.spec.ts` covers order, skip guards and the alarm-off list
- [x] 1.5 Register the signal handlers before the async startup and fill the resources as they start; give `notify` its own `Api` with a 5 s timeout; verify `tsc --noEmit` passes

## 2. Backend address

- [x] 2.1 Add `BACKEND_PROTOCOL` (`http` | `https`, default `http`) to `src/shared/config/env.schema.ts` and document it in `.env.template`; verify `tests/shared/config/env.schema.spec.ts` checks the default, blank and upper-case values, and rejects another value
- [x] 2.2 Add `getBackendUrl` in `src/shared/config/backend-url.ts` and verify `tests/shared/config/backend-url.spec.ts` checks the default `http://localhost:3000` and the `https` address
- [x] 2.3 Use the helper in `message.handler.ts`, `nsfw-filter.composer.ts`, `delete-swindlers.middleware.ts` and `parse-video-frames.middleware.ts`, and verify no `http://${environmentConfig.HOST}` is left in `src/`

## 3. Broadcast texts

- [x] 3.1 Pass `finished` or `cancelled` to `updates-summary` and localize it in `en.ftl` and `uk.ftl`; verify the worker unit test and the integration spec expect the new status
- [x] 3.2 Add `updates-button-test-me` in both locales and pick the test-button key from `getTestTargets()`; verify `updates.command.spec.ts` checks both labels and `updates.menu.spec.ts` renders the menu with both target sets against fixed locale keys and keeps callback data within 64 bytes
- [x] 3.3 Report progress only for jobs with 10 or more targets; verify a worker unit test for 9 and 10 targets and an integration test for a small job

## 4. Redis in CI

- [x] 4.1 Add a `redis:7-alpine` service and `REDIS_TEST_URL` to the `tests` job in `.github/workflows/tests.yml`; verify locally with `docker compose up -d redis` and `REDIS_TEST_URL=redis://localhost:6379 npx vitest run tests/integration` (no skipped tests), then stop the container

## 5. Verification

- [x] 5.1 Run `npm run lint` (ESLint, `tsc`, tests) and `openspec validate post-release-fixes`, and verify both pass

## Workflow follow-up

- After the production release, set `BACKEND_PROTOCOL=https` and `PORT=443` in the bot task definition.
- Archive this change once it merges.
