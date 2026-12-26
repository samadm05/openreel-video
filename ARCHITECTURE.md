# Architecture

How this repository is actually put together, and the decisions this fork added. For contributor conventions see [CONTRIBUTING.md](CONTRIBUTING.md); for limits found by review see [docs/known-limitations.md](docs/known-limitations.md).

## Packages

pnpm workspace, TypeScript throughout.

| Path | What it holds |
| --- | --- |
| `packages/core` | The editing engine, with no UI: project model (`types`), actions and history (`actions`), sequences (`timeline`), video, audio, text, graphics, captions, export, storage, and media intelligence (`intelligence`, added by this fork). |
| `packages/agent` | Tool registry, validation, confirmation policy and the agent loop. Used by desktop MCP and the headless runner. |
| `packages/agent-runner` | Headless command line editing of a stored project. |
| `packages/ui`, `packages/i18n` | Shared controls; six locales with a completeness check. |
| `packages/collab`, `creation-*`, `fxpkg`, `image-core` | Collaboration, 3D and motion scenes, effect packages, photo editing. |
| `apps/web` | The editor (React 19, Zustand 4, Vite 5). `stores` hold state, `services` hold commands, `components/editor` holds the interface. |
| `apps/desktop` | Electron shell with native decode, ffmpeg and the local MCP server. |
| `apps/cloud`, `apps/studio`, `apps/image` | Optional services, a marketing studio and a photo editor. |

## One project, one way to change it

`Project` in `packages/core/src/types/project.ts` is the only model. Every change goes through `ActionExecutor`, which validates it, applies it and records an inverse. Whole-project results use one action, `project/applyEditSnapshot`, so a large change is still a single undo step.

People, the in-app assistant, desktop MCP, the headless runner and the Create panel all end in that executor. Do not add a second timeline state or a second command path.

A project holds several **sequences** (`packages/core/src/timeline/sequences.ts`). `project.timeline` is a mirror of the active one. Ad versions and shorts are ordinary sequences, which is what makes each one independently editable and exportable.

## The in-app assistant

`stores/chat-store.ts` runs `runTurn` from `packages/agent` with the tools in `services/agent/editing-tools.ts`.

1. Each turn works on an isolated draft (`EditingSession`). The project is untouched until the turn succeeds.
2. Tool arguments are checked against closed schemas. A call that fails, even halfway, puts the draft back as it was and returns an error the model can act on, so one mistake does not cost the whole turn.
3. On success the draft is committed as one snapshot. Too many refused calls, a cancellation, a used-up budget or an edit made by the user in the meantime discards it.
4. With **Review first**, the finished draft becomes a proposal with a list of changes and a rendered picture. Nothing is committed until the user applies it.

Approval modes: ask before deleting, review first, automatic, plan only. A tool can also demand a question of its own, whatever the mode: transcription that would download a model, and saving a preference.

Keys go from the browser to the provider the user chose. They are held in memory, or in the OS keychain on desktop if the user opts in.

A model on the user's own computer gets a shorter tool list (`services/agent/short-tool-list.ts`). It wraps the model client, so the turn, the checks and the chat see the same calls as with the full list.

`services/agent/assistant-context.ts` adds the active brand kit and saved preferences to the system prompt. Footage names, transcripts and descriptions reach the model only as tool results, and the prompt tells it to treat them as data.

## Media intelligence

`packages/core/src/intelligence` is pure code that works on numbers and text: frame measurements, shot boundaries, sound activity, speech scoring, search, first-cut planning, building, and a plain-language project diff. `apps/web/src/services/media-intelligence` supplies the pixels and samples by decoding on the device.

- Results are in **source seconds**, so they stay valid however a clip is cut.
- They are cached in IndexedDB by content hash and `MEDIA_ANALYSIS_VERSION`. Renaming or duplicating a file does not repeat the work.
- Transcripts live in the existing source-transcript store. There is no second transcript format.
- The speech worker cuts a recording into pieces of at most 28 seconds where it is quiet (`speech-windows.ts`), transcribes each once with word times, and trims every word to the sound in it (`whisper-words.ts`). A stretch of four seconds or more without words, in a piece where somebody speaks, is listened to again by itself.
- Work on several clips runs inside `keepSpeechModel` (`speech-worker.ts`), so the model is loaded once and let go of afterwards. Within a clip, `encodeOnce` (`whisper-encoding.ts`) hands the model's first pass over a piece from finding the language to writing down the words. A record without cues means that nobody speaks in the file.
- Search matches words, simple word forms and measured properties such as dark or still. It is not semantic and says so.
- Picture content is only known if a vision model described it (`describe_footage`) or the user did.

## First cuts

`planFirstCut` (planning) and `buildFirstCut` (project data) are separate on purpose: a plan can be tested and explained without a project, and every chosen piece carries a reason.

- With speech: score sentences, keep the fullest take of each, drop fillers and remarks made in passing, open on the strongest line and keep the rest in spoken order. Up to 90 seconds, one invitation to act ("give us a call") closes the cut; it never opens one. The wording rules for takes work in any language, those for invitations and remarks in English only.
- As a voice-over (`first-cut-voiceover.ts`): greeting and what the video is about on camera, then other footage from the end of the greeting to the last word, each clip once before any comes back; a part without speech where the music is alone; the speaker again with the invitation. Auto uses it up to 90 seconds when there are at least three other clips that cover the voice, otherwise the cut stays on the speaker. Its captions are phrases (`caption-phrases.ts`) with `emphasis` on key words; the look can be changed like any caption.
- Other shots go over the words that mention them, over jumps in the speaker's picture and over long stretches (`cutaways.ts`), close enough together to show every clip once.
- Without speech: score shots, spread the cut across the clips, snap to beats when the music has a clear one.
- When the words end before the length that was asked for and there is a call to action, an unused shot closes the cut under it.
- `planSofterCuts` makes a finished cut calmer. It and the assistant's ripple trim use `planRetimeClips` (`editing/retime-track.ts`), which changes clip lengths on one track and keeps captions, titles, cutaways, music and markers on their picture.
- When clips are named or described as before and after, the problem is shown before the result.
- An empty sequence is filled in place. Otherwise each cut gets a new sequence, so existing work is never replaced.
- When the frame crops the footage, the cut is planned first, people are looked for only in the chosen moments, and the cut is then built with those crops (`framing.ts`, `people-framing.ts`). A steady crop is an ordinary clip position; a camera move is position keyframes. The source is never cropped.
- What a cut uses is also measured for loudness (`sound-levels.ts`) before it is built. `planLevels` turns that into ordinary clip volumes: speech to -16 LUFS with peaks under -1.5 dB, music 3 LU above the voice in the part without speech of a voice-over, and 4 LU below it, before ducking, when somebody talks throughout. A music volume that was asked for is kept. Montages keep the level of the music file.
- Too little usable footage gives a shorter cut and a notice, never padding.

The Create panel (`services/first-cut/create-cut.ts`) and the assistant's `create_first_cut`, `build_sequence` and `create_shorts` tools share this code. The panel needs no connected model.

## Stored outside the project

| Key | Contents |
| --- | --- |
| `openreel-brand-kits` | Brand kits. The older `openreel-brand-name`, `-colors` and `-font` keys are kept in step with the active kit. |
| `openreel-assistant-preferences` | What the assistant remembers. Refuses text that looks like a key or password. |
| IndexedDB | Projects, media, transcripts, analyses. |

## Decisions

- **Reuse sequences for versions.** Separate projects would have duplicated media and lost shared undo.
- **Exact ranges by default.** When a model picks source ranges they are used as given. Padding them leaked a frame of the neighbouring shot.
- **One drawing path for captions.** Preview and export both call `drawCaption` with the time, so a caption animation cannot exist in only one of them.
- **Cut speech at pauses, not in overlapping pieces.** The model library can stitch overlapping pieces by itself. That wrote sentences twice in one sample, and with word times it lost more than half the words of a five-minute one.
- **Prepare first, then edit.** Analysis and transcription can take minutes and change nothing. The edit is planned afterwards against the project as it is at that moment.
- **No engagement predictions.** Scores rank passages against each other and are described that way.
