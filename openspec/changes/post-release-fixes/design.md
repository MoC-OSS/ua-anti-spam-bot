# Design

## Context

See proposal.md for the reasons. The facts that shape the approach:

- `src/bot/index.ts` handles SIGTERM and SIGINT with `process.once`. The handler stops the grammY runner and the broadcast worker, but the Express server from `startHealthCheckServer`, the Redis client in `@db/redis.client`, the alarm subscriber, the NSFW worker thread and several `setInterval` timers (dynamic storage, spam media groups) keep the event loop open. ECS waits 30 s and kills the task with exit code 1.
- The bot reads `HOST` and `PORT` to call the ML backend, and the ML server reads the same two variables to listen. On production `HOST` is a public domain behind the ALB, and the ALB answers port 80 with a 301 to HTTPS.
- The broadcast worker passes the raw job state to `updates-summary`, so a finished job shows `running`.

## Goals / Non-Goals

**Goals:**
- One shutdown function that the unit tests check without a network: order, idempotence, time limit.
- One place that builds the backend address.

**Non-Goals:**
- Closing every timer and worker thread one by one. `process.exit(0)` ends them after the steps that own external state are done.
- A shutdown for the ML server (`src/server/index.ts`) or the userbot.
- A full-URL variable for the backend.

## Decisions

### Shutdown as a list of named steps
`createShutdown({ steps, timeoutMs, exit })` in `src/bot/shutdown.ts` returns a function that the signal handlers call. It runs the steps one after another, logs a failed step and continues, then calls `exit(0)`. A timer started on the first call calls `exit(1)` after `timeoutMs` (10 s). The function stores its first promise and returns that promise on every later call, so a second signal runs nothing again. The entry point registers the handler with `process.on`, so a second signal reaches this guard and does not fall back to the default handler, which would kill the process with the signal.

Alternatives: closing resources inline in `index.ts` (cannot be tested without starting the bot); a library such as `http-terminator` (one more dependency for one server).

### Step order
1. Stop the runner: no new updates start.
2. Stop the broadcast worker: it ends the current send, keeps the queue and releases the lease. It needs Redis, so it runs before Redis closes.
3. Close the HTTP server: `server.close()` waits for requests in flight and, on Node 19 and later, closes idle keep-alive connections.
4. Disable the alarm service: disconnects the alarm subscriber when there is one.
5. Quit the main Redis client (`QUIT` waits for pending commands), only when it is open.
6. `exit(0)`.

`startHealthCheckServer` returns the `http.Server` next to the Express app, so the entry point can close it.

### Backend address helper
`getBackendUrl(config)` in `src/shared/config/backend-url.ts` returns `${BACKEND_PROTOCOL}://${HOST}:${PORT}`. `BACKEND_PROTOCOL` sits in the server variables of `env.schema.ts` as `z.enum(['http', 'https']).default('http')`, next to `HOST` and `PORT`. The four callers keep their module-level `host` constant and build it with the helper. With the default the address is the same string as before.

Alternative: a `BACKEND_URL` variable. It would duplicate `HOST` and `PORT`, which the ML server still needs for `listen`.

### Summary status
The worker maps the job state to `finished` or `cancelled` before it calls `updates-summary`. Both locales select the text with a Fluent selector on `$status`. The key and its other parameters stay the same.

### Test button label
The button text is a function of the context, so it reads `getTestTargets()` when the menu renders: `updates-button-test` when the logs chat is a target, `updates-button-test-me` otherwise. The callback data holds the menu id, the button index and the draft id, not the label, so it stays within 64 bytes.

### Progress threshold
`MIN_PROGRESS_TARGETS = 10` in the worker. Below it the send loop reports no progress; at or above it the 10 % step stays.

### Redis in CI
The `tests` job gets a `redis:7-alpine` service on port 6379 with a `redis-cli ping` health check, and the test step sets `REDIS_TEST_URL=redis://localhost:6379`. The integration spec reads only `REDIS_TEST_URL`, uses DB 0 of that URL and deletes its own fixed broadcast keys before each test, so a throwaway service container is safe.

## Risks / Trade-offs

- [A web-app API request runs longer than 10 s during shutdown] → The process exits with code 1. ECS still gets a stop well under its 30 s limit, and the web app retries the call.
- [`process.exit(0)` ends the NSFW worker thread during a prediction] → The update in progress is lost. Telegram redelivers updates the runner did not confirm.
- [`PORT=443` on production also changes the port the ML server listens on, if the backend task reads the same value] → The bot and backend task definitions are separate; set `PORT=443` and `BACKEND_PROTOCOL=https` only in the bot task definition.

## Migration Plan

1. Merge into `develop`. Stage keeps the default `http` and behaves as before, except for the clean exit.
2. After the production release, set `BACKEND_PROTOCOL=https` and `PORT=443` in the bot task definition and deploy it.
3. Rollback: remove the two variables; the address returns to `http://HOST:PORT`.
