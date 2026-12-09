# nsfw-logs-chat Specification

## Purpose
Defines what the logs chat receives when the NSFW filter deletes media: the topic per media type, one media post per repeated media, and text-only entries for deny-listed chats.

## Requirements

### Requirement: Topic per media type
The bot SHALL post NSFW entries for photos and videos to the `Porn` topic of the logs chat. It SHALL post NSFW entries for stickers, video stickers, animations and video notes to the `Porn Other` topic. Text-only entries SHALL use the topic that their media type uses.

#### Scenario: Photo
- **WHEN** the NSFW filter deletes a photo
- **THEN** the logs-chat entry is posted in the `Porn` topic

#### Scenario: Video note
- **WHEN** the NSFW filter deletes a video note
- **THEN** the logs-chat entry is posted in the `Porn Other` topic

### Requirement: One media post per repeated media
The bot SHALL key every NSFW entry by the media's `file_unique_id`. It SHALL also key the entry by the 64-bit perceptual hash of the checked image, unless the image is flat. When either key has been seen in the last 30 days, the bot SHALL post a text-only entry. That entry SHALL carry the hash and a link to the first entry. A media send that fails SHALL release the keys.

#### Scenario: First occurrence
- **WHEN** NSFW media with an unseen `file_unique_id` and hash is deleted
- **THEN** the logs chat gets the media with its caption and the hash

#### Scenario: Same file again
- **WHEN** media with the same `file_unique_id` is deleted again within 30 days
- **THEN** the logs chat gets a text entry with the hash and a link to the first entry, and no media

#### Scenario: Same image from another upload
- **WHEN** a re-uploaded copy has a new `file_unique_id` but the same perceptual hash
- **THEN** the logs chat gets a text entry that links to the first entry

#### Scenario: Flat image
- **WHEN** the checked image has almost no detail
- **THEN** only the `file_unique_id` key is used

#### Scenario: Text reply fails after a sticker
- **WHEN** the sticker of a first entry is posted but its text reply fails
- **THEN** the entry still counts as the first post and the next copy gets a text entry

#### Scenario: Video without a thumbnail
- **WHEN** an NSFW video found by its frames has no thumbnail
- **THEN** the logs chat gets the video, keyed by its `file_unique_id` only

#### Scenario: Names with HTML characters
- **WHEN** the chat title or the user name holds `<`, `>` or `&`
- **THEN** the entry is posted with those characters escaped

#### Scenario: Redis unavailable
- **WHEN** the dedup keys cannot be read or written
- **THEN** the bot posts the media as for a first occurrence

### Requirement: Text-only entries for deny-listed chats
The bot SHALL read `NSFW_LOGS_TEXT_ONLY_CHAT_IDS`, a comma-separated list of chat ids that is empty by default. For a chat in the list, the bot SHALL still delete the media. It SHALL post a text entry with the prediction, the user, the chat and the caption. The entry SHALL say that the media is hidden because the chat is in the deny list. The bot SHALL NOT send the media and SHALL NOT write dedup keys for that entry.

#### Scenario: Deny-listed chat
- **WHEN** the NSFW filter deletes media in a chat whose id is in `NSFW_LOGS_TEXT_ONLY_CHAT_IDS`
- **THEN** the logs chat gets a text entry with the caption and the deny-list note, and no media

#### Scenario: Variable not set
- **WHEN** `NSFW_LOGS_TEXT_ONLY_CHAT_IDS` is empty or unset
- **THEN** every chat follows the dedup rules

#### Scenario: Logs chat switched off
- **WHEN** `DISABLE_LOGS_CHAT` is true
- **THEN** no NSFW entry is posted and no dedup key is written
