# Proposal

## Why

Error reports reach the logs chat since the HTML escaping fix. Each failed handler sends two messages there: the report text and the context file. A burst of handler errors (for example 50 errors in one minute during a spam wave) sends about 100 messages to one chat. Telegram answers with `429: Too Many Requests`, and each 429 becomes one more error log line. Production logged 58 such lines in the first 3 hours after the release.

## What Changes

- The logs-chat error report has a send limit: one report per error message per 60 s, and at most 5 reports per 60 s in total. Errors over the limit are still logged; only the logs-chat report is skipped.
- A failed report send is logged with the reason `LOGS_CHAT_REPORT`, at most once per 60 s, with the count of suppressed lines.

## Capabilities

### Modified Capabilities

- `error-logging`: the logs-chat report gets a send limit, and failed report sends get the repeat limit.

## Impact

- `src/shared/utils/error-handler.util.ts`, `tests/shared/utils/error-handler.util.spec.ts`.
