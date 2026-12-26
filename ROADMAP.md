# Roadmap

Ordered work for this fork. Status of single features is in [FEATURES.md](FEATURES.md); evidence is in [TESTING.md](TESTING.md).

| Milestone | State |
| --- | --- |
| 1. Baseline | Done |
| 2. Core editor | Upstream editor passes its suites. One preview and export mismatch found and fixed: animated captions |
| 3. Assistant edits the real project, with review and rollback | Done, also with free local models. Hosted provider pending |
| 4. Media intelligence | On-device analysis, search and cache done. Semantic search pending |
| 5. Automatic first cut | Done for voice-over, speech and montage, with people kept in frame |
| 6. Brand kits, versions, shorts | Mostly done. Reference-driven editing pending |
| 7. Production | Not started |

## Next, in order

1. **Try a strong hosted model.** The acceptance request from AGENTS.md (30-second ad, then two follow-ups) works with a free local model on test footage. The connections to OpenAI and Anthropic have never been used live. *Needs: an API key and the cost approved by the user.*
2. **More real footage.** One job-site shoot was cut into an ad and exposed thirteen faults, and running Create on the same clips seven more. All are fixed (see [TESTING.md](TESTING.md)). Still open from it: looking at footage is slow without a graphics card, the speech model mishears some names, and the sound of a video cannot be placed on an audio track. *Needs: more footage, ideally with several speakers.*
3. **Voice isolation from an iPhone's spatial recording.** macOS 26 can separate the voice using all four microphones of a Spatial Audio clip. On two street recordings that lifted the voice 14 to 21 dB above the noise and kept more words than Enhance Speech at full strength. It was tried with a small program outside the editor; the desktop app could offer it beside Enhance Speech. A browser cannot.
4. **Give MCP and the headless runner the footage tools.** Move the tool bodies behind the shared registry in `packages/agent`.
5. **Reference pacing.** The voice-over style was modelled by hand on a finished ad the user supplied: its order, shot lengths, caption phrasing and music level. Do that measuring in the editor for any video the user supplies, and offer the result as settings.
6. **Semantic search.** An embedding adapter behind the existing search, local first and optional.
7. **Brand intro, outro and music.** Extend the kit and the first-cut builder.
8. **Framing beyond people.** Products, hands and several speakers.
9. **Production pass.** Filter the sound that multicam's voice detector gets, as the speech model's now is. Long projects, memory, accessibility of the new panels, dependency and licence review.

## Risks

- Planner choices are heuristics tuned on synthetic footage and one real shoot.
- The strongest results need speech. Silent footage without descriptions is chosen by picture quality alone.
- Browser storage holds brand kits and preferences. Clearing site data removes them.
