# owner-chat-commands Specification

## Purpose

Owner commands that act on every chat session (`/updates`, `/feature_poll`, `/session`) read the sessions from Redis in SCAN batches and keep only the state each command needs, so a full pass over production data does not block Redis or fill the bot's memory.

## Requirements

### Requirement: Owner chat commands read sessions in batches
`/updates`, `/feature_poll` and `/session` SHALL read chat sessions with the batched `SCAN` + `MGET` read and SHALL NOT keep the full list of parsed sessions in memory. Each command SHALL keep only the state it needs: chat ids and counts for `/updates`, the 60 largest supergroups for `/feature_poll`, and the dump file for `/session`.

#### Scenario: Large keyspace
- **WHEN** the owner runs one of these commands and Redis holds millions of keys
- **THEN** the bot reads the sessions batch by batch and keeps answering other updates while the command reads

### Requirement: Each chat counts once per run
A batched read SHALL yield each chat session at most once per run, even when `SCAN` returns its key more than once.

#### Scenario: SCAN returns a key twice
- **WHEN** a chat key appears in two `SCAN` batches
- **THEN** `/updates` counts it once and sends to it once, `/feature_poll` ranks it once, and `/session` writes it once

### Requirement: Updates target active private chats and supergroups
`/updates` SHALL show the number of private chats and supergroups where the bot is not removed, and on approve SHALL send the message to every supergroup first and then to every private chat from that set.

#### Scenario: Count before approval
- **WHEN** the owner sends the update text
- **THEN** the bot replies with the confirmation and the number of target chats, then repeats the text with the approve and cancel menu

#### Scenario: Approve
- **WHEN** the owner approves
- **THEN** the bot sends the text to the supergroups and then to the private chats, with progress messages per type

### Requirement: Feature poll targets ranks 11 to 60
`/feature_poll` SHALL rank supergroups where the bot is not removed and the member count is known, without the support chat, by member count from largest, and SHALL poll ranks 11 to 60.

#### Scenario: More than 60 supergroups
- **WHEN** more than 60 supergroups qualify
- **THEN** the bot polls the supergroups ranked 11 to 60 by member count

#### Scenario: No qualifying supergroups past rank 10
- **WHEN** 10 or fewer supergroups qualify
- **THEN** the bot replies that there are no sessions, with the number of qualifying supergroups

### Requirement: Session dump is streamed to a file
`/session` SHALL write the sessions dump to a temporary file batch by batch, send it as a document named `telegraf-chat-session-<start time>.json` with the content `{ "sessions": [...] }` pretty-printed with two spaces, and SHALL delete the file afterwards, also when sending fails.

#### Scenario: Creator asks for the dump
- **WHEN** the creator sends `/session`
- **THEN** the bot sends the JSON file with every chat session once and removes the temporary file
