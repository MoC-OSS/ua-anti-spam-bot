## MODIFIED Requirements

### Requirement: Error report to the logs chat
An error report sent to the logs chat SHALL escape HTML in the error message and stack trace and SHALL mask secrets in them. The bot SHALL send at most one report per error message per 60 s and at most 5 reports per 60 s in total. An error over the limit SHALL still be logged. A failed report send SHALL be logged with the reason `LOGS_CHAT_REPORT`.

#### Scenario: Stack trace with angle brackets
- **WHEN** an error stack holds `<anonymous>`
- **THEN** the report reaches the logs chat with `&lt;anonymous&gt;` in its text

#### Scenario: Logs chat switched off
- **WHEN** `DISABLE_LOGS_CHAT` is on and a handler fails
- **THEN** the error is logged and no report reaches the logs chat

#### Scenario: Burst of one error
- **WHEN** a handler fails with the same message twice within 60 s
- **THEN** both errors are logged and one report reaches the logs chat

#### Scenario: Burst of different errors
- **WHEN** handlers fail with 6 different messages within 60 s
- **THEN** all 6 errors are logged and 5 reports reach the logs chat

### Requirement: Backend-unavailable repeat limit
The bot SHALL log a backend-unavailable error, and a failed logs-chat report send, at most once per 60 s for each of these reasons. The next logged line for the reason SHALL hold the number of lines suppressed since the last one.

#### Scenario: Burst of backend errors
- **WHEN** the backend fails 5 times within 60 s
- **THEN** one line is logged in that minute, and the first line after it holds `suppressed: 4`

#### Scenario: Logs chat rate limit
- **WHEN** 3 report sends fail with 429 within 60 s
- **THEN** one `LOGS_CHAT_REPORT` line is logged in that minute
