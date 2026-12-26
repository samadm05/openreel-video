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
| Unit tests | core 7243, web 3741, desktop 823, agent 737, image 82, studio 69, image-core 60, collab 44, fxpkg 39, cloud 27, i18n 26, agent-runner 21, creation 7. All passed; 344 skipped by their own conditions, as before |
| End-to-end, existing tests | 73 passed, 1 skipped. Three of them, the transcript exports, need the dev server as noted above |
| End-to-end, new tests | `agent-review`, `create-first-cut` (2), `caption-animation-parity`, `create-people-framing`, `create-from-speech` (once with each speech model), `undecodable-video` (2), `spatial-audio-clip`: all passed |
| End-to-end, after the sound fixes | `enhance-speech`, `reduce-reverb`, `audio-repair` and `audio-channels`: 18 passed |
| End-to-end, repeated after the real-footage fixes | 20 of 21 passed: captions, first cuts, speech, review, titles, export queue, audio stems and the production build. `audio-stems-export` › Brickwall Limiter fails: the limiter stays under its ceiling but is 1.3 dB quieter than the test allows. An older build gives the same value, and this fork has not touched the audio engine |
| After the voice-over style | core 7278, web 3751, agent 738 passed. Browser: `create-first-cut` (3), `create-from-speech`, `create-people-framing`, `agent-review`, `caption-animation-parity`, `source-transcripts` and `transcript` (3): all passed. The planner was also run on 12,000 random mixes of clips: no gaps, repeated pictures or shots under 0.85 s |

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

### Real phone footage

Seven clips filmed on a phone at a job site: two people-to-camera takes next to a street and five b-roll clips, 720p60 and 4K60 HDR. The footage is private and not in this repository. A 27-second vertical ad was cut from it through the assistant's own tools, recovered after a reload, and exported: 1080x1920 H.264 with AAC sound. The steps were chosen by hand-written answers in place of a model, so this verifies the tools and the export, not a model's judgement.

It showed what synthetic footage had not:

| Found | Now |
| --- | --- |
| Pauses beside a street are as loud as the voice, so they were never trimmed off the next word. Seven words after a pause started 0.5 to 7.9 s early | Six of the seven start within 0.4 s of where an independent tool hears them, the last one 0.5 s early |
| In one clip all 21 words were put at the last moment of the recording. The speech library (3.8.1) counts in 10 ms steps and crops in 20 ms steps, so it looks for the words of a piece under 30 seconds in twice its length. Cut into six pieces, five of six failed this way | Corrected: none of the six fails. Times that still do not fit are recognised, the piece is tried again in two halves, and then gets phrase times, marked as estimated. A test fails when the library version changes, as a reminder to check again |
| The highlighted caption word touched the word after it | A visible space stays |
| Captions were up to four times too large in the pictures the assistant looks at, and off at lower preview quality and in exports of another size. The viewer had the same fault with titles at lower quality | Text keeps its size in the picture |
| A captioned cut was refused because the b-roll had street noise that nobody had transcribed | Refused only when there are no words at all |
| B-roll with street noise was never used as a cutaway | Every clip is shown once before any clip twice |
| A line said twice in a row stayed in twice | The second go is kept |
| HEVC clips, the usual format of a phone, came in black without a word when the browser played only their sound | Up to 10 seconds of 1080p at 30 fps is converted on import. More comes with a warning that names the ways out |
| The converted copy was then thrown away, so converting never helped | The project keeps, saves and exports the copy |
| 10-bit clips were converted to 10-bit H.264, which browsers do not play | Copies and proxies have 8 bits |
| Such a clip exported as a finished, entirely black video | Video, GIF and image exports refuse and name the file |

The last four were reproduced with synthetic clips and are covered by `undecodable-video.spec.ts`. Converting takes about eight times the length of a 1080p clip here; a 12-second proxy took 52 seconds.

The change to word times was also run on the 684 synthetic words with the small model: the same result as before, 88% (clean) and 87% (noisy) within 0.15 s.

The camera originals (4K 60 fps HDR, about 750 MB) were then used on a MacBook Air (M1, 8 GB, Chrome 159, macOS 26.3) with the production build. Seven clips came in without conversion in 2 to 6 seconds each. The 27-second ad with captions, titles, cleaned voice and ducked music exported as 1080x1920 H.264 in 48 seconds, against about 6 minutes without a graphics card. The file was checked by its frames, its loudness (-15 LUFS, -1.5 dB peak) and the voice against the original sound (0.2 ms apart). On a Mac with 8 GB, `vite build` needs `NODE_OPTIONS=--max-old-space-size=6144`.

These originals showed two more faults: the Spatial Audio copy of the sound became four silent clips, and Enhance Speech gave no answer on a video whose sound is a separate clip. `spatial-audio-clip.spec.ts` covers the first with a synthetic clip (six clips before, one after), `AudioTab.sound-clip.test.tsx` the second. With the fixes built on the same Mac, an 18-second original came in as one clip and Enhance Speech answered at once and finished in 4 seconds.

Enhance Speech was measured on the same two street recordings (voice above background in the voice band, and a speech model writing down the words):

| Mix | Voice above background | Words |
| --- | --- | --- |
| Off | 5 to 17 dB | Most understood |
| 65% | 7 to 16 dB | As good as off |
| 80% | 8 to 16 dB | Some lost |
| 100% | 27 to 36 dB | Several phrases lost |

Full strength suits a voice that is clearly louder than the noise. Here it was not, so the panel suggests about 65% when words sound cut off.

Looking at 115 seconds of this footage took more than ten minutes here without a graphics card. The two 4K HDR clips could not be decoded by this Chromium, so copies in standard range were used.

Create was then run on the seven clips and a piece of music, with the accurate speech model, in Chrome on the same MacBook Air. The goal and a call to action were typed in, nothing else was helped along:

| | Before | Now |
| --- | --- | --- |
| Time until the cut was ready, with the 760 MB model download | 730 s | 338 s |
| Opening line | "give us a call" | Who and where the job is |
| Other clips shown | None | Four of five |
| Lines said twice | One | None |
| Ending | A second, misheard invitation | The invitation, then a picture under the call to action |

The first column is a production build from before the changes, served on the Mac itself. The second is the public site. Reusing the first pass of the speech model took the last 120 seconds off; with both models it wrote the same words as before (`whisper-encoding.test.ts` checks that the library in use still allows it). The model mishears the names of a business and a place in these recordings. Captions can be corrected by hand.

### Voice-over style against a finished ad

The user supplied an ad that a video editor had cut from the same shoot. Create was run on the clips again, for the same length, and the two were compared. This was done in the browser here, on small copies of the clips because there is no graphics card, with a transcript made earlier. The run on the MacBook is below the table.

| | Finished ad | Create |
| --- | --- | --- |
| Length | 37.3 s | 37.0 s |
| Speaker on camera at the start | 3.6 s | 3.2 s |
| Voice over other clips | 13.9 s | 15.7 s, no clip twice in a row |
| Work with only music | 14.4 s, 2 to 3 shots | 12.6 s, 3 shots |
| Speaker with the invitation at the end | 5.4 s | 5.6 s |
| Music without speech against the voice | 2.8 LU louder | 2.3 LU louder (9 LU before the levels were measured) |
| Loudness of the whole | -8.4 LUFS | -16.3 LUFS (-20.5 before) |

The cut was exported before the levels were added: 1080x1920 H.264 with AAC, 37.0 s, with the captions as in the preview. The loudness is measured on the mix that the export uses. What a person still does better: showing the sign when the place is named, without anybody having named the clip, and leaving out a line that says the same as another in different words.

Create was then run on the camera originals, on the public site in Chrome on the MacBook Air, with the accurate speech model and nothing helped along. The first run lost the speaker's greeting, nine seconds next to a street with the voice about 3 dB above the noise. Two faults were behind it:

- The sound reached the speech model without a filter, so everything above 8 kHz folded down onto the voice. A tone at 12 kHz now vanishes (`whisper-audio.test.ts`). On the same recording the filter turned several misheard phrases into the right ones.
- The filter alone was not enough. The model still skipped the greeting in one piece, but wrote it down correctly when it heard those nine seconds by themselves. Such gaps are now listened to again (`addMissedSpeech`). On two talking clips this brought the greeting back; two other gaps, which held noise or a stray word, added nothing.

The second run, with both fixes, took 311 s to make the cut and 53 s to export it: 36.9 s, 17 shots, 21 captions, H.264 at 1080x1920. It opens with the greeting, goes on for 16 s under other clips, shows 12 s of work with music and ends with the invitation. Measured in the exported file: speech -17.3 LUFS, music part -15.6, ending -15.9, whole -16.5, peak -1.0 dB. Still wrong: the speaker's name, the customer's name and one phrase were misheard and have to be corrected by hand.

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
- **More real recordings.** One speaker outdoors was tried. Echo, music, several speakers and other languages were not.
- **The speech model on a real graphics card.** Only the processor path ran here.
- **Safari, Firefox and Windows** were not exercised by this fork. Apple Silicon was tried with one ad in Chrome, not with the desktop app or the test suites.

## Known issues

- The person detector (about 16 MB, plus its runtime) also comes from public CDNs on first use. Without it, cuts are centred and the result says so.
- The person detector misses dark silhouettes and very small figures.
- "Separate audio" and other ffmpeg features download their core from `unpkg.com` on first use, so they need a network connection once.
- A montage can end up to 0.3 s short of the requested length, because pieces shorter than that are dropped.
