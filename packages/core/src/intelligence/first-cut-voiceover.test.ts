import { describe, expect, it } from "vitest";
import { applyLiveDuckingToLane } from "../audio/live-ducking";
import { planFirstCut, type FirstCutBrief, type FirstCutPlan } from "./first-cut";
import { buildFirstCut } from "./first-cut-build";
import { framingKey } from "./framing";
import type { SoundLevel } from "./levels";
import { analysis, entry, media, note, project, shot, speak } from "./test-fixtures";

const talk = speak([
  "Hey there, my name is Robin from Clearview Glass.",
  "Today we are out here at the Harbor Cafe.",
  "Did you know dirty windows make a home look old?",
  "They had a storm last week and lost their screens.",
  "We are cleaning every window inside and out.",
  "The sills get wiped down with a cloth as well.",
  "Give us a call if you need a hand with your home.",
], { pause: 0.9 });
const speaker = entry("talk", talk.end, { transcript: talk.transcript });
const work = ["ladder", "squeegee", "street", "crew", "van"].map((id) => entry(id, 9));
const music = { mediaId: "song", duration: 60 };
const brief = (change: Partial<FirstCutBrief> = {}): FirstCutBrief => ({ goal: "window cleaning for home owners", targetDuration: 32, pacing: "balanced", approach: "auto", music, ...change });
const layer = (plan: FirstCutPlan, name: "main" | "overlay") => plan.segments.filter((s) => s.layer === name).sort((a, b) => a.start - b.start);
const saidAt = (plan: FirstCutPlan, word: string) => {
  const said = talk.transcript.words.find((w) => w.text.startsWith(word))!.start;
  const line = layer(plan, "main").find((s) => s.mediaId === "talk" && s.sourceStart <= said && s.sourceEnd > said)!;
  return line.start + said - line.sourceStart;
};

describe("voice-over first cut", () => {
  const plan = planFirstCut([speaker, ...work], brief());
  const main = layer(plan, "main"), cover = layer(plan, "overlay");

  it("is chosen when there is enough to show besides the speaker, and opens on the greeting and what the video is about", () => {
    expect(plan.approach).toBe("voiceover");
    expect(main[0].reason).toContain("my name is Robin");
    expect(main[1].reason).toContain("Harbor Cafe");
    expect(plan.duration).toBeGreaterThan(26);
    expect(plan.duration).toBeLessThanOrEqual(32.5);
    expect(plan.notices).toEqual([]);
  });

  it("shows other footage from the end of the greeting to the last word, without a glimpse of the speaker in between", () => {
    const quiet = main.findIndex((s) => !s.keepAudio);
    const voiceEnd = main[quiet].start;
    expect(cover[0].start).toBeGreaterThan(1.9);
    expect(cover[0].start).toBeLessThanOrEqual(main[1].start + 0.1);
    let at = cover[0].start;
    for (const s of cover) { expect(s.start).toBeCloseTo(at, 5); expect(s.duration).toBeGreaterThan(0.85); expect(s.keepAudio).toBe(false); at += s.duration; }
    expect(at).toBeCloseTo(voiceEnd, 1);
  });

  it("then shows the work with only the music, and ends on the speaker's invitation", () => {
    const quiet = main.filter((s) => !s.keepAudio);
    expect(quiet.reduce((sum, s) => sum + s.duration, 0)).toBeGreaterThan(6);
    expect(quiet.every((s) => s.mediaId !== "talk" && s.duration > 3)).toBe(true);
    expect(main[main.length - 1]).toMatchObject({ mediaId: "talk", role: "closer", keepAudio: true });
    expect(main[main.length - 1].reason).toContain("Give us a call");
    let at = 0;
    for (const s of main) { expect(s.start).toBeCloseTo(at, 5); at += s.duration; }
  });

  it("never shows the same moment twice, and every clip before a second shot from any", () => {
    const shown = plan.segments.filter((s) => s.mediaId !== "talk");
    expect(new Set(shown.map((s) => s.mediaId)).size).toBe(5);
    for (const a of shown) for (const b of shown) if (a !== b && a.mediaId === b.mediaId) expect(a.sourceEnd <= b.sourceStart + 1e-6 || b.sourceEnd <= a.sourceStart + 1e-6).toBe(true);
    cover.slice(1).forEach((s, i) => expect(s.mediaId).not.toBe(cover[i].mediaId));
  });

  it("puts a picture where it is mentioned, and the problem before the result", () => {
    const cloth = entry("C0042", 9, { analysis: analysis(9, { notes: [note(0, 9, "Wiping the sills with a cloth")] }) });
    const mentioned = planFirstCut([speaker, ...work.slice(0, 4), cloth], brief());
    const shown = layer(mentioned, "overlay").find((s) => s.mediaId === "C0042")!, heard = saidAt(mentioned, "sills");
    expect(shown.start).toBeLessThanOrEqual(heard + 0.4);
    expect(shown.start + shown.duration).toBeGreaterThan(heard);
    expect(shown.reason).toContain("as “sills");
    const story = planFirstCut([speaker, entry("a", 9, { mediaName: "after.mp4" }), entry("b", 9, { mediaName: "before.mp4" }), ...work.slice(0, 2)], brief()).segments.filter((s) => s.mediaId === "a" || s.mediaId === "b").sort((x, y) => x.start - y.start);
    expect(story[0].mediaId).toBe("b");
    expect(story[story.length - 1].mediaId).toBe("a");
  });

  it("keeps enough of a mentioned clip for the moment it is mentioned", () => {
    const lines = speak(["Hey there, my name is Robin from Clearview Glass.", "We wash every window of your home by hand.", "Look at the difference before and after on this kitchen window.", "Give us a call if you need a hand with your home."], { pause: 0.9 });
    for (const seconds of [4, 5.5, 7]) for (const targetDuration of [18, 24, 32, 45]) for (const pacing of ["calm", "balanced", "fast"] as const) {
      const cut = planFirstCut([entry("talk", lines.end, { transcript: lines.transcript }), entry("x", seconds, { mediaName: "before-dirty-window.mp4" }), entry("y", seconds, { mediaName: "after-clean-window.mp4" }), entry("z", seconds)], brief({ targetDuration, pacing, approach: "voiceover" }));
      const shown = cut.segments.filter((s) => s.mediaId !== "talk");
      for (const a of shown) for (const b of shown) if (a !== b && a.mediaId === b.mediaId) expect(a.sourceEnd <= b.sourceStart + 1e-6 || b.sourceEnd <= a.sourceStart + 1e-6).toBe(true);
      for (const s of shown) expect(s.duration).toBeGreaterThan(0.5);
    }
  });

  it("cuts the part without speech on the beat", () => {
    const beats = Array.from({ length: 120 }, (_, i) => i * 0.5);
    const onBeat = layer(planFirstCut([speaker, ...work], brief({ music: { ...music, beats } })), "main").filter((s) => !s.keepAudio);
    for (const s of onBeat) expect(Math.abs((s.start + s.duration) / 0.5 - Math.round((s.start + s.duration) / 0.5))).toBeLessThan(1e-6);
  });

  it("lets the voice run into the first shot of the work when the other clips run out", () => {
    const few = planFirstCut([speaker, ...["one", "two", "three"].map((id) => entry(id, 7))], brief({ targetDuration: 34 }));
    const voiceEnd = layer(few, "main").find((s) => !s.keepAudio)?.start;
    expect(few.approach).toBe("voiceover");
    if (voiceEnd !== undefined) expect(Math.max(...layer(few, "overlay").map((s) => s.start + s.duration))).toBeCloseTo(voiceEnd, 1);
  });

  it("without music has no silent part and says what music would add", () => {
    const dry = planFirstCut([speaker, ...work], brief({ music: undefined, targetDuration: 40 }));
    expect(dry.approach).toBe("voiceover");
    expect(layer(dry, "main").every((s) => s.keepAudio)).toBe(true);
    expect(dry.notices.join(" ")).toMatch(/Add music/);
  });

  it("closes on a picture under a call to action that was asked for", () => {
    const card = planFirstCut([speaker, ...work], brief({ ctaText: "Get a free quote" }));
    const last = layer(card, "main").slice(-1)[0];
    expect(last).toMatchObject({ role: "closer", keepAudio: false });
    expect(last.mediaId).not.toBe("talk");
    expect(layer(card, "main").slice(-2)[0].reason).toContain("Give us a call");
  });

  it("does not go back to what was said before the greeting", () => {
    const cold = speak(["Did you know dirty windows make a home look old?", "Hey there, my name is Robin from Clearview Glass.", "We are cleaning every window inside and out.", "Give us a call if you need a hand with your home."], { pause: 0.9 });
    const starts = layer(planFirstCut([entry("talk", cold.end, { transcript: cold.transcript }), ...work], brief({ targetDuration: 24 })), "main").filter((s) => s.keepAudio).map((s) => s.sourceStart);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });

  it("opens an alternative on another line", () => {
    const openings = [0, 1].map((variant) => layer(planFirstCut([speaker, ...work], brief({ variant })), "main")[0].reason);
    expect(openings[0]).not.toBe(openings[1]);
  });

  it("stays on the speaker when there is too little else to show, and says so when a voice-over was asked for", () => {
    expect(planFirstCut([speaker, ...work.slice(0, 2)], brief()).approach).toBe("talking");
    const asked = planFirstCut([speaker, entry("tiny", 2)], brief({ approach: "voiceover" }));
    expect(asked.approach).toBe("talking");
    expect(asked.notices.join(" ")).toMatch(/too little to show besides the speaker/);
    expect(() => planFirstCut(work, brief({ approach: "voiceover" }))).toThrow(/transcript/);
    // The other styles are still there for whoever picks them.
    expect(planFirstCut([speaker, ...work], brief({ approach: "talking" })).approach).toBe("talking");
    expect(planFirstCut([speaker, ...work], brief({ approach: "montage" })).approach).toBe("montage");
    expect(planFirstCut([speaker, ...work], brief({ targetDuration: 120 })).approach).toBe("talking");
  });

  it("uses clips with black moments and photos without showing the black or running past their end", () => {
    const patchy = entry("patchy", 12, { analysis: analysis(12, { shots: [shot(0, 5), shot(5, 6, { issues: ["black"] }), shot(6, 12)] }) });
    const mixed = planFirstCut([speaker, patchy, entry("photo", 0, { mediaType: "image", mediaName: "photo.jpg", analysis: analysis(0, { mediaType: "image", shots: [] }) }), ...work.slice(0, 3)], brief());
    for (const s of mixed.segments.filter((x) => x.mediaId === "patchy")) expect(s.sourceEnd <= 5 || s.sourceStart >= 6).toBe(true);
    for (const s of mixed.segments.filter((x) => x.mediaId === "photo")) expect(s).toMatchObject({ mediaType: "image", sourceStart: 0 });
    for (const s of mixed.segments.filter((x) => x.mediaType === "video")) expect(s.sourceEnd).toBeLessThanOrEqual(Math.max(12, talk.end) + 1e-6);
  });
});

describe("voice-over in the project", () => {
  const plan = planFirstCut([speaker, ...work], brief());
  const source = project([media("talk", talk.end), ...work.map((e) => media(e.mediaId, 9)), media("song", 60, "audio")]);
  const built = buildFirstCut(source, plan, {
    name: "Cut", settings: { width: 1080, height: 1920 }, words: new Map([["talk", talk.transcript.words]]), music: { mediaId: "song", duration: 60 },
    captions: { animationStyle: "none", maxWords: 8, removeFillers: true, phrases: {} },
  });
  const { timeline } = built.project;

  it("brings the music up while nobody speaks and keeps it under the voice otherwise", () => {
    const song = timeline.tracks.find((t) => t.name === "Music")!.clips[0], quiet = layer(plan, "main").filter((s) => !s.keepAudio);
    const lane = applyLiveDuckingToLane(song, timeline, []);
    const level = (time: number) => { const i = lane.findIndex((p) => p.time >= time), b = lane[i], a = lane[i - 1] ?? b; return a.time === b.time ? b.value : a.value + ((b.value - a.value) * (time - a.time)) / (b.time - a.time); };
    expect(level(quiet[0].start + quiet[0].duration / 2)).toBeCloseTo(0.85, 2);
    expect(level(quiet[0].start / 2)).toBeLessThan(0.15);
    expect(level(plan.duration - 1.6)).toBeLessThan(0.15);
  });

  it("brings the lines to one level and the music just above them, unless a volume was chosen", () => {
    const lines = layer(plan, "main").filter((s) => s.keepAudio);
    const levels = new Map<string, SoundLevel>([...lines.map((s, i): [string, SoundLevel] => [framingKey(s), { lufs: i ? -25 : -28, peakDb: -13 }]), ["song", { lufs: -14, peakDb: -4 }]]);
    const make = (volume?: number) => buildFirstCut(source, plan, { name: "Cut", settings: { width: 1080, height: 1920 }, words: new Map([["talk", talk.transcript.words]]), music: { mediaId: "song", duration: 60, ...(volume ? { volume } : {}) }, levels }).project.timeline;
    const main = make().tracks.find((t) => t.name === "Main")!.clips.filter((c) => c.volume > 0);
    expect(main.map((c, i) => (i ? -25 : -28) + 20 * Math.log10(c.volume)).every((lufs) => Math.abs(lufs + 16) < 0.6)).toBe(true);
    const song = (timeline: ReturnType<typeof make>) => timeline.tracks.find((t) => t.name === "Music")!.clips[0].volume;
    expect(-14 + 20 * Math.log10(song(make()))).toBeCloseTo(-13, 0);
    expect(song(make(0.3))).toBe(0.3);
  });

  it("captions only what is said, in the look of the phrases", () => {
    const quiet = layer(plan, "main").filter((s) => !s.keepAudio), from = quiet[0].start, to = from + quiet.reduce((sum, s) => sum + s.duration, 0);
    expect(timeline.subtitles.some((c) => c.startTime < to - 0.05 && c.endTime > from + 0.7)).toBe(false);
    expect(timeline.subtitles[0].style).toMatchObject({ fontFamily: "Montserrat", highlightColor: "#ffe11a" });
    expect(timeline.subtitles[0].cueSettings).toMatchObject({ line: 66 });
    expect(timeline.subtitles.flatMap((c) => c.words!.filter((w) => w.emphasis).map((w) => w.text))).toEqual(expect.arrayContaining(["Robin", "Clearview", "Glass", "Harbor", "Cafe"]));
  });
});
