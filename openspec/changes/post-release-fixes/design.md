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
`createShutdown({ steps, timeoutMs, exit })` in `src/bot/shutdown.ts` returns a function that the signal handlers call. It runs the steps one after another, logs a failed step and continues, then calls `exit(0)`. A timer started on the first call calls `exit(1)` after `timeoutMs` (10 s). The function stores its first promise and returns that promise on every later call, so a second signal runs nothing again. The entry point registers the handler with `process.on` right after the configuration check, before the async startup, so a stop during model loading also takes this path. A second signal reaches the guard and does not fall back to the default handler, which would kill the process with the signal.

### Steps built from what has started
`buildShutdownSteps({ resources, isAlarmEnabled, disableAlarm, redis })` returns the step list. `resources` is one object that startup fills in as each part becomes available (`server`, `runner`, `broadcastWorker`). Each step reads it when it runs and skips what never started, so a stop with nothing started exits with code 0. The alarm step exists only when `DISABLE_ALARM_API` is `false`. The unit tests check the order, the skip guards and the alarm-off list without a network.

Alternatives: closing resources inline in `index.ts` (cannot be tested without starting the bot); a library such as `http-terminator` (one more dependency for one server).

### Step order
1. Stop the runner and the broadcast worker in parallel (`Promise.allSettled`). The runner stop ends its current `getUpdates` call and no new updates start; it does not wait for handlers that run. The worker ends the current send, keeps the queue and releases the lease. In parallel, a slow runner stop does not take the worker's time. Both need Redis, so they end before Redis closes. A failure of either is reported after both end.
2. Close the HTTP server when it listens: `server.close()` waits for requests in flight and, on Node 19 and later, closes idle keep-alive connections.
3. Disable the alarm service (only with the alarm integration on): disconnects the alarm subscriber when there is one.
4. Close the main Redis client: `close()` when it is ready (it waits for pending commands), `destroy()` when it is open but not ready, because a reconnecting client would hold `close()` in its offline queue. Nothing when it never opened.
5. `exit(0)`.

The worker sends its creator messages (`notify`) through its own `Api` with a 5 s timeout, so a slow Telegram call during the stop, for example the summary after the job was removed, ends inside the 10 s limit. grammY's default timeout is 500 s.

`startHealthCheckServer` returns the `http.Server` next to the Express app, so the entry point can close it.

### Backend address helper
`getBackendUrl(config)` in `src/shared/config/backend-url.ts` returns `${BACKEND_PROTOCOL}://${HOST}:${PORT}`. `BACKEND_PROTOCOL` sits in the server variables of `env.schema.ts` as `z.enum(['http', 'https']).default('http')`, next to `HOST` and `PORT`. A preprocess step trims and lower-cases the value and treats a blank value as unset, so `BACKEND_PROTOCOL=` from `.env.template` gives `http` and `HTTPS` gives `https`. The four callers keep their module-level `host` constant and build it with the helper. With the default the address is the same string as before.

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
- [`process.exit(0)` ends handlers that still run, for example an NSFW prediction] → `runner.stop()` does not wait for running handlers. Telegram re-sends only the last batch whose offset the runner did not confirm; updates from earlier batches that were still in a handler are lost. The old process, killed by ECS, behaved the same way.
- [`PORT=443` on production also changes the port the ML server listens on, if the backend task reads the same value] → The bot and backend task definitions are separate; set `PORT=443` and `BACKEND_PROTOCOL=https` only in the bot task definition.

## Migration Plan

1. Merge into `develop`. Stage keeps the default `http` and behaves as before, except for the clean exit.
2. After the production release, set `BACKEND_PROTOCOL=https` and `PORT=443` in the bot task definition and deploy it.
3. Rollback: remove the two variables; the address returns to `http://HOST:PORT`.
