# Changelog

Changes made in this fork of [OpenReel Video](https://github.com/Augani/openreel-video). Upstream releases are in [docs/releases](docs/releases).

## Unreleased

### Added

- **Create panel.** Makes a first cut, several ad versions or shorts from raw footage, and searches the footage. Works on the device with no connected model.
- **People stay in frame.** When a cut has another shape than the footage, shots are cropped around people instead of the centre. Someone who moves is followed. It can be switched off.
- **Cutaways follow the words.** In a cut built from speech, a picture whose name or description matches a spoken word is shown as that word is said.
- **Choice of speech model in Create.** Accurate or fast, with the download size and what each costs in time or mistakes.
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
- Transcription guessed where each word is inside a phrase, on average half a second off, and could write a sentence twice. It now uses the word times the model hears, checked against the sound. This also improves Auto Captions and multicam transcripts.
- Transcription assumed English when no language was chosen. The language is now detected.
- The speech model ran on a graphics card emulated in software, which takes many times longer than the processor. It now uses the processor in that case.
- On the development server, transcription never finished.
- The chat box kept the text of a request after it was sent.
