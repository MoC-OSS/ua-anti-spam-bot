# Spec Delta

## MODIFIED Requirements

### Requirement: Modes
The confirmation menu SHALL offer live, test and dry-run modes and cancel. Live sends to every target chat. Test sends only to the creator's private chat and, on production with the logs chat switched on, the logs chat. The test button SHALL name exactly these test targets. Dry run runs the full job loop and counts every target as sent without any Telegram call.

#### Scenario: Dry run
- **WHEN** the creator starts a dry run
- **THEN** the worker processes every target chat, makes no `sendMessage` call, and reports the counts and the time a live run would take

#### Scenario: Test audience
- **WHEN** the creator starts a test run
- **THEN** only the creator's private chat receives the message, and on production also the logs chat

#### Scenario: Test button with the logs chat
- **WHEN** the bot runs on production and `DISABLE_LOGS_CHAT` is `false`
- **THEN** the test button says that the message goes to the creator and the logs chat

#### Scenario: Test button with the logs chat switched off
- **WHEN** `DISABLE_LOGS_CHAT` is `true`, or the bot runs outside production
- **THEN** the test button says that the message goes only to the creator

#### Scenario: Live needs a second confirmation
- **WHEN** the creator presses "Send to all"
- **THEN** the bot asks again with the number of chats and starts nothing until the creator confirms

#### Scenario: Outside the creator's private chat
- **WHEN** the broadcast flow runs in any chat other than the creator's private chat
- **THEN** no job starts

### Requirement: Control and progress
The creator SHALL be able to see the progress with `/updates_status`, stop the job with `/updates_cancel` and continue a paused job with `/updates_resume`. These commands SHALL act only on a job of the same bot. For a job with 10 or more target chats, the worker SHALL report progress to the creator about every 10 %. For a job with fewer than 10 target chats, the worker SHALL send no progress message. At the end the worker SHALL send a summary with sent, blocked, failed and unknown counts and a localized result: finished when every target was processed, cancelled when the creator stopped the job.

#### Scenario: Cancel
- **WHEN** the creator sends `/updates_cancel` during a broadcast
- **THEN** the worker sends no further message, and the creator gets the summary of what was sent with the result cancelled

#### Scenario: Finished job
- **WHEN** the worker processed every target chat
- **THEN** the creator gets the summary with the result finished

#### Scenario: Small job
- **WHEN** a job has fewer than 10 target chats
- **THEN** the creator gets no progress message, only the summary

#### Scenario: Large job
- **WHEN** a job has 10 or more target chats
- **THEN** the creator gets a progress message each time another 10 % of the chats is processed, and no progress message at 100 %
