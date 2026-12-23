/**
 * Starter prompts for the AI path and the chat panel's empty state.
 *
 * Every chip must be something the chat's tool catalog can really do (services/agent/editing-tools.ts).
 * NOT offered, because the chat catalog has no tool for them: generated pictures, video or voices,
 * translation and dubbing, background removal, stabilization, motion tracking. `uses` names the tools
 * each prompt relies on, and a unit test checks they all exist, so the chips cannot drift away from the catalog.
 */
export interface StarterPrompt {
  readonly id: string;
  readonly text: string;
  /** Chat catalog tools this prompt depends on. */
  readonly uses: readonly string[];
}

export const ONBOARDING_STARTER_PROMPTS: readonly StarterPrompt[] = [
  {
    id: "highlight",
    text: "Cut these into a 30-second highlight with a title and smooth transitions",
    uses: ["list_media", "add_clip", "trim_clip", "create_text_clip", "add_transition"],
  },
  {
    id: "vertical-title",
    text: "Make a 9:16 version with a title card",
    uses: ["update_project_settings", "create_text_clip", "add_clip"],
  },
  {
    id: "audio-fades",
    text: "Even out the volume and add fade in and out",
    uses: ["set_clip_volume", "set_clip_fade"],
  },
];

/** Chips in the chat panel's empty state: the onboarding ones plus a read-only "what is here" prompt. */
export const CHAT_STARTER_PROMPTS: readonly StarterPrompt[] = [
  {
    id: "vertical-ad",
    text: "Make a 30-second vertical ad with a strong hook, captions and a call to action",
    uses: ["analyze_footage", "transcribe_media", "create_first_cut", "build_sequence"],
  },
  {
    id: "captions-pauses",
    text: "Cut the pauses and add word-by-word captions",
    uses: ["transcribe_media", "remove_silence", "add_captions", "set_caption_animation"],
  },
  ...ONBOARDING_STARTER_PROMPTS,
  {
    id: "list-timeline",
    text: "List everything currently on my timeline",
    uses: ["list_tracks", "list_clips"],
  },
];

/** Words that promise something the chat catalog cannot do. Used by the unit test. */
export const UNSUPPORTED_PROMISES: readonly RegExp[] = [
  /\bgenerate\b/i,
  /\bvoice[- ]?over/i,
  /\btranslat/i,
  /\bdub/i,
  /\bstabili[sz]/i,
  /\bbackground\b/i,
  /\btrack(?:ing)? (?:a|the)\b/i,
  /\bviral/i,
];
