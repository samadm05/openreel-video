import type { Subtitle, SubtitleWord } from "../types/timeline";

const share = (texts: readonly string[], from: number, to: number, emphasis: boolean): SubtitleWord[] => {
  const total = texts.reduce((sum, text) => sum + text.length + 1, 0);
  let at = from;
  return texts.map((text, i) => {
    const end = i === texts.length - 1 ? to : at + ((to - from) * (text.length + 1)) / total;
    const word = { text, startTime: at, endTime: end, ...(emphasis ? { emphasis } : {}) };
    at = end;
    return word;
  });
};

/**
 * A caption with corrected text. Animated captions are drawn from their words, so the words follow the text: those that
 * did not change keep their times, and the new ones share the time of what they replace.
 */
export function withCaptionText(cue: Subtitle, text: string): Subtitle {
  const old = cue.words;
  if (!old?.length) return { ...cue, text };
  const next = text.split(/\s+/).filter(Boolean);
  const least = Math.min(old.length, next.length);
  let head = 0;
  while (head < least && old[head].text === next[head]) head++;
  let tail = 0;
  while (tail < least - head && old[old.length - 1 - tail].text === next[next.length - 1 - tail]) tail++;
  const replaced = old.slice(head, old.length - tail), typed = next.slice(head, next.length - tail);
  const before = old.slice(0, head), after = old.slice(old.length - tail);
  if (!typed.length) return { ...cue, text, words: [...before, ...after] };
  if (typed.length === replaced.length) return { ...cue, text, words: [...before, ...typed.map((word, i) => ({ ...replaced[i], text: word })), ...after] };

  const emphasis = replaced.length > 0 && replaced.every((word) => word.emphasis);
  let from = replaced[0]?.startTime ?? before[before.length - 1]?.endTime ?? cue.startTime;
  let to = replaced[replaced.length - 1]?.endTime ?? after[0]?.startTime ?? cue.endTime;
  // A word typed where there is no pause takes its time from the word before it, or else from the one after.
  const needed = 0.08 * typed.length;
  if (to - from < needed) {
    const giver = before[before.length - 1], receiver = after[0];
    if (giver) {
      from = giver.startTime + (giver.endTime - giver.startTime) / 2;
      before[before.length - 1] = { ...giver, endTime: from };
    } else if (receiver) {
      to = receiver.startTime + (receiver.endTime - receiver.startTime) / 2;
      after[0] = { ...receiver, startTime: to };
    }
  }
  return { ...cue, text, words: [...before, ...share(typed, from, to, emphasis), ...after] };
}
