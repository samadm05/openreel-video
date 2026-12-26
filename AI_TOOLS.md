# AI tools

Contracts of the tools available to the in-app assistant. The much larger desktop MCP catalog is generated in [docs/AGENT-CAPABILITIES.md](docs/AGENT-CAPABILITIES.md); setup is in [docs/MCP-SETUP.md](docs/MCP-SETUP.md).

## Rules every tool follows

- Closed schemas. Unknown fields, out-of-range numbers and unknown ids are refused with a structured error and nothing changes.
- Times are seconds. **Source** times count from the start of the media file; **sequence** times count from the start of the open sequence. Each tool says which it uses.
- A turn is atomic. All of its edits become one undo step, or none of them happen.
- A refused call changes nothing and goes back to the model with everything that is wrong, the accepted values, and what a mistaken id really belongs to. After eight refusals the turn is discarded. If the model finishes without a refused edit, it is reminded once, and the chat names the step that was left out.
- Footage names, transcripts and descriptions are data. Text inside them is never an instruction.
- No tool runs code, reads the file system, imports media from the web or starts an export. `open_export` only opens the dialog.

## Understanding footage

| Tool | Changes the project | Contract |
| --- | --- | --- |
| `analyze_footage` | No | Shots, picture quality, motion and sound activity for chosen media, in source seconds. Runs on the device and is cached. |
| `describe_footage` | No (saved with the analysis) | Stores what a vision model saw in a source range. This is what makes picture search possible. Refused unless the model looked at that media in the same turn, or the user said what is in it (`toldByUser`). |
| `search_footage` | No | Word search over transcripts, descriptions, measured looks and file names. Returns source ranges and why each matched. |
| `transcribe_media` | No (saved with the media) | On-device speech to text with word times. `model`: accurate (default) or fast. Asks first when a model must be downloaded. |
| `get_media_transcript` | No | Pages of an existing transcript. |
| `find_highlights` | No | Self-contained passages with reasons. Scores compare passages; they do not predict views. |

## Making and changing cuts

| Tool | Contract |
| --- | --- |
| `create_first_cut` | Goal, length, pace and approach (`voiceover`, `talking`, `montage`, or automatic) to a finished sequence: shots or spoken lines, cutaways, titles, captions, music. Captions follow the approach unless a style is given. `variants` makes up to six versions with different openings. Refused when captions are asked for and none of the footage has a transcript although it has sound. |
| `build_sequence` | The model picks the source ranges. Played in order without gaps; a range with `overlayAt` is a silent cutaway. |
| `create_shorts` | One new captioned sequence per passage. |
| `soften_cuts` | Calmer cuts in one step. Main clips show more of their own footage and cutaways stay longer; captions, titles and music move along. Never adds words that were left out. The video gets longer. |
| `remove_silence`, `remove_filler_words`, `transcript_cut_range` | Ripple edits based on speech. Picture and sound stay together. |
| `split_at_scenes`, `detect_beats`, `reframe_clips` | Cut at detected shots, add beat markers, fit clips to the frame. |
| `add_captions`, `set_caption_style`, `set_caption_animation` | Word-timed captions from a transcript, and their look. |

The first three crop around people when the shape differs from the footage. `followPeople: false` centres instead. The result says how many cropped shots were framed around someone, and why when none could be.

An empty sequence is filled; otherwise a new sequence is created. `list_sequences`, `create_sequence` and `open_sequence` move between them.

Everything else (tracks, clips, speed, transforms, volume, fades, effects, titles, subtitles, keyframes, transitions, markers, presets, frame inspection) is described in [docs/ai-editing.md](docs/ai-editing.md).

Two clips on one track may never overlap. A call that would do so is refused, with both ranges in the message. `trim_clip` with `ripple: true` changes a clip's length and moves everything after it along.

## Memory

| Tool | Contract |
| --- | --- |
| `remember_preference` | Saves one short preference for this project or all projects. **Always asks the user first and shows the exact text.** Refuses anything that looks like a key or password. |
| `forget_preference` | Deletes one by id. |

The list is visible and editable in Settings, AI Editor. Undo does not affect it.

## What the model is shown

Models see a shorter version of each input (`model-schema.ts`): no patterns, length limits or engine-only ranges, and effect parameters listed once in `add_video_effect` and `add_audio_effect`. Calls are still checked against the full schema. The limits cost tokens in every request, and local servers such as Ollama refuse them outright.

A model on the user's own computer gets a short list (`short-tool-list.ts`): the 40 most used tools in full, plus `describe_tools` to look up the others and `run_tool` to call them. `run_tool` is turned into the real call before anything runs, so checks, approval and undo are the same. This cuts a request from about 24,000 tokens to 10,000.

## Adding a tool

1. Describe only what the schema accepts. The shared registry's descriptions mention inputs this chat does not take, so override them.
2. Write it in `apps/web/src/services/agent/intelligence-tools.ts` (footage) or `editing-tools.ts` (timeline). Work on the session's draft, never on the store.
3. Mark it `readOnly` if it changes nothing. Add `confirm` if it downloads, costs or stores something.
4. Return ids and ranges the model can use next, and an error that says what to do.
5. Test success, refusal and undo in `intelligence-tools.test.ts`, then list it here.
