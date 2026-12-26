# Changelog

Changes made in this fork of [OpenReel Video](https://github.com/Augani/openreel-video). Upstream releases are in [docs/releases](docs/releases).

## Unreleased

### Added

- **Create panel.** Makes a first cut, several ad versions or shorts from raw footage, and searches the footage. Works on the device with no connected model.
- **Voice-over cuts.** Create can open on the speaker, show the other clips while the voice carries on, let the music come up over the work for a while, and come back to the speaker for the invitation. Auto picks this when there is enough to show; it can also be chosen under "Built around".
- **Balanced sound.** Create measures how loud each spoken line and the music are. Lines get one loudness as far as they can go without distortion, and the music is set against the voice instead of keeping whatever level its file has.
- **Phrase captions.** A voice-over cut gets still captions of a few words, broken where a reader would, with names, numbers and what the video is about in the accent colour.
- **People stay in frame.** When a cut has another shape than the footage, shots are cropped around people instead of the centre. Someone who moves is followed. It can be switched off.
- **Cutaways follow the words.** In a cut built from speech, a picture whose name or description matches a spoken word is shown as that word is said.
- **Choice of speech model in Create.** Accurate or fast, with the download size and what each costs in time or mistakes.
- **Footage understanding.** Finds shots, picture quality, motion and sound activity on the device and caches the result.
- **Assistant tools** for analysis, search, transcription, captions, pauses, beats, reframing, first cuts and shorts.
- **Review first.** See everything the assistant wants to change, with a picture, then apply or discard it.
- **Brand kits.** Several brands, each with logo, colours, font, call to action, website, caption style and guidelines.
- **Preferences.** The assistant can remember what you like after asking. Settings lists everything it remembers.
- **Calmer cuts.** "Make the cuts less aggressive" is one step: clips and cutaways get more room, and captions, titles and music stay in sync.
- **Lengthen or shorten a clip inside a finished cut.** The assistant can move everything after it along.
- **Cut and close the gap.** The assistant can remove a clip and move everything after it earlier.
- An opt-in end-to-end test that drives the assistant with a real model (`agent-live-model`).
- End-to-end tests can use a system Chromium and a local ffmpeg core.

### Changed

- The brand tab keeps several kits. A brand made earlier is picked up as the first one.
- Starter prompts in the chat offer captions, pause removal and complete ads.
- Assistant requests are about half as long, which makes them cheaper and faster. Anthropic requests also mark the repeated part for caching; that part has not been tried against the live service.
- A model on your own computer gets a shorter tool list: 10,000 tokens instead of 24,000 for each request. It reads faster, writes faster and needs less memory. The other tools are still available.
- After the assistant edits, the viewer shows the result instead of the raw recording that was open.
- The assistant opens the export window only when you ask to export.
- A cut built from speech shows every other clip once when there is room, and lays them over the places where the speaker's picture jumps.
- A cut with a call to action ends on a picture under it when the words stop before the length that was asked for.
- The assistant's steps are shown with readable names and say where a clip ended up, whether a gap was left and whether black bars show.
- A turn may take 40 steps instead of 12, and longer answers are allowed.

### Fixed

- Correcting a word in an animated caption changed the text but not the picture, which kept drawing the misheard word. The correction now takes over the time and look of the word it replaces, and undo brings back both.
- The first words of a recording could be lost: the speech model placed a whole greeting at the end of its fifteen seconds, and it was thrown away with the sentence that followed. Such a piece is listened to again in halves.
- The speech model could skip nine seconds of talking next to a street. When somebody speaks in a piece and four seconds or more of it gave no words, that part is listened to again by itself.
- Sound was handed to the speech model without a filter, so hiss and traffic folded down onto the voice. It goes through the resampler that Enhance Speech uses, which is also five times faster now with the same result.
- A clip called "before" was not recognised as the before shot, so a cut could show the result first.
- The Position buttons of a caption did nothing when the caption had a line of its own.
- A cut built from speech showed nothing but the speaker when the other clips had sound on them. The speech model wrote "-" or "*cough*" for street noise, and those clips were taken for more speakers. Sounds are no longer kept as words, and a clip without speech is remembered as such.
- The speech model listened to every clip twice: once to find the language and once for the words. It now listens once, which halves the time for a short clip and gives the same words.
- A cut could open with "give us a call", ask for it twice, or keep two takes of one line. It now asks once, at the end, and keeps the fullest take.
- A remark someone made in passing ("and then get the other side") could end up between the lines of a cut.
- Create loaded the speech model again for every clip. It is loaded once now.
- Transcription waited forever when the speech model could not be started. It now says so.
- An iPhone clip recorded with Spatial Audio came onto the timeline with four silent sound clips beside the real one, because its Apple-only copy of the sound was taken for four more microphones. It is one clip now.
- Enhance Speech, Reduce Reverb and Audio repair seemed to do nothing on a video whose sound is a separate clip: the panel kept showing the untouched picture clip. The Audio tab now works on, and shows, the clip that carries the sound.
- Enhance Speech at full strength can swallow words on a very noisy clip. The panel says so and suggests a lower Mix.
- The highlighted word of a caption touched the word after it.
- Captions kept their pixel size when the picture was smaller or larger than the sequence: too large in the pictures the assistant looks at and at lower preview quality, wrong in exports of another size. Titles had the same fault in the preview.
- Words after a pause in a noisy recording started seconds too early, because the noise in the pause was taken for speech.
- Transcription could place every word of a recording under 30 seconds at one moment, because the speech library looked for the words in twice its length. That is corrected. A piece whose word times still do not fit is tried again in two halves, and after that gets phrase times, marked as estimated.
- A video with playable sound but an undecodable picture, such as the HEVC clips of a phone in some browsers, came in black without a word. A short one is converted now, a long one comes with a warning.
- A file that was converted on import was thrown away and the project kept the unusable original. The project keeps the copy now.
- Copies and proxies of 10-bit video were 10-bit H.264, which browsers do not play. They have 8 bits now.
- Exporting a clip that cannot be decoded gave a finished but black video. Video, GIF and image exports refuse and name the file.
- A captioned cut was refused when some b-roll had sound that was not transcribed.
- B-roll with background noise was left out of cuts built from speech.
- A line said twice in a row without a pause stayed in the cut twice.
- Ollama refused every request from the assistant, because the tool list contained limits its parser does not accept.
- The assistant could lengthen or move a clip over the next one on the same track, which hid part of it. Such steps are now refused.
- The assistant is told when an edit leaves a stretch without a picture. A title over the empty stretch used to hide it from the timeline check.
- A model that cannot see pictures wrote descriptions of footage from its file names. Descriptions are now only kept if the model looked at the footage, or if you told it what is there.
- A cut with captions was made without them, and without the words, when the assistant had not transcribed the footage. It is now told to do that first.
- An id that a small model wrote with quotes around it was refused as unknown.
- A model that cannot see pictures failed as soon as the assistant looked at a frame. It now goes on without pictures.
- One wrong value from a model threw away the whole request. The step is now refused, explained and corrected, and the rest is kept. The chat says which step was left out.
- When a local model's context is too short, the chat says so and what to set.
- A new sequence based on footage ignored the frame size that was asked for.
- Word-by-word captions (highlight, karaoke, bounce, typewriter, one word at a time) stood still in exported video. The export now draws them the way the preview does.
- Transcription guessed where each word is inside a phrase, on average half a second off, and could write a sentence twice. It now uses the word times the model hears, checked against the sound. This also improves Auto Captions and multicam transcripts.
- Transcription assumed English when no language was chosen. The language is now detected.
- The speech model ran on a graphics card emulated in software, which takes many times longer than the processor. It now uses the processor in that case.
- On the development server, transcription never finished.
- The chat box kept the text of a request after it was sent.
