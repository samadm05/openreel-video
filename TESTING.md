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
| Unit tests | core 7209, web 3688, desktop 822, agent 729, image 82, studio 69, image-core 60, collab 44, fxpkg 39, cloud 27, i18n 26, agent-runner 21, creation 7. All passed; 344 skipped by their own conditions, as before |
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

## Acceptance scenarios

| | Scenario | Status | Evidence |
| --- | --- | --- | --- |
| A | Import, trim, text, audio, transition, export | Verified | `edit-integrity`, `prod-smoke`, `export-queue`, `social-audio-export` |
| B | A request in plain words changes real clips | Verified with a scripted model; **not with a live provider** | `agent-review`, `agent-visual-edit` |
| C | Raw business footage to a 30-second vertical ad | Verified on synthetic footage and speech | `create-first-cut`, `create-from-speech` |
| D | Delete a transcript sentence, stay in sync, undo | Verified | `transcript`, `source-transcripts` |
| E | Long recording to several shorts | Verified with an imported transcript | `create-first-cut` |
| F | Failed or cancelled batch leaves the project alone | Verified | `agent-review`, `chat-store.test.ts`, `WorkspaceCreatePanel.test.tsx` |
| G | Preview and export agree | Verified for size, length, sound, titles, captions and sampled frames of the ad | `create-first-cut` with export, `caption-animation-parity`, `rich-text-styling`, `effects-parity` |
| H | Save, reopen, relink | Save and reopen verified; relinking unit tested | `create-first-cut`, `project-compat`, `media-slice.test.ts` |
| I | Works unconfigured, clear errors | Verified | `ai-connection-states`, `WorkspaceCreatePanel.test.tsx` |

## Not verified

- **Any live AI provider.** No key was available. All assistant tests use a scripted model.
- **Real recordings.** Speech was synthetic, in one English voice, clean and with added noise. Accents, echo, music and several speakers were not tried.
- **The speech model on a real graphics card.** Only the processor path ran here.
- **Real camera footage, hardware encoders, Safari, Firefox, Apple Silicon and Windows** were not exercised by this fork.

## Known issues

- The person detector (about 16 MB, plus its runtime) also comes from public CDNs on first use. Without it, cuts are centred and the result says so.
- The person detector misses dark silhouettes and very small figures.
- "Separate audio" and other ffmpeg features download their core from `unpkg.com` on first use, so they need a network connection once.
- A montage can end up to 0.3 s short of the requested length, because pieces shorter than that are dropped.
