# nsfw-media-check Specification

## Purpose
Defines which media the NSFW filter checks, how it selects and orders video frames, how it handles download and backend failures, how it deletes and logs NSFW media, and how it limits load.

## Requirements

### Requirement: Photo size for the check
The NSFW filter SHALL check the largest size of a photo whose width and height are both at most 1280 px. When no size fits, it SHALL check the smallest size.

#### Scenario: Photo with one size
- **WHEN** a photo has only one size of 200x150 px
- **THEN** the filter checks that size

#### Scenario: Photo with a size above the limit
- **WHEN** a photo has sizes 90 px, 320 px, 800 px, 1280 px and 2560 px wide
- **THEN** the filter checks the 1280 px size

#### Scenario: All sizes above the limit
- **WHEN** every size of a photo is wider than 1280 px
- **THEN** the filter checks the smallest size

### Requirement: Telegram file download
A Telegram file download for a check SHALL time out after 15 s and SHALL be retried once. When the retry fails, the filter SHALL skip only that media check, log one line without the bot token, and continue with the next handler.

#### Scenario: First attempt times out
- **WHEN** the first download times out and the retry succeeds
- **THEN** the filter checks the media

#### Scenario: Both attempts fail
- **WHEN** both download attempts fail
- **THEN** the filter logs one line with the URL masked and without its query, and the message passes on to the next handler

### Requirement: Video frame selection
For video, animation, video note and video sticker, the filter SHALL decode the file once at 8 frames per second, scaled to 299x299. It SHALL take the first frame, and later frames only at least 0.25 s after the last taken frame. A frame SHALL be taken when its 16x16 gray print differs from the last taken frame by at least 0.05, or when no frame was taken for `max(2 s, duration / 16)`.

#### Scenario: Short insert in a long clip
- **WHEN** a 38 s clip shows different content for 1 s in the middle
- **THEN** at least one selected frame lies inside that second

#### Scenario: Static clip
- **WHEN** a 10 s clip does not change
- **THEN** the filter selects the first frame and one forced frame about every 2 s

### Requirement: Video duration source
The filter SHALL measure the duration from the file itself and SHALL NOT use the `duration` that Telegram sends. One frame that fails to decode SHALL NOT drop the other frames.

#### Scenario: Telegram rounds the duration up
- **WHEN** Telegram reports 3 s for a 2.4 s video note
- **THEN** the filter selects frames from the 2.4 s that exist and checks them

#### Scenario: Very short clip
- **WHEN** a clip lasts 1 s or less
- **THEN** the filter selects at least one frame

### Requirement: Video sticker decoding
The filter SHALL decode video stickers with their transparency and SHALL put them on a white background before the check.

#### Scenario: Transparent video sticker
- **WHEN** a VP9 video sticker with transparent pixels is checked
- **THEN** the transparent pixels reach the model as white

### Requirement: Frame budget
The filter SHALL check at most 32 frames per video. While the inference queue holds more than 2 requests, the limit SHALL be 16. Above the limit, the filter SHALL keep the first frame, give the frames with the largest difference half of the remaining room (rounded up), and fill the rest with forced frames spread evenly in time. Room that one kind cannot use SHALL go to the other kind.

#### Scenario: Idle backend
- **WHEN** a video gives 40 candidate frames and the queue holds 0 requests
- **THEN** at most 32 frames are checked

#### Scenario: Many forced frames
- **WHEN** a long video gives 20 forced frames and 20 drift frames and the limit is 16
- **THEN** the first frame, the 8 drift frames with the largest difference and 7 forced frames spread over the clip are checked

#### Scenario: Few drift frames
- **WHEN** a video gives 2 drift frames and 30 forced frames and the limit is 16
- **THEN** both drift frames are checked and forced frames fill the remaining room

#### Scenario: Busy backend
- **WHEN** the queue holds 3 requests
- **THEN** at most 16 frames are checked

### Requirement: Frame order and early stop
The filter SHALL check the thumbnail first. It SHALL then check the selected frames with a drift difference from the largest difference down, then the forced frames from the middle of the clip outwards. It SHALL check frames one by one and stop at the first frame over a threshold.

#### Scenario: Early stop
- **WHEN** the second checked frame is over the Porn threshold
- **THEN** no further frames are checked and the media is treated as NSFW

#### Scenario: NSFW thumbnail
- **WHEN** the thumbnail is over a threshold
- **THEN** the video file is not downloaded

### Requirement: One backend call per video
When `USE_SERVER` is on, the bot SHALL send the video file to the backend in one request and receive the verdict, the number of checked frames and the time spent. When that request fails, the bot SHALL log the failure and run the same check locally.

#### Scenario: Backend answers
- **WHEN** `USE_SERVER` is on and the backend is up
- **THEN** the bot sends one request for the video and no frames come back to the bot

#### Scenario: Backend down
- **WHEN** the backend request fails
- **THEN** the bot logs `API_DOWN` and checks the video locally with the same frame selection

#### Scenario: Local mode
- **WHEN** `USE_SERVER` is off
- **THEN** the bot checks the video locally

#### Scenario: Local check fails
- **WHEN** the local check throws
- **THEN** the bot logs one compact line and the message passes on to the next handler

### Requirement: Video check limits
The backend SHALL stop ffprobe after 10 s and ffmpeg after 45 s and SHALL use the frames decoded until then. It SHALL accept video uploads up to 20 MB and run at most 2 video checks at a time; a further request SHALL get status 503 at once. When the client disconnects, the backend SHALL stop decoding and skip inference. The bot SHALL wait up to 90 s for the backend answer.

#### Scenario: Busy backend
- **WHEN** 2 video checks are running and a third request arrives
- **THEN** the backend answers 503 and the bot checks the video locally

#### Scenario: Slow decode
- **WHEN** decoding runs longer than 45 s
- **THEN** ffmpeg is stopped, the decoded frames are checked, and a clean verdict is not cached

#### Scenario: Hanging ffprobe
- **WHEN** ffprobe does not answer within 10 s
- **THEN** it is stopped and the check runs with an unknown duration and codec

### Requirement: Verdict cache
The filter SHALL store an NSFW video verdict for 7 days under a versioned key with the file's `file_unique_id`. It SHALL store a clean verdict only when the decode ended without an error, timeout or abort and used the full budget of 32 frames. A later message with the same file SHALL reuse the verdict without a download. A cache error SHALL count as a miss.

#### Scenario: Same video sent again
- **WHEN** a video with a stored NSFW verdict is sent again
- **THEN** the filter deletes it without a download and without inference

#### Scenario: Clean verdict of an incomplete check
- **WHEN** a video is clean but ffmpeg hit its deadline or the budget was 16
- **THEN** the verdict is not stored and the next copy of the video is checked again

#### Scenario: Cache unavailable
- **WHEN** reading the cache fails
- **THEN** the filter checks the video as usual

### Requirement: Check log line
The filter SHALL write one info log line per check with the media type, the number of checked frames, the time in milliseconds, the verdict and whether the verdict came from the cache.

#### Scenario: Video check
- **WHEN** a video check finishes
- **THEN** one info line holds `mediaType`, `frames`, `ms`, `isSpam` and `cached`

### Requirement: Delete and logs-chat entry are independent
When media is NSFW, the filter SHALL try to delete the message and SHALL write the logs-chat entry whatever the delete result is. When the delete fails, the entry SHALL say that the message was not deleted, and the chat SHALL get no delete notice.

#### Scenario: Delete fails
- **WHEN** NSFW media is found and the delete call fails
- **THEN** the logs-chat entry is written with the line "The message was not deleted" and no notice goes to the chat

#### Scenario: Delete succeeds
- **WHEN** NSFW media is found and deleted
- **THEN** the logs-chat entry is written and the chat gets the delete notice unless the chat turned delete notices off

#### Scenario: Logs chat switched off
- **WHEN** `DISABLE_LOGS_CHAT` is on and NSFW media is found
- **THEN** the message is deleted, no entry reaches the logs chat, and the chat gets the delete notice
