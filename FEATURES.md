# Features

Status of each requirement in [AGENTS.md](AGENTS.md), with evidence.

| Status | Meaning |
| --- | --- |
| **Verified** | Works and was exercised in a real browser or on a real exported file by this fork. |
| **Implemented** | In the code with passing unit tests, not exercised end to end by this fork. |
| **Partial** | Some of it works. The gap is named. |
| **Planned** | Not built. |

Upstream capabilities were audited from code, tests and [docs/known-limitations.md](docs/known-limitations.md). Test results are in [TESTING.md](TESTING.md).

## Editor

| Area | Status | Notes |
| --- | --- | --- |
| Multi-track timeline, trim, split, ripple, snap, group, lock, undo | Verified | `edit-integrity` and core action tests |
| Nested sequences | Implemented | `timeline/sequences.ts` |
| Transitions, effects, colour, LUTs, masks, chroma key | Implemented | Portable effects also checked in `agent-visual-edit` |
| Speed ramps, reverse, freeze frame | Implemented | |
| Stabilization, motion and planar tracking | Implemented | Not tried on real camera footage |
| Mixing, fades, noise reduction, reverb, loudness, ducking, beats | Implemented | Beat detection verified in `create-first-cut` |
| Titles, templates, caption import and export | Verified | `overlays-templates`, `source-transcripts` |
| Word-by-word caption animation | Verified | `caption-animation-parity`: preview, export renderer and exported file |
| Export, queue, presets | Verified | H.264 and AAC, checked with ffprobe |
| 4K, 60 fps and hardware encoding | Implemented | Not measured here: no GPU |
| Projects, templates, autosave, versions, crash recovery | Verified | `project-compat`, `versions-review` |
| Project folders on the start screen | Planned | Bins exist inside a project |

## Assistant

| Area | Status | Notes |
| --- | --- | --- |
| Edits the real project in one undo step | Verified | With a scripted model and with free local models. [TESTING.md](TESTING.md) |
| Review before applying | Verified | `agent-review` |
| Ask, automatic and plan-only modes | Implemented | |
| Proposal with changes and a rendered picture | Verified | `agent-review` |
| Footage, transcript, caption, cut and shorts tools | Implemented | A cut from chosen ranges is also verified in `agent-review`. [AI_TOOLS.md](AI_TOOLS.md) |
| Remembered preferences, visible and editable | Implemented | Saving always asks first |
| Local models | Verified on synthetic footage | Qwen3.6-35B-A3B made the 30-second ad from AGENTS.md and changed it twice. Qwen3.5-4B made a short ad. Slow without a graphics card, and small models make mistakes. [TESTING.md](TESTING.md) |
| Calmer cuts, and length changes inside a finished cut | Verified | `soften_cuts` and `trim_clip` with `ripple`. Captions, titles, cutaways and music stay in sync |
| Hosted models: OpenAI, Anthropic and compatible | Implemented | **None has been tried live** |
| Gemini adapter | Partial | Only through an OpenAI-compatible endpoint |
| Token count | Implemented | No cost estimate, because no reliable prices are configured |
| MCP server and headless runner | Implemented | Do not have the new footage tools yet |

## Media intelligence

| Area | Status | Notes |
| --- | --- | --- |
| Shots, picture quality, motion, sound activity | Verified | On device, cached by content |
| Transcription with word times | Verified | `create-from-speech`, with both speech models on synthetic English speech. Real phone recordings give usable captions, also where the voice is hardly louder than the street; some names are misheard |
| Spoken language detected by itself | Implemented | Right for English, French, German and Spanish samples outside the app. Auto Captions still asks for the language |
| Speaker labels | Implemented | Upstream diarization |
| What is in the picture | Partial | Needs a vision model or the user to describe it |
| Footage search | Verified | Words and measured looks. Semantic search is planned |
| Automatic analysis on import | Planned | Runs when asked, or when a cut is made |

## Automatic editing

| Area | Status | Notes |
| --- | --- | --- |
| First cut from raw clips | Verified | Hook, cutaways, captions, music, call to action. Also on seven real phone clips with the public site, on a MacBook Air |
| Voice-over cut: speaker, other clips under the voice, the work with music, speaker | Verified | `create-first-cut`, `first-cut-voiceover.test.ts`, and real phone clips on the public site, on a MacBook Air. Which clip shows what is only known from names, notes or descriptions |
| Voice and music at matching levels in automatic cuts | Verified | `levels.test.ts`, `sound-levels.test.ts`, and measured on the real clips |
| Captions by phrase with key words in colour | Implemented | `caption-phrases.test.ts`, `caption-draw.test.ts`. Names are found by their capitals, so this works best in English |
| Cutaways over the words that mention them | Implemented | `cutaways.test.ts`. Matches file names, notes and descriptions by word, not by meaning |
| Several ad versions | Verified | Different opening footage and titles, each its own sequence |
| Before and after ordering | Verified | From file names or descriptions |
| Shorts from a long recording | Verified | Imported transcript |
| Transcript editing with undo | Verified | `transcript` |
| Framing around people in automatic cuts | Verified | `create-people-framing`, with the real person detector. It does not see dark silhouettes or tiny figures; those shots stay centred |
| Auto Reframe of a single clip | Verified | `auto-reframe-subject` |
| Framing around objects, pets or several people | Planned | The largest, most central person wins |
| Colour matching and pacing from a reference video | Planned | |
| Separate projects per short | Planned | Sequences are used instead |
| Publishing titles and descriptions | Planned | |

## Brand

| Area | Status | Notes |
| --- | --- | --- |
| Several kits: name, colours, font, logo, call to action, caption style, guidelines | Verified | Used by cuts and by the assistant |
| Website | Partial | Stored and told to the assistant, not placed in cuts |
| Intro, outro and permitted music | Planned | |

## Generated media

| Area | Status | Notes |
| --- | --- | --- |
| Images, video, voices through a configured service | Implemented | Upstream. Needs the user's own key. Not tried |
| Caption translation | Implemented | Upstream. Not tried |
| Dubbing | Planned | |
