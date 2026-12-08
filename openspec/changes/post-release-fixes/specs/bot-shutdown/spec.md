# Spec Delta

## Purpose

How the Telegram bot process stops on a termination signal, so that ECS sees a clean exit on every deploy and the broadcast keeps its at-most-once rules.

## ADDED Requirements

### Requirement: Clean exit on a termination signal
On SIGTERM or SIGINT the bot process SHALL stop taking updates, stop the broadcast worker, close the HTTP server that serves the health check and the web-app API, disconnect its Redis clients, and then exit with code 0. Each step SHALL run after the previous step ends. A step that fails SHALL be logged, and the next step SHALL still run.

#### Scenario: Deploy stops the task
- **WHEN** ECS sends SIGTERM to the bot task
- **THEN** the process stops the runner, stops the broadcast worker, closes the HTTP server, disconnects Redis and exits with code 0 before the ECS stop timeout

#### Scenario: A step fails
- **WHEN** one shutdown step throws an error
- **THEN** the process logs the error, runs the remaining steps and exits with code 0

#### Scenario: Alarm integration switched off
- **WHEN** `DISABLE_ALARM_API` is `true` and the process gets SIGTERM
- **THEN** the shutdown has no alarm subscriber to close and exits with code 0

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
