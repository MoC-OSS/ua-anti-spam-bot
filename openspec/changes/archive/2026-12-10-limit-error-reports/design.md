# Design

## Decisions

- **Limit by message and in total.** A burst often repeats one error (same message), so the per-message limit stops most of it. The total cap of 5 per 60 s covers bursts of different errors. Telegram allows about 20 messages per minute in one group, and each report is 2 messages, so 5 reports stay under that limit.
- **State in memory.** The limit is per bot process. One bot task runs in each environment, so no shared store is needed.
- **Reuse the repeat limit** of `handleError` for failed report sends, with the reason `LOGS_CHAT_REPORT`, the same way as `API_DOWN`.
