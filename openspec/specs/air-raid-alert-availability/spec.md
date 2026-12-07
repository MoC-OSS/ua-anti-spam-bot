# air-raid-alert-availability Specification

## Purpose
Defines how the server-side air-raid alert switch (`DISABLE_ALARM_API`) controls what the
web-app API reports and accepts, and which alarm settings chat admins can see and change
in the web app.

## Requirements

### Requirement: API reports air-raid alert availability

The chat details response of the web-app API SHALL include `features.airRaidAlert`, a
boolean that is `true` only when `DISABLE_ALARM_API` is `false`. Every field the response
already had SHALL stay present with its current shape.

#### Scenario: Alerts switched off

- **WHEN** `DISABLE_ALARM_API` is `true` and an admin requests a chat's details
- **THEN** the response contains `features: { airRaidAlert: false }`
- **AND** `regions` and `alerts` are empty arrays

#### Scenario: Alerts switched on

- **WHEN** `DISABLE_ALARM_API` is `false` and an admin requests a chat's details
- **THEN** the response contains `features: { airRaidAlert: true }`

### Requirement: API ignores alarm settings while alerts are off

While `DISABLE_ALARM_API` is `true`, a settings update SHALL keep the chat's stored
`airRaidAlertSettings` and `disableChatWhileAirRaidAlert` and ignore the values the
request sends for them. All other settings in the request SHALL be saved.

#### Scenario: Switched off, admin sends a region

- **WHEN** `DISABLE_ALARM_API` is `true`, the chat has no region stored, and the request sets `airRaidAlertSettings.regionIds` to a region and `notificationMessage` to `true`
- **THEN** the stored chat settings keep no region and `notificationMessage: false`
- **AND** the other settings from the request are stored

#### Scenario: Switched off, chat has earlier alarm settings

- **WHEN** `DISABLE_ALARM_API` is `true` and the chat already has stored alarm settings
- **THEN** a settings update leaves those stored alarm settings unchanged

#### Scenario: Switched on

- **WHEN** `DISABLE_ALARM_API` is `false` and the request changes the alarm settings
- **THEN** the stored chat settings contain the alarm settings from the request

### Requirement: Web app hides air-raid alert settings unless available

The web app SHALL show the air-raid alert settings entry and page only when the chat
details report `features.airRaidAlert` as `true`. A missing `features` object SHALL count
as unavailable.

#### Scenario: Alerts switched off

- **WHEN** an admin opens a chat's settings and the response has `features.airRaidAlert: false`
- **THEN** the settings list shows no air-raid alert entry

#### Scenario: Older API without features

- **WHEN** the chat details response has no `features` object
- **THEN** the settings list shows no air-raid alert entry

#### Scenario: Alerts switched on

- **WHEN** the response has `features.airRaidAlert: true`
- **THEN** the settings list shows the air-raid alert entry

### Requirement: Web app blocks direct navigation to air-raid alert settings

Opening the air-raid alert settings address of a chat SHALL redirect to that chat's
settings page unless the chat details report `features.airRaidAlert` as `true`. This
SHALL hold for a direct link opened before the chat details were loaded.

#### Scenario: Direct link while alerts are off

- **WHEN** an admin opens `/chat/<id>/raid-alert-settings` and the chat details report the feature as off or missing
- **THEN** the web app shows `/chat/<id>` instead

#### Scenario: Direct link while alerts are on

- **WHEN** an admin opens `/chat/<id>/raid-alert-settings` and the chat details report `features.airRaidAlert: true`
- **THEN** the air-raid alert settings page opens
