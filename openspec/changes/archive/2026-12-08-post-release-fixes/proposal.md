# Proposal

## Why

The first production release of the durable broadcast showed four defects. The bot task does not exit on SIGTERM, so ECS kills it after 30 s with exit code 1 on every deploy. On production the bot cannot reach the ML backend, because it always calls it over `http` and the ALB redirects port 80 to `https`, which turns the POST into a GET and returns 404. The broadcast messages show a wrong status, a wrong test-button label and too many progress messages. The Redis integration tests of the broadcast never run in CI.

## What Changes

- On SIGTERM or SIGINT the bot process stops the runner and the broadcast worker, closes its HTTP server, disconnects its Redis clients and exits with code 0. A hung shutdown exits with code 1 after 10 s. A second signal does not start a second shutdown.
- A new environment variable `BACKEND_PROTOCOL` (`http` or `https`, default `http`) sets the protocol of the ML backend address that the bot calls. One helper builds the address `<protocol>://HOST:PORT` for all four callers. The default address stays `http://HOST:PORT`. The ML server keeps listening on `HOST:PORT` as it does now.
- The broadcast summary shows "finished" or "cancelled" (localized) in place of the internal job state.
- The test-mode button names the real test targets: "me and the logs chat" only when the logs chat is a target, "only me" otherwise.
- The worker reports progress only for a job with 10 or more target chats, every 10 %.
- CI starts a `redis:7-alpine` service and sets `REDIS_TEST_URL`, so the Redis integration tests of the broadcast run on every pull request.

## Capabilities

### New Capabilities
- `bot-shutdown`: how the bot process stops on a termination signal: order, exit code, time limit and repeated signals.
- `ml-backend-address`: how the bot builds the address of the ML backend from `BACKEND_PROTOCOL`, `HOST` and `PORT`.

### Modified Capabilities
- `updates-broadcast`: the test-mode button label follows the test targets; progress messages need 10 or more targets; the summary shows a finished or cancelled status.

## Impact

- Code: `src/bot/index.ts`, `src/bot/bot-server.ts`, a new shutdown module in `src/bot/`, a new backend-address helper in `src/shared/config/`, the four backend callers in `src/bot/`, `src/services/broadcast/broadcast.worker.ts`, `src/bot/commands/private/updates.command.ts`, `src/locales/en.ftl` and `uk.ftl`, `.env.template`, `.github/workflows/tests.yml`.
- Stage: the bot task exits with code 0 on deploy. `BACKEND_PROTOCOL` is not set, so the backend address stays `http://HOST:PORT`.
- Production: after the release, the bot task definition needs `BACKEND_PROTOCOL=https` and `PORT=443`, so the bot calls the backend through the ALB over HTTPS. Without them the behavior stays as it is now. The backend service does not read `BACKEND_PROTOCOL`.
- Web app: no change. The API under `/api` does not change.
