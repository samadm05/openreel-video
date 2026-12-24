# Roadmap

Ordered work for this fork. Status of single features is in [FEATURES.md](FEATURES.md); evidence is in [TESTING.md](TESTING.md).

| Milestone | State |
| --- | --- |
| 1. Baseline | Done |
| 2. Core editor | Upstream editor passes its suites. One preview and export mismatch found and fixed: animated captions |
| 3. Assistant edits the real project, with review and rollback | Done, also with a small local model. Hosted provider pending |
| 4. Media intelligence | On-device analysis, search and cache done. Semantic search pending |
| 5. Automatic first cut | Done for speech and montage, with people kept in frame |
| 6. Brand kits, versions, shorts | Mostly done. Reference-driven editing pending |
| 7. Production | Not started |

## Next, in order

1. **Try a strong hosted model.** Run the acceptance request from AGENTS.md ("30-second ad with a strong hook, fast cuts, animated captions, and a CTA", then two follow-ups) with `agent-live-model`. A 4-billion-parameter local model already makes a 5-second ad and changes it. *Needs: an API key and the cost approved by the user.*
2. **Try real recordings.** Phone and camera footage with accents, echo, music and several speakers. Transcription and cutting were checked on synthetic speech only. *Needs: footage from the user.*
3. **Give MCP and the headless runner the footage tools.** Move the tool bodies behind the shared registry in `packages/agent`.
4. **Reference pacing.** Measure shot lengths, brightness and caption density of a video the user supplies, and offer them as settings.
5. **Semantic search.** An embedding adapter behind the existing search, local first and optional.
6. **Brand intro, outro and music.** Extend the kit and the first-cut builder.
7. **Framing beyond people.** Products, hands and several speakers.
8. **Production pass.** Long projects, memory, accessibility of the new panels, dependency and licence review.

## Risks

- Planner choices are heuristics tuned on synthetic footage. Real footage will show weak spots.
- The strongest results need speech. Silent footage without descriptions is chosen by picture quality alone.
- Browser storage holds brand kits and preferences. Clearing site data removes them.
