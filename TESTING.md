# Testing

## Commands

```bash
pnpm install
```

```bash
pnpm build:wasm
```

```bash
pnpm typecheck && pnpm lint && pnpm check:i18n:ui && pnpm --filter @openreel/i18n check:locales
```

```bash
pnpm test
```

One package or file:

```bash
pnpm --filter @openreel/web exec vitest run src/stores/brand-store.test.ts
```

End-to-end tests run in a real browser against the shipped editor:

```bash
cd apps/web && pnpm exec playwright test --project gpu --trace off e2e/create-first-cut.spec.ts
```

| Variable | Use |
| --- | --- |
| `OPENREEL_E2E_EXECUTABLE` | Path of a Chromium to use instead of installed Chrome. |
| `OPENREEL_E2E_LOCAL_FFMPEG=1` | Serve the ffmpeg core from `node_modules` when `unpkg.com` is blocked. |
| `OPENREEL_E2E_PERSON_MODEL=<directory>` | Serve the person detector from `node_modules` and its two `.tflite` models from this directory when the CDNs are blocked. |
| `OPENREEL_E2E_PERSON_IMAGE=<file>` | A photo of one person for `create-people-framing.spec.ts`. Without it the test is skipped. |
| `OPENREEL_E2E_SPEECH=fast` or `accurate` | Run `create-from-speech.spec.ts` with the real speech model from `huggingface.co` (100 or 760 MB). |
| `OPENREEL_E2E_LLM_URL`, `OPENREEL_E2E_LLM_MODEL`, `OPENREEL_E2E_LLM_KEY` | Run `agent-live-model.spec.ts` with a real model on any OpenAI-compatible server. Without them it is skipped. Can cost money with a hosted model. `OPENREEL_E2E_LLM_TURN_MS` allows slow machines more time per request. |
| `OPENREEL_E2E_DIST` | Test a production bundle built with `VITE_OPENREEL_E2E=1`. Use this for long runs: editing sources reloads the dev server mid-test. |
| `OPENREEL_E2E_EXPORT_AD=1` | Also export the 30-second ad in `create-first-cut.spec.ts`. Slow without a GPU. |

Notes for writing tests:

- The shared jsdom IndexedDB stub never answers. A test that reaches the analysis or transcript cache must import `fake-indexeddb/auto` first.
- `OPENREEL_E2E_LOCAL_FFMPEG` works with the dev server only. Against a production bundle the three transcript exports still try `unpkg.com` and fail when it is blocked, so run `transcript.spec.ts` on the dev server.
- A passing test with a scripted model says nothing about a live provider. Keep the two apart in any claim.

## Results

Recorded on Linux, 4 cores, no GPU (SwiftShader), Chromium 159, Node 22, in December 2026.

### Upstream code before any change

| Check | Result |
| --- | --- |
| Install, wasm build, typecheck, lint, translations | Pass |
| Unit tests | core 7150, web 3624, desktop 822, agent 729, image 82, studio 69, image-core 60, collab 44, fxpkg 39, cloud 27, i18n 26, agent-runner 21, creation 7. All passed; 344 skipped by their own conditions. |
| End-to-end, selected | 54 passed, 1 skipped, 3 failed |

The three failures were transcript exports that fetch the ffmpeg core from `unpkg.com`, which this environment blocks. All three pass with `OPENREEL_E2E_LOCAL_FFMPEG=1`.

### After the changes in this fork

| Check | Result |
| --- | --- |
| Typecheck, lint, translations, production build | Pass. Lint reports warnings only |
| Unit tests | core 7219, web 3720, desktop 822, agent 737, image 82, studio 69, image-core 60, collab 44, fxpkg 39, cloud 27, i18n 26, agent-runner 21, creation 7. All passed; 344 skipped by their own conditions, as before |
| End-to-end, existing tests | 73 passed, 1 skipped. Three of them, the transcript exports, need the dev server as noted above |
| End-to-end, new tests | `agent-review`, `create-first-cut` (2), `caption-animation-parity`, `create-people-framing`, `create-from-speech` (once with each speech model): all passed |

The 30-second ad was exported in full: 1080×1920 H.264 with AAC sound. At four moments the preview and the exported file differ by less than 5 out of 255 on average.

`create-people-framing` ran with the real detector, on a portrait placed in a wide frame. The detector runtime came from `node_modules` and the models from their official address.

### Transcription

Measured against synthetic speech with known word times: five minutes, 684 words.

| | Words found | Word start, median error | Largest error |
| --- | --- | --- | --- |
| Before, fast model | 649 | 0.43 s | 12.21 s |
| Now, fast model | 659 | 0.08 s | 0.38 s |
| Now, fast model, with noise | 621 | 0.08 s | 0.39 s |
| Now, accurate model | 678 | 0.04 s | 0.39 s |

On a shorter sample of 46 seconds, the old way also wrote two sentences twice.

### Assistant with a real model

`agent-live-model` sends plain requests through the chat panel and checks the project, not the wording. Models ran on this machine's processor through llama.cpp. The two small ones had a 64k context and the full tool list.

| Request | Granite 4.0 H Tiny | Qwen3.5-4B, first run | Qwen3.5-4B, second run |
| --- | --- | --- | --- |
| How long is the timeline, how many clips? | Right | Right | Right |
| Split at 2 s, delete the first part | Not done, and said so | Done | Done, gap closed too |
| Yellow title from 2 to 4 s | Done | Done | Done |
| Make it red and start 1 s later | Red, but not moved, and **claimed it was** | Done | Red, but not moved, and said so |
| 5-second vertical video with a title | Not finished | Done, with black bars | Done, three shots filling the frame |
| 5-second vertical ad with hook and call to action | Not tried | Not tried | Done |
| Start the call to action 0.5 s earlier | Not tried | Not tried | Done, after correcting a wrong id |

Undoing gave the first project back wherever it was checked, and a refused step never changed the project. Tool results became clearer between the runs, which is part of the improvement. After the second run only two result texts changed: how long the timeline is after a delete, and what a cut contains. Qwen had claimed captions that were not there.

With Qwen a request took from half a minute to 11 minutes here. A graphics card or a hosted model is much faster.

Ollama refused the earlier tool list outright. With the 64k setting it now accepts the list and answered with the right first tool call. A whole edit was run through llama.cpp only.

**The acceptance request from AGENTS.md.** Synthetic window-cleaning footage with a spoken track, then three requests. The model was Qwen3.6-35B-A3B, compressed to 11 GB, with the short tool list, a 32k context and no pictures.

| Request | First run | After the fixes |
| --- | --- | --- |
| 30-second vertical ad with hook, fast cuts, animated captions and call to action | Done in 20 minutes, with almost 3 s of black near the end | Done in 5 to 14 minutes: 1080x1920, exactly 30 s, 10 to 12 shots, captions, call to action at the end |
| Call to action two seconds earlier | Done in 9 minutes | Done in 1 to 5 minutes, nothing else changed |
| Less aggressive cuts | All main clips overlapped each other | Done in about 1 minute. Everything stays in sync; the ad grows to 37 to 39 s and the answer says so |

"After the fixes" is three complete runs. The last two passed every check, including undoing everything. In the first, the ad opened on the spoken hook without a title. Two more runs were stopped after the first request because they showed something to fix: one opened the export window over the finished ad, the other skipped transcription and made a cut without captions. The tool now refuses the second. For the first, only its instructions changed.

These are few runs on test footage. They show that the assistant works with a real model, not how often it succeeds.

## Acceptance scenarios

| | Scenario | Status | Evidence |
| --- | --- | --- | --- |
| A | Import, trim, text, audio, transition, export | Verified | `edit-integrity`, `prod-smoke`, `export-queue`, `social-audio-export` |
| B | A request in plain words changes real clips | Verified with a scripted model and with free local models; **not with a hosted one** | `agent-review`, `agent-visual-edit`, `agent-live-model` |
| C | Raw business footage to a 30-second vertical ad | Verified on synthetic footage and speech | `create-first-cut`, `create-from-speech` |
| D | Delete a transcript sentence, stay in sync, undo | Verified | `transcript`, `source-transcripts` |
| E | Long recording to several shorts | Verified with an imported transcript | `create-first-cut` |
| F | Failed or cancelled batch leaves the project alone | Verified | `agent-review`, `chat-store.test.ts`, `WorkspaceCreatePanel.test.tsx` |
| G | Preview and export agree | Verified for size, length, sound, titles, captions and sampled frames of the ad | `create-first-cut` with export, `caption-animation-parity`, `rich-text-styling`, `effects-parity` |
| H | Save, reopen, relink | Save and reopen verified; relinking unit tested | `create-first-cut`, `project-compat`, `media-slice.test.ts` |
| I | Works unconfigured, clear errors | Verified | `ai-connection-states`, `WorkspaceCreatePanel.test.tsx` |

## Not verified

- **Any hosted AI provider.** No key was available. The Anthropic request format, including its caching marks, was checked against the documentation only.
- **Reviewing frames with a vision model.** The local models were given text only.
- **Real recordings.** Speech was synthetic, in one English voice, clean and with added noise. Accents, echo, music and several speakers were not tried.
- **The speech model on a real graphics card.** Only the processor path ran here.
- **Real camera footage, hardware encoders, Safari, Firefox, Apple Silicon and Windows** were not exercised by this fork.

## Known issues

- The person detector (about 16 MB, plus its runtime) also comes from public CDNs on first use. Without it, cuts are centred and the result says so.
- The person detector misses dark silhouettes and very small figures.
- "Separate audio" and other ffmpeg features download their core from `unpkg.com` on first use, so they need a network connection once.
- A montage can end up to 0.3 s short of the requested length, because pieces shorter than that are dropped.
