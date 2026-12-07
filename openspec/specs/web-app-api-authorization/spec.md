# web-app-api-authorization Specification

## Purpose
Defines who may call the bot's web-app API and for which chat, so that a signed Telegram `initData` grants access only to its own user, for a limited time, and only to chats that user administers.

## Requirements

### Requirement: Signed and fresh init data

The API SHALL accept a request only when its `Authorization` header holds Telegram web-app init data with a valid signature for this bot, a user with an id, and an `auth_date` that is at most 24 hours old and at most 5 minutes in the future. Any other request SHALL get `403`.

#### Scenario: Fresh signed data

- **WHEN** a request carries init data signed for this bot with an `auth_date` from one minute ago
- **THEN** the API handles the request

#### Scenario: Stale signed data

- **WHEN** a request carries init data with a valid signature and an `auth_date` older than 24 hours
- **THEN** the API answers `403`

#### Scenario: Signed data without a user

- **WHEN** a request carries signed, fresh init data that has no `user` field
- **THEN** the API answers `403`

#### Scenario: Missing or bad signature

- **WHEN** a request has no `Authorization` header, or the signature does not match
- **THEN** the API answers `403`

### Requirement: Chat access for administrators only

`GET /api/chats/:id` and `PUT /api/settings` SHALL serve a chat only when its id is a canonical numeric chat id and Telegram reports the caller as the creator or an administrator of that chat. Otherwise the API SHALL answer `403` and SHALL NOT read or change the chat's settings.

#### Scenario: Administrator reads settings

- **WHEN** an administrator of a chat requests `GET /api/chats/:id` for it
- **THEN** the API answers `200` with the chat details

#### Scenario: Member reads settings

- **WHEN** a member who is not an administrator requests `GET /api/chats/:id`
- **THEN** the API answers `403`

#### Scenario: Unknown chat

- **WHEN** the caller requests a chat that the bot cannot see
- **THEN** the API answers `403`

#### Scenario: Non-administrator saves settings

- **WHEN** a caller who is not an administrator of the chat sends `PUT /api/settings` for it
- **THEN** the API answers `403` and the stored settings stay as they were

#### Scenario: Chat id in another form

- **WHEN** the chat id is a username, a number in JSON, has leading zeros or any other non-canonical form
- **THEN** the API answers `403` without asking Telegram

### Requirement: Settings body shape

`PUT /api/settings` SHALL answer `400` and store nothing when `settings` is not a JSON object.

#### Scenario: Settings that are not an object

- **WHEN** an administrator sends `PUT /api/settings` with `settings` as a string, `null` or an array
- **THEN** the API answers `400` and the stored settings stay as they were

### Requirement: Single answer for an empty chat list

`GET /api/chats` SHALL answer exactly once.

#### Scenario: No linked chats

- **WHEN** a user with no linked chats requests `GET /api/chats`
- **THEN** the API answers `200` with an empty list and does not look up any chat
