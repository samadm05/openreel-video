import { describe, expect, it } from "vitest";
import { renameSequence } from "../timeline/sequences";
import { buildCaptions, wordsInClip } from "./caption-build";
import { planFirstCut, type FirstCutBrief } from "./first-cut";
import { buildFirstCut, isActiveSequenceEmpty } from "./first-cut-build";
import { describeProjectChanges, summarizeProjectDiff } from "./project-diff";
import { planHighlights, scoreSpeech } from "./speech-scoring";
import { analysis, entry, media, note, project, shot, speak } from "./test-fixtures";
import type { Clip } from "../types/timeline";

const brief = (change: Partial<FirstCutBrief> = {}): FirstCutBrief => ({ goal: "window cleaning with a free quote", targetDuration: 15, pacing: "balanced", approach: "auto", ...change });
const contiguous = (segments: readonly { start: number; duration: number; layer: string }[]) => {
  let at = 0;
  for (const segment of segments.filter((s) => s.layer === "main")) { expect(segment.start).toBeCloseTo(at, 5); at += segment.duration; }
  return at;
};
const talk = speak([
  "Um so I am going to start again.",
  "Did you know dirty windows can make your home look ten years older?",
  "We clean every window by hand with pure water.",
  "We clean every window by hand with pure water today.",
  "My cousin likes fishing on the weekend.",
  "Every visit includes the frames and the sills.",
  "Call today for your free quote.",
], { pause: 0.8 });
const footage = [
  entry("talk", talk.end, { transcript: talk.transcript }),
  entry("before", 12, { mediaName: "before dirty glass.mp4" }),
  entry("after", 12, { mediaName: "after clean glass.mp4" }),
];

describe("talking first cut", () => {
  const plan = planFirstCut(footage, brief({ ctaText: "Get a free quote", hookText: "Your windows are ageing your home" }));
  const mains = plan.segments.filter((s) => s.layer === "main");

  it("opens on the strongest line, keeps to the length and leaves out the off-topic line and the abandoned take", () => {
    expect(plan.approach).toBe("talking");
    expect(mains[0].reason).toContain("Did you know dirty windows");
    expect(plan.duration).toBeLessThanOrEqual(15.6);
    expect(contiguous(plan.segments)).toBeCloseTo(plan.duration, 5);
    const said = mains.map((s) => s.reason).join(" ");
    expect(said).not.toContain("pure water.”");
    const spoken = (from: number, to: number) => mains.some((s) => s.sourceStart < to - 0.05 && s.sourceEnd > from + 0.05);
    expect(spoken(talk.cues[2].startTime, talk.cues[2].endTime)).toBe(false);
    expect(spoken(talk.cues[6].startTime, talk.cues[6].endTime)).toBe(true);
  });
  it("covers the voice with silent cutaways and puts titles where they belong", () => {
    const broll = plan.segments.filter((s) => s.layer === "overlay");
    expect(broll.length).toBeGreaterThan(0);
    expect(broll.every((s) => !s.keepAudio && s.mediaId !== "talk" && s.start + s.duration < plan.duration)).toBe(true);
    expect(plan.titles[0]).toMatchObject({ kind: "hook", start: 0 });
    const cta = plan.titles[1];
    expect(cta.start + cta.duration).toBeCloseTo(plan.duration, 5);
  });
  it("shows every clip once before any clip twice, also when its sound was never listened to", () => {
    const street = (id: string) => entry(id, 12, { analysis: { ...analysis(12), audio: { ...analysis(12).audio!, activity: [{ start: 0, end: 12 }] } } });
    const broll = planFirstCut([footage[0], street("washing"), entry("quiet", 12)], brief({ pacing: "fast", targetDuration: 30 })).segments.filter((s) => s.layer === "overlay").sort((a, b) => a.start - b.start);
    expect(broll.slice(0, 2).map((s) => s.mediaId)).toEqual(["quiet", "washing"]);
    expect(broll.every((s) => !s.keepAudio)).toBe(true);
  });
  it("keeps the second go of a line that is said twice in a row", () => {
    const twice = speak(["We are getting ready to put the decals on we are getting ready to put the decals on for the opening."]);
    const [line] = scoreSpeech("talk", twice.transcript);
    expect(line.ranges).toHaveLength(1);
    expect(line.ranges[0].start).toBeCloseTo(line.words[9].start, 5);
    const [plain] = scoreSpeech("talk", speak(["We clean and we clean and then we clean again."]).transcript);
    expect(plain.ranges[0].start).toBeCloseTo(plain.words[0].start, 5);
  });
  it("asks the viewer to act once, at the end, however strong that line would be as an opening", () => {
    const outro = speak(["If you want your shop windows done you should", "Give us a call."], { pause: 0.4 });
    const order = (lines: string[], targetDuration = 30) => {
      const said = speak(lines, { pause: 0.8 });
      return planFirstCut([entry("intro", said.end, { transcript: said.transcript }), entry("outro", outro.end, { transcript: outro.transcript })], brief({ targetDuration }))
        .segments.filter((s) => s.layer === "main").map((s) => s.reason.split("“")[1]);
    };
    const lines = ["Today we are out here cleaning a restaurant.", "Every visit includes the frames and the sills.", "If your home needs window cleaning in this part of town give us a call.", "We will help you out."];
    const cut = order(lines);
    expect(cut[0]).toContain("Today we are out here");
    expect(cut.filter((text) => /give us a call/i.test(text))).toEqual([expect.stringContaining("If your home needs")]);
    expect(cut.slice(-1)[0]).toMatch(/give us a call|We will help you out/);
    expect(scoreSpeech("a", speak(["They call us when the glass is dirty.", "So call us today."]).transcript).map((s) => s.invites)).toEqual([false, true]);
  });
  it("keeps the fullest take of a line, and one that was begun again only once", () => {
    const takes = speak([
      "Today we are out here today", "Today we are out here at the corner shop.", "We are cleaning their windows to get ready to put their decals on.",
      "We do all of them inside and out.", "Getting ready to put their decals on.", "Getting ready to put their hotels on.",
    ], { pause: 1.2 });
    expect(scoreSpeech("a", takes.transcript).filter((s) => !s.retake).map((s) => s.text.split(" ").slice(0, 4).join(" "))).toEqual(["Today we are out", "We are cleaning their", "We do all of"]);
    expect(scoreSpeech("a", speak(["We clean all of your windows.", "We clean all of your gutters and the downspouts too.", "We clean all of your screens."]).transcript).every((s) => !s.retake)).toBe(true);
    // Without punctuation nothing tells a broken-off line from the next one in a list.
    expect(scoreSpeech("a", speak(["we clean the windows", "we clean the frames as well"]).transcript).every((s) => !s.retake)).toBe(true);
  });
  it("leaves out what someone says in passing, and shows that clip as a picture after the quiet ones", () => {
    const chatter = speak(["And then get the other side, watch that ladder over there"]);
    const plan = planFirstCut([footage[0], entry("ladder", 12, { transcript: chatter.transcript }), entry("quiet", 12)], brief({ targetDuration: 60, approach: "talking" }));
    expect(plan.segments.filter((s) => s.layer === "main").every((s) => s.mediaId === "talk")).toBe(true);
    expect(plan.segments.filter((s) => s.layer === "overlay").sort((a, b) => a.start - b.start).slice(0, 2).map((s) => [s.mediaId, s.keepAudio])).toEqual([["quiet", false], ["ladder", false]]);
    // A script that was recorded one line at a time keeps all its lines.
    const script = ["Dirty windows make a home look old.", "But we can help with that.", "And we clean the frames too."].map((text, i) => { const said = speak([text]); return entry(`take${i}`, said.end, { transcript: said.transcript }); });
    expect(new Set(planFirstCut(script, brief({ approach: "talking" })).segments.map((s) => s.mediaId)).size).toBe(3);
    // When it is all there is, it is used.
    expect(planFirstCut([entry("ladder", 12, { transcript: chatter.transcript })], brief({ approach: "talking" })).segments[0].mediaId).toBe("ladder");
  });
  it("shows every clip when there is room for it, and lays pictures over the places where the speaker's picture jumps", () => {
    const pictures = ["one", "two", "three"].map((id) => entry(id, 6));
    const { segments } = planFirstCut([footage[0], ...pictures], brief({ targetDuration: 30, pacing: "fast", approach: "talking" }));
    const broll = segments.filter((s) => s.layer === "overlay").sort((a, b) => a.start - b.start);
    expect(new Set(broll.map((s) => s.mediaId)).size).toBe(3);
    broll.slice(1).forEach((s, i) => expect(s.start - broll[i].start - broll[i].duration).toBeGreaterThan(1.2));
    const jumps = segments.filter((s, i) => i > 0 && s.layer === "main" && segments[i - 1].layer === "main").map((s) => s.start);
    expect(broll.filter((s) => jumps.some((time) => time > s.start && time < s.start + s.duration)).length).toBeGreaterThanOrEqual(2);
  });
  it("treats a sentence with a long pause in it as one line, without the pause", () => {
    const [line, ...rest] = scoreSpeech("a", speak(["If you need a hand with your windows,", "give us a call."], { pause: 1.4 }).transcript);
    expect(rest).toEqual([]);
    expect(line).toMatchObject({ invites: true, text: "If you need a hand with your windows, give us a call." });
    expect(line.ranges).toHaveLength(2);
  });
  it("shows the problem before the result, whatever order the clips were added in", () => {
    const pictures = [entry("clean", 12, { mediaName: "after-clean-window.mp4", analysis: analysis(12, { shots: [shot(0, 12, { quality: 0.95 })] }) }), entry("dirty", 12, { mediaName: "before-dirty-window.mp4", analysis: analysis(12, { shots: [shot(0, 12, { quality: 0.5 })] }) })];
    const broll = planFirstCut([footage[0], ...pictures], brief({ pacing: "fast", targetDuration: 30 })).segments.filter((s) => s.layer === "overlay").sort((a, b) => a.start - b.start);
    expect(broll.slice(0, 2).map((s) => s.mediaId)).toEqual(["dirty", "clean"]);
  });
  it("closes on the result, silent and unseen until then, when the words stop short of the length asked for", () => {
    const spoken = planFirstCut(footage, brief({ targetDuration: 60 })).duration;
    const asked = brief({ targetDuration: spoken + 3, pacing: "fast" });
    const plan = planFirstCut(footage, { ...asked, ctaText: "Get a free quote" });
    const closing = plan.segments.find((s) => s.start + s.duration === plan.duration)!;
    expect(plan.duration).toBeCloseTo(spoken + 3, 1);
    expect(closing).toMatchObject({ mediaId: "after", layer: "main", role: "closer", keepAudio: false });
    expect(plan.segments.filter((s) => s !== closing && s.mediaId === closing.mediaId && s.sourceStart < closing.sourceEnd && s.sourceEnd > closing.sourceStart)).toEqual([]);
    expect(contiguous(plan.segments)).toBeCloseTo(plan.duration, 5);
    // One long take of the result can both close the cut and be shown over the words.
    const take = footage.map((e) => e.mediaId === "after" ? { ...e, analysis: { ...e.analysis!, shots: [{ ...e.analysis!.shots[0], start: 0, end: e.duration, keyTime: e.duration / 2 }] } } : e);
    const shared = planFirstCut(take, brief({ targetDuration: spoken + 4, pacing: "calm", ctaText: "Get a free quote" })).segments.filter((s) => s.mediaId === "after");
    expect(shared.map((s) => s.layer).sort()).toEqual(["main", "overlay"]);
    expect(Math.min(...shared.map((s) => s.sourceEnd))).toBeLessThanOrEqual(Math.max(...shared.map((s) => s.sourceStart)));
    // Without a call to action the cut still ends with the last words.
    expect(planFirstCut(footage, asked).duration).toBeCloseTo(spoken, 5);
  });
  it("shows a cutaway while its subject is mentioned and says so", () => {
    const pictures = [entry("street", 12, { mediaName: "street.mp4" }), entry("frames", 12, { mediaName: "C0042.mp4", analysis: analysis(12, { notes: [note(0, 12, "Wiping the sills with a cloth")] }) })];
    const plan = planFirstCut([footage[0], ...pictures], brief({ targetDuration: 30 }));
    const spoken = talk.transcript.words.find((w) => w.text.startsWith("sills"))!.start;
    const line = plan.segments.find((s) => s.layer === "main" && s.sourceStart <= spoken && s.sourceEnd > spoken)!;
    const cutaway = plan.segments.find((s) => s.mediaId === "frames")!;
    const heard = line.start + spoken - line.sourceStart;
    expect(cutaway.start).toBeLessThanOrEqual(heard + 0.4);
    expect(cutaway.start + cutaway.duration).toBeGreaterThan(heard);
    expect(cutaway.reason).toContain("as “sills” is said");
  });
  it("gives a different opening for each variant", () => {
    const openings = [0, 1].map((variant) => planFirstCut(footage, brief({ variant })).segments[0].sourceStart);
    expect(new Set(openings).size).toBe(2);
  });
  it("says so when there is not enough speech instead of padding", () => {
    expect(planFirstCut(footage, brief({ targetDuration: 60, approach: "talking" })).notices.join(" ")).toMatch(/short of the 60 s/);
  });
});

describe("montage first cut", () => {
  const clips = [
    entry("a", 30, { mediaName: "before.mp4", analysis: analysis(30, { shots: [shot(0, 10, { quality: 0.6 }), shot(10, 12, { issues: ["black"], quality: 0 }), shot(12, 30)] }) }),
    entry("b", 20, { mediaName: "scrubbing.mp4" }),
    entry("c", 20, { mediaName: "after.mp4", analysis: analysis(20, { shots: [shot(0, 20, { quality: 0.95 })], notes: [note(0, 20, "Sparkling result")] }) }),
  ];
  it("fills the length exactly from several files, skips black, and tells a before/after story that opens on the result", () => {
    const plan = planFirstCut(clips, brief({ targetDuration: 20, pacing: "fast" }));
    expect(plan.approach).toBe("montage");
    expect(contiguous(plan.segments)).toBeCloseTo(20, 1);
    expect(plan.segments[0]).toMatchObject({ mediaId: "c", role: "hook" });
    expect(plan.segments[1].mediaId).toBe("a");
    expect(plan.segments[plan.segments.length - 1].mediaId).toBe("c");
    expect(new Set(plan.segments.map((s) => s.mediaId)).size).toBe(3);
    expect(plan.segments.some((s) => s.mediaId === "a" && s.sourceStart < 12 && s.sourceEnd > 10)).toBe(false);
  });
  it("never shows the same source moment twice", () => {
    const { segments } = planFirstCut(clips, brief({ targetDuration: 25, pacing: "balanced" }));
    for (const [i, x] of segments.entries()) for (const y of segments.slice(i + 1))
      expect(x.mediaId === y.mediaId && x.sourceStart < y.sourceEnd - 1e-6 && y.sourceStart < x.sourceEnd - 1e-6).toBe(false);
  });
  it("lands cuts on beats and mutes camera sound under music", () => {
    const beats = Array.from({ length: 80 }, (_, i) => i * 0.5);
    const { segments } = planFirstCut(clips, brief({ targetDuration: 16, pacing: "fast", music: { mediaId: "m", duration: 40, beats } }));
    expect(segments.every((s) => !s.keepAudio)).toBe(true);
    for (const s of segments.slice(0, -1)) expect(((s.start + s.duration) * 2) % 1).toBeCloseTo(0, 5);
  });
  it("is honest about too little footage and refuses unusable input", () => {
    expect(planFirstCut([entry("x", 3)], brief({ targetDuration: 30 })).notices.join(" ")).toMatch(/only enough distinct footage/);
    expect(() => planFirstCut([entry("x", 3, { mediaType: "audio" })], brief())).toThrow(/video or image/);
    expect(() => planFirstCut([entry("x", 3)], brief({ approach: "talking" }))).toThrow(/transcript/);
    expect(() => planFirstCut([entry("x", 3, { analysis: analysis(3, { shots: [shot(0, 3, { issues: ["black"] })] }) })], brief())).toThrow(/usable footage/);
  });
});

describe("highlights", () => {
  const long = speak([
    "And then we moved on to the other thing.",
    "What is the one mistake every new business makes?", "They never ask for the sale.", "Ask once and you double your chances.",
    "Anyway that was a long week.", "It rained a lot.",
    "Here is how you price your first job.", "Take your hourly cost and add half.", "Never go below that number.",
  ], { pause: 0.5 });
  it("returns separate passages that start on their own and explains them", () => {
    const found = planHighlights([{ mediaId: "m", transcript: long.transcript }], { count: 2, minDuration: 5, maxDuration: 9 });
    expect(found).toHaveLength(2);
    expect(found[0].score).toBeGreaterThanOrEqual(found[1].score);
    const [first, second] = [...found].sort((a, b) => a.start - b.start);
    expect(first.title).toMatch(/^What is the one mistake/);
    expect(second.title).toMatch(/^Here is how/);
    expect(first.end).toBeLessThanOrEqual(second.start);
    for (const f of found) { expect(f.spoken).toBeGreaterThanOrEqual(5); expect(f.spoken).toBeLessThanOrEqual(9); expect(f.reasons.length).toBeGreaterThan(0); }
  });
  it("leaves out remarks about the recording, but not sentences that only sound like them", () => {
    const remarks = ["Let me say that again.", "Sorry, let’s start over.", "Um, okay, take two.", "Hold on.", "Can we do that one more time?", "Are we recording?", "I'm going to start again."];
    const content = ["Let me say that again and again our prices never change.", "Take two minutes to call us.", "Hold on to your old windows.", "We start over on every pane.", "Let us do that for you."];
    const flags = (lines: string[]) => lines.map((line) => scoreSpeech("m", speak([line]).transcript)[0].retake);
    expect(flags(remarks)).toEqual(remarks.map(() => true));
    expect(flags(content)).toEqual(content.map(() => false));
  });
  it("drops hesitations from the spoken ranges", () => {
    const [segment] = scoreSpeech("m", speak(["We um really clean windows."]).transcript);
    expect(segment.ranges).toHaveLength(2);
    expect(segment.spoken).toBeCloseTo(1.2);
  });
});

describe("captions", () => {
  const clip = (change: Partial<Clip>): Clip => ({ id: "c", mediaId: "m", trackId: "t", startTime: 10, duration: 5, inPoint: 2, outPoint: 7, effects: [], audioEffects: [], volume: 1, keyframes: [], transform: { position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0, anchor: { x: 0.5, y: 0.5 }, opacity: 1 }, ...change });
  it("maps source words onto the clip, including its speed, and refuses to guess for reversed clips", () => {
    const { transcript } = speak(["one two three four five six seven eight nine ten."], { rate: 1 });
    expect(wordsInClip(clip({}), transcript.words).map((w) => [w.text, w.start])).toEqual([["three", 10], ["four", 11], ["five", 12], ["six", 13], ["seven", 14]]);
    expect(wordsInClip(clip({ speed: 2, duration: 2.5 }), transcript.words).map((w) => w.start)).toEqual([10, 10.5, 11, 11.5, 12]);
    expect(wordsInClip(clip({ reversed: true }), transcript.words)).toEqual([]);
  });
  it("breaks at sentence ends, pauses and the word limit, and keeps word timing", () => {
    const { transcript } = speak(["We clean windows. Every um single one of them by hand today."]);
    const cues = buildCaptions(transcript.words, { idPrefix: "x", maxWords: 4, removeFillers: true, animationStyle: "karaoke" });
    expect(cues.map((c) => c.text)).toEqual(["We clean windows.", "Every single one of", "them by hand today."]);
    expect(cues[0].words).toHaveLength(3);
    expect(cues[0].animationStyle).toBe("karaoke");
    for (let i = 1; i < cues.length; i++) expect(cues[i].startTime).toBeGreaterThanOrEqual(cues[i - 1].endTime - 1e-9);
  });
});

describe("building the cut", () => {
  const items = [media("talk", talk.end), media("before", 12), media("after", 12), media("song", 6, "audio", "song.mp3"), media("logo", 0, "image", "logo.png")];
  const plan = planFirstCut(footage, brief({ ctaText: "Get a free quote" }));
  const options = {
    name: "First cut", settings: { width: 1080, height: 1920 }, words: new Map([["talk", talk.transcript.words]]),
    captions: { animationStyle: "word-highlight" as const, maxWords: 4, removeFillers: true }, music: { mediaId: "song", duration: 6 }, logo: { mediaId: "logo" }, look: { accentColor: "#0055ff" },
  };
  it("fills an empty project with frame-aligned, gap-free, in-range clips and synced captions", () => {
    const before = project(items);
    const built = buildFirstCut(before, plan, options);
    const { timeline, settings, textClips } = built.project;
    expect(before.timeline.tracks[0].clips).toEqual([]);
    expect(built).toMatchObject({ sequenceId: built.project.activeSequenceId, sequenceName: "First cut" });
    expect(settings).toMatchObject({ width: 1080, height: 1920 });
    expect(timeline.tracks.map((t) => t.name)).toEqual(["Titles", "Logo", "Cutaways", "Main", "Music"]);
    const main = timeline.tracks.find((t) => t.name === "Main")!.clips;
    main.forEach((clip, i) => {
      expect(clip.startTime * 30).toBeCloseTo(Math.round(clip.startTime * 30), 5);
      if (i) expect(clip.startTime).toBeCloseTo(main[i - 1].startTime + main[i - 1].duration, 6);
      expect(clip.outPoint).toBeLessThanOrEqual(talk.end + 1e-6);
      expect(clip.outPoint - clip.inPoint).toBeCloseTo(clip.duration, 6);
      expect(clip.transform.fitMode).toBe("cover");
    });
    const music = timeline.tracks.find((t) => t.name === "Music")!.clips;
    expect(music.reduce((n, c) => n + c.duration, 0)).toBeCloseTo(timeline.duration, 5);
    expect(music[0].metadata?.liveDucking).toMatchObject({ enabled: true });
    expect(music[music.length - 1].fade?.fadeOut).toBeGreaterThan(0);
    expect(textClips).toHaveLength(1);
    expect(textClips![0].style).toMatchObject({ color: "#ffffff", backgroundBox: { color: "#0055ff" } });
    expect(built.captionCount).toBeGreaterThan(3);
    expect(timeline.subtitles[0].text).toMatch(/^Did you know/);
    expect(timeline.subtitles[0].style?.highlightColor).toBe("#0055ff");
    expect(timeline.subtitles.every((c) => c.startTime >= 0 && c.endTime <= timeline.duration + 0.61)).toBe(true);
  });
  it("puts later cuts in their own sequences and leaves earlier ones untouched", () => {
    const first = buildFirstCut(project(items), plan, options).project;
    expect(isActiveSequenceEmpty(first)).toBe(false);
    const second = buildFirstCut(first, planFirstCut(footage, brief({ variant: 1, ctaText: "Book now" })), options);
    const third = buildFirstCut(second.project, plan, options);
    expect(second.project.sequences).toHaveLength(2);
    expect([second.sequenceName, third.sequenceName]).toEqual(["First cut 2", "First cut 3"]);
    expect(second.project.sequences![0].timeline.tracks).toEqual(first.timeline.tracks);
    expect(second.project.textClips).toHaveLength(2);
    const diff = describeProjectChanges(first, second.project);
    expect(diff.changes[0]).toMatchObject({ kind: "added", subject: "sequence", count: 1 });
    expect(diff.changes[0].text).toContain("First cut");
  });
  it("keeps the name of an empty sequence the user named", () => {
    const named = renameSequence(project(items), "seq_main", "Spring campaign");
    if (!named.ok) throw new Error(named.message);
    expect(buildFirstCut(named.project, plan, options).sequenceName).toBe("Spring campaign");
  });
});

describe("project diff", () => {
  it("says what changed in plain words", () => {
    const plan = planFirstCut([entry("a", 20), entry("b", 20)], brief({ approach: "montage", targetDuration: 8 }));
    const before = buildFirstCut(project([media("a", 20), media("b", 20)]), plan, { name: "Cut", settings: { width: 1080, height: 1920 } }).project;
    const tracks = before.timeline.tracks.map((t) => t.name !== "Main" ? t : { ...t, clips: t.clips.slice(1).map((c, i) => i ? c : { ...c, volume: 0.5, inPoint: c.inPoint + 0.2, duration: c.duration - 0.2 }) });
    const after = { ...before, timeline: { ...before.timeline, tracks, subtitles: [{ id: "s", text: "Hi", startTime: 0, endTime: 1 }] } };
    const texts = describeProjectChanges(before, after).changes.map((c) => c.text);
    expect(texts).toEqual(["1 clip removed", "1 clip trimmed", "1 clip re-leveled", "1 caption added"]);
    expect(summarizeProjectDiff(describeProjectChanges(before, before))).toBe("No changes");
  });
});
