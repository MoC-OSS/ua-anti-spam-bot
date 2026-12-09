# ml-backend-address Specification

## Purpose
How the bot process builds the address of the ML backend (`/process`, `/swindlers`, `/image`, `/video-check`, and `/parse-video` for bots of an earlier release) when `USE_SERVER` sends the work there.

## Requirements

### Requirement: Backend address from configuration
The bot SHALL call the ML backend at `<BACKEND_PROTOCOL>://<HOST>:<PORT>`. `BACKEND_PROTOCOL` SHALL accept `http` or `https` in any letter case and SHALL default to `http` when it is unset or blank. The service start SHALL fail with a configuration error for any other value. Every bot call to the ML backend (`/process`, `/swindlers`, `/image`, `/video-check`) SHALL use this one address. The ML server SHALL keep listening on `HOST` and `PORT` and SHALL NOT read `BACKEND_PROTOCOL`.

#### Scenario: Default
- **WHEN** `BACKEND_PROTOCOL` is not set, `HOST` is `localhost` and `PORT` is `3000`
- **THEN** the bot calls the backend at `http://localhost:3000`

#### Scenario: Blank or upper-case value
- **WHEN** `BACKEND_PROTOCOL` is blank, or `HTTPS`
- **THEN** the bot uses `http` for the blank value and `https` for `HTTPS`

#### Scenario: Backend behind an HTTPS load balancer
- **WHEN** `BACKEND_PROTOCOL` is `https`, `HOST` is a public domain and `PORT` is `443`
- **THEN** the bot calls the backend at `https://<domain>:443` and gets no redirect

#### Scenario: Invalid protocol
- **WHEN** `BACKEND_PROTOCOL` is `ftp`
- **THEN** the configuration check rejects the value

#### Scenario: Video check
- **WHEN** the bot checks a video with `USE_SERVER` on
- **THEN** it calls `/video-check` at the same address
