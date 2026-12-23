# Changelog

Changes made in this fork of [OpenReel Video](https://github.com/Augani/openreel-video). Upstream releases are in [docs/releases](docs/releases).

## Unreleased

### Added

- **Create panel.** Makes a first cut, several ad versions or shorts from raw footage, and searches the footage. Works on the device with no connected model.
- **People stay in frame.** When a cut has another shape than the footage, shots are cropped around people instead of the centre. Someone who moves is followed. It can be switched off.
- **Cutaways follow the words.** In a cut built from speech, a picture whose name or description matches a spoken word is shown as that word is said.
- **Footage understanding.** Finds shots, picture quality, motion and sound activity on the device and caches the result.
- **Assistant tools** for analysis, search, transcription, captions, pauses, beats, reframing, first cuts and shorts.
- **Review first.** See everything the assistant wants to change, with a picture, then apply or discard it.
- **Brand kits.** Several brands, each with logo, colours, font, call to action, website, caption style and guidelines.
- **Preferences.** The assistant can remember what you like after asking. Settings lists everything it remembers.
- End-to-end tests can use a system Chromium and a local ffmpeg core.

### Changed

- The brand tab keeps several kits. A brand made earlier is picked up as the first one.
- Starter prompts in the chat offer captions, pause removal and complete ads.

### Fixed

- Word-by-word captions (highlight, karaoke, bounce, typewriter, one word at a time) stood still in exported video. The export now draws them the way the preview does.
- The chat box kept the text of a request after it was sent.
