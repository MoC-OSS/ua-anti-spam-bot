# updates-broadcast Specification

## Purpose

The creator's `/updates` broadcast to every supergroup and private chat runs as one durable Redis job that a worker sends outside the update handlers, survives restarts and deploys, never sends a chat twice, and starts only after explicit confirmation in the creator's private chat, with test and dry-run modes.

## Requirements

### Requirement: Broadcast job in Redis
Approving `/updates` SHALL store one broadcast job in Redis with the text, the entities, the mode, the bot id and the creator's chat id, and queues of target chat ids: supergroups and then private chats where the bot is not removed. The handler SHALL reply without waiting for the sending. A second job SHALL NOT start while one exists.

#### Scenario: Approve
- **WHEN** the creator approves the broadcast
- **THEN** the bot stores the job, replies that the broadcast started with the number of target chats, and the worker starts sending

#### Scenario: Second broadcast while one runs
- **WHEN** the creator approves another broadcast while a job exists
- **THEN** the bot replies that a broadcast already runs and stores nothing

### Requirement: Nothing is sent without a running job
The worker SHALL send only for a job in the running state that the same bot created. A job that is still being prepared SHALL send nothing; when a prepare step was interrupted, the bot SHALL delete that job and tell the creator that nothing was sent.

#### Scenario: Restart during preparation
- **WHEN** the bot restarts while it fills the queues of a new job
- **THEN** on startup it deletes the job, sends no broadcast message, and tells the creator

#### Scenario: Job of another bot
- **WHEN** the worker finds a job created by another bot id in the same Redis
- **THEN** it sends nothing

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

### Requirement: Resume after restart
The job SHALL survive a restart or deploy. On startup the worker SHALL continue a running job from the queue. A chat whose send was in progress during a crash SHALL be skipped and counted as unknown, so no chat receives the message twice.

#### Scenario: Stale job
- **WHEN** the bot starts and finds a running job whose last step is older than 15 minutes
- **THEN** it sets the job to paused, sends nothing, and asks the creator to resume or cancel

#### Scenario: Deploy during a broadcast
- **WHEN** the bot task stops and a new task starts during a broadcast
- **THEN** the new task tells the creator it resumes, sends to the chats left in the queue, and no chat receives the message twice

### Requirement: One sender
Only the process that holds the broadcast lease SHALL prepare a job, change it or send. The worker SHALL renew the lease while it runs, SHALL stop sending when it cannot renew it, and SHALL try to take a free lease while a job exists.

#### Scenario: Two bot processes
- **WHEN** two processes run against the same Redis during a broadcast
- **THEN** only one of them sends

### Requirement: Pace and delivery errors
The worker SHALL send at most 5 messages per second. It SHALL retry a 429 after `retry_after` up to 5 times, skip and count a chat that blocked or removed the bot or no longer exists, and count other errors as failed without retrying them.

#### Scenario: Bot blocked
- **WHEN** a chat returns 403
- **THEN** the worker counts it as blocked and continues with the next chat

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

### Requirement: Stop on SIGTERM
On SIGTERM the worker SHALL finish the current send, keep the queue and release the lease.

#### Scenario: Task stop
- **WHEN** ECS stops the bot task during a broadcast
- **THEN** the worker stops within the stop timeout and the queue keeps the unsent chats
