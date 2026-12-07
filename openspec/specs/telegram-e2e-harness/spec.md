# telegram-e2e-harness Specification

## Purpose
Lets the owner check the deployed bot and its web app end to end through a real Telegram account, on stage and production, without credentials or personal data leaving the owner's machine.

## Requirements

### Requirement: Owner login in a private terminal

The harness SHALL sign in to Telegram only through a login command that the owner runs in their own terminal. It SHALL read the phone number, the login code and the two-step verification password with hidden input, SHALL NOT store or print them, and SHALL print no account name.

#### Scenario: First login

- **WHEN** the owner runs the login command with a valid local configuration
- **THEN** the harness asks for the phone number, the login code and, when the account has one, the password, without echoing them
- **AND** it stores the session in the local folder with access for the file owner only, and prints only that the login succeeded

#### Scenario: Run without a session

- **WHEN** a run or a setup command starts and no session file exists
- **THEN** it stops before it contacts the bot and tells the owner to run the login command

### Requirement: Local-only credentials and output

Credentials, the session, signed web-app URLs, run output, reports and screenshots SHALL live only in a local folder that git and Docker builds ignore. Everything the harness and its test runner print SHALL pass through redaction of signed web-app data, the API hash, the session, the bot usernames and the owner's name, username and id.

#### Scenario: Git status after a run

- **WHEN** the owner runs `git status` after a login and a run
- **THEN** git shows no file from the local folder

#### Scenario: Failing check with a signed URL

- **WHEN** a check fails while the browser is on the signed web-app URL
- **THEN** the terminal output shows a redaction marker in place of the signed data and of each local value

#### Scenario: Bot reply text

- **WHEN** a check reads a bot reply
- **THEN** the harness asserts on it without printing the reply text

### Requirement: Signed web-app session

The harness SHALL get the web-app URL from Telegram for the bot under test on each run, open it in a fresh headless browser context, and let the web app call the bot API with the signed data from that URL.

#### Scenario: Web app opens with real authorization

- **WHEN** a run opens the web-app URL
- **THEN** the chat list loads from the bot API without an authorization error

### Requirement: Stage certificate override

The harness SHALL allow ignoring HTTPS certificate errors only for stage runs, and only when the local configuration turns it on.

#### Scenario: Override on a stage run

- **WHEN** the option is on and a stage run starts
- **THEN** the browser opens the web app despite a certificate error, and the run output starts with a warning that the option is on

#### Scenario: Override on a production run

- **WHEN** the option is on and a production run starts
- **THEN** the run stops before it contacts Telegram

### Requirement: Stage test group

The harness SHALL provide a setup command that creates one stage test group with the owner and the stage bot as an admin, links the group to the owner through the bot, and stores its id in the local configuration. Later runs SHALL reuse that group.

#### Scenario: Group setup

- **WHEN** the owner's session exists and no test group id is configured
- **THEN** the setup command creates the group, makes the stage bot an admin, sends `/settings` in the group and writes the group id to the local configuration

#### Scenario: Group already configured

- **WHEN** a test group id is configured
- **THEN** the setup command changes nothing and reports that the group exists

### Requirement: Stage checks

The stage run SHALL check the web app and one bot command. It SHALL send messages only to the test group and to the private chat with the stage bot, and SHALL change settings only of the test group.

#### Scenario: Air-raid alerts switched off on stage

- **WHEN** the bot API reports `features.airRaidAlert` as false for the test group
- **THEN** the settings page shows no air-raid alert entry
- **AND** a visit to the air-raid alert route of that chat returns to the chat settings page

#### Scenario: Air-raid alerts switched on on stage

- **WHEN** the bot API reports `features.airRaidAlert` as true for the test group
- **THEN** the run skips the hidden-entry checks and reports the skip

#### Scenario: Setting toggled and restored

- **WHEN** the stage run toggles one setting of the test group
- **THEN** the new value is still there after a reload
- **AND** the run sets the original value back before it ends, also when a check fails

#### Scenario: Bot replies to a command

- **WHEN** the run sends `/help` to the stage bot in the private chat
- **THEN** the bot replies within the configured timeout

### Requirement: Production smoke without user-initiated writes

The production run SHALL start only with an explicit opt-in. It SHALL send no message through Telegram, and the browser SHALL send no request to the bot API other than GET, HEAD and OPTIONS. The harness documents that opening the web app can still refresh stored chat titles, as it does for any admin.

#### Scenario: Run without opt-in

- **WHEN** the owner starts the production run without the opt-in
- **THEN** the run stops before it contacts Telegram

#### Scenario: Write request on production

- **WHEN** the web app sends another request method to the bot API during the production run
- **THEN** the harness aborts the request and the run fails

#### Scenario: Message on production

- **WHEN** harness code tries to send a message during the production run
- **THEN** the client refuses it and the run fails

### Requirement: Session logout

The harness SHALL provide a logout command that ends the Telegram session on the server and deletes the local session file.

#### Scenario: Logout

- **WHEN** the owner runs the logout command
- **THEN** Telegram no longer lists the harness session among the account's active sessions
- **AND** the local session file no longer exists
