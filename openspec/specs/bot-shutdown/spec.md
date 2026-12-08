# bot-shutdown Specification

## Purpose
How the Telegram bot process stops on a termination signal, so that ECS sees a clean exit on every deploy and the broadcast keeps its at-most-once rules.

## Requirements

### Requirement: Clean exit on a termination signal
On SIGTERM or SIGINT the bot process SHALL stop taking updates and stop the broadcast worker at the same time, then close the HTTP server that serves the health check and the web-app API, then disconnect its Redis clients, and then exit with code 0. The process SHALL handle the signals from the start of its startup and SHALL skip each part that has not started yet. A step that fails SHALL be logged, and the next step SHALL still run.

#### Scenario: Deploy stops the task
- **WHEN** ECS sends SIGTERM to the bot task
- **THEN** the process stops the runner, stops the broadcast worker, closes the HTTP server, disconnects Redis and exits with code 0 before the ECS stop timeout

#### Scenario: Stop during startup
- **WHEN** ECS sends SIGTERM while the bot still loads its models
- **THEN** the process closes what has started so far and exits with code 0

#### Scenario: Slow runner stop
- **WHEN** the runner takes several seconds to stop
- **THEN** the broadcast worker stops and releases its lease in the same time, without waiting for the runner

#### Scenario: A step fails
- **WHEN** one shutdown step throws an error
- **THEN** the process logs the error, runs the remaining steps and exits with code 0

#### Scenario: Alarm integration switched off
- **WHEN** `DISABLE_ALARM_API` is `true` and the process gets SIGTERM
- **THEN** the shutdown has no alarm step and exits with code 0

#### Scenario: Redis reconnecting
- **WHEN** the Redis connection is down and the client reconnects during the shutdown
- **THEN** the process drops the client without waiting for it and exits with code 0

### Requirement: Shutdown time limit
The shutdown SHALL end within 10 seconds. When the steps do not end in that time, the process SHALL exit with code 1.

#### Scenario: A step hangs
- **WHEN** a shutdown step does not end within 10 seconds
- **THEN** the process logs the timeout and exits with code 1

### Requirement: One shutdown per process
A termination signal that arrives while the shutdown runs SHALL NOT start the shutdown steps again.

#### Scenario: Second signal
- **WHEN** the process gets SIGINT and then SIGTERM during the shutdown
- **THEN** each step runs once and the process exits once
