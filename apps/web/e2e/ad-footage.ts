import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { E2E_FFMPEG } from "./env";
import { importInput, serveLocalFfmpegCore } from "./helpers";

/** Synthetic raw footage for a window-cleaning ad, shared by the tests that turn it into videos. */
const DIR = join(tmpdir(), "openreel-create-e2e");
const LINES = [
  "Did you know dirty windows can make your whole house look ten years older?",
  "Um, so, we are a local family business and we clean every window by hand.",
  "We use pure water so there are no streaks and no spots left behind.",
  "Let me say that again.",
  "Most homes take us less than two hours from start to finish.",
  "Look at the difference before and after on this kitchen window.",
  "We also clean the frames and the sills at no extra cost.",
  "You pay nothing until you have checked every single window yourself.",
  "Our customers tell us the light in their rooms feels completely new.",
  "Call us today and get your free quote.",
];
const WORD = 0.32, PAUSE = 1.1;
function talk() {
  let at = 1;
  const segments = LINES.map((text) => {
    const words = text.split(" ").map((word) => ({ word, start: Number(at.toFixed(3)), end: Number((at += WORD).toFixed(3)) }));
    at += PAUSE;
    return { speaker: "Owner", words };
  });
  return { segments, duration: Math.ceil(at) };
}
const TALK = talk();
/** The footage: a talk whose words are known, a dirty window, a clean one, and a click track. */
export const FILES = { talk: join(DIR, "owner-talk.mp4"), before: join(DIR, "before-dirty-window.mp4"), after: join(DIR, "after-clean-window.mp4"), music: join(DIR, "music.wav") };

/** More of the work, for a cut that shows it while the voice carries on. */
export const WORK = ["hose", "ladder", "van"].map((name) => join(DIR, `${name}.mp4`));

/** Renders the footage once; later runs find it in the temporary directory. */
export function makeAdFootage(): void {
  mkdirSync(DIR, { recursive: true });
  const make = (file: string, args: string[]) => { if (!existsSync(file)) execFileSync(E2E_FFMPEG, ["-y", "-v", "error", ...args, file]); };
  const x264 = ["-c:v", "libx264", "-preset", "veryfast", "-g", "30", "-pix_fmt", "yuv420p", "-c:a", "aac"];
  const speaking = TALK.segments.map((s) => `between(t,${s.words[0].start},${s.words.at(-1)!.end})`).join("+");
  make(FILES.talk, ["-f", "lavfi", "-i", `color=c=0x3a5a7a:size=640x360:rate=30:duration=${TALK.duration}`, "-f", "lavfi", "-i", `aevalsrc=exprs='0.25*sin(2*PI*180*t)*(${speaking})':s=48000:d=${TALK.duration}`,
    "-vf", "drawbox=x='260+20*sin(t*3)':y=90:w=120:h=180:color=0xd9a066:t=fill", ...x264, "-shortest"]);
  make(FILES.before, ["-f", "lavfi", "-i", "color=c=0x4a4030:size=640x360:rate=30:duration=7", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=7", "-vf", "noise=alls=30:allf=t", ...x264, "-shortest"]);
  make(FILES.after, ["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=7", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=7", ...x264, "-shortest"]);
  WORK.forEach((file, i) => make(file, ["-f", "lavfi", "-i", `testsrc2=size=640x360:rate=30:duration=9,hue=h=${60 + i * 90}`, "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=9", ...x264, "-shortest"]));
  make(FILES.music, ["-f", "lavfi", "-i", "aevalsrc=exprs='0.5*sin(2*PI*110*t)*exp(-18*mod(t,0.5))':s=48000:d=40"]);
}

/** Every sequence as a viewer would describe it. */
export const sequenceState = (page: Page) => page.evaluate(() => {
  const project = (window as any).__openreelE2E.project.getState().getFullProject();
  const describe = (s: any) => ({
    id: s.id, name: s.name, width: s.settings.width, height: s.settings.height, duration: s.timeline.duration,
    tracks: s.timeline.tracks.map((t: any) => ({ name: t.name, clips: t.clips.map((c: any) => ({ mediaId: c.mediaId, start: c.startTime, duration: c.duration, inPoint: c.inPoint })) })),
    captions: s.timeline.subtitles.map((c: any) => ({ start: c.startTime, end: c.endTime, text: c.text, line: c.cueSettings?.line as number | undefined, key: (c.words ?? []).filter((w: any) => w.emphasis).map((w: any) => w.text as string), highlight: c.style?.highlightColor, animation: c.animationStyle as string | undefined, words: c.words?.length ?? 0 })),
    titles: (project.textClips ?? []).filter((c: any) => s.timeline.tracks.some((t: any) => t.id === c.trackId)).map((c: any) => ({ text: c.text, start: c.startTime, end: c.startTime + c.duration, box: c.style.backgroundBox?.color })),
  });
  const active = { id: project.activeSequenceId, name: "", settings: project.settings, timeline: project.timeline };
  const all = (project.sequences ?? []).map((s: any) => describe(s.id === project.activeSequenceId ? { ...active, name: s.name } : s));
  return { active: describe(active), sequences: all as ReturnType<typeof describe>[], media: project.mediaLibrary.items.map((m: any) => ({ id: m.id, name: m.name, size: m.metadata.fileSize })) };
});

/** Open an empty project holding these files, with the talk's transcript imported. */
export async function openWithFootage(page: Page, files: string[]) {
  await page.getByRole("button", { name: "Media", exact: true }).click();
  await importInput(page).setInputFiles(files);
  await page.getByLabel(`Select media ${files.at(-1)!.split("/").at(-1)}`).waitFor({ timeout: 90_000 });
  await page.getByLabel("Select media owner-talk.mp4").dblclick();
  await page.getByTestId("source-transcript-toggle").click();
  await page.getByTestId("source-transcript-import-input").setInputFiles({ name: "talk.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ language: "en", segments: TALK.segments })) });
  await expect(page.locator("[data-word-index]").first()).toBeVisible();
}
export async function newProject(page: Page) {
  await serveLocalFfmpegCore(page);
  await page.addInitScript(() => { localStorage.setItem("openreel-onboarding-complete", "true"); localStorage.setItem("openreel-mograph-tour-complete", "true"); });
  await page.goto("/");
  await page.getByRole("button", { name: /Horizontal/ }).click();
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
}
