import { footageTerms } from "./footage-search";

/** A spoken word on the sequence. */
export interface TimedWord {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly speaker?: string;
}

/** A spoken word as a caption shows it. */
export interface CaptionWord extends TimedWord { readonly emphasis?: boolean }

export const SENTENCE_END = /[.!?…]["')\]”’]*$/;
export const CLAUSE_END = /[,;:–—]["')\]”’]*$/;

/** Words that lean on the next one: a caption should not end on them, and a title keeps them small. English only. */
const SMALL = new Set("a an the is are was be of to in at on for and or but with as by from".split(" "));
const LEANING = new Set([...SMALL, ..."my our your their his her its we you they i it this that these those so if no not very all can will would".split(" ")]);
/** Words that belong to the one before them ("clean up", "a year ago"): a caption should not start with them. */
const FOLLOWING = new Set("up down out off away back ago too either again".split(" "));
/** Words that begin a new part of the sentence. */
const OPENING = new Set("and but so because to for at in on with from before after when while who which that if or".split(" "));
/** Common words that tell English from other languages. */
const ENGLISH = new Set("the and to of is you we our your it this that for with are have they what be do on".split(" "));
/** Said all the time and never what a video is about, even when its description uses them. */
const PLAIN = new Set([...LEANING, ...FOLLOWING, ...OPENING, ...ENGLISH, ..."us me him hers ours yours theirs them get gets got getting here there now then just want need go going let".split(" ")]);
const IDEAL_WORDS = 5;

const bare = (text: string) => text.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const starts = (words: readonly TimedWord[], i: number) => i === 0 || SENTENCE_END.test(words[i - 1].text) || words[i - 1].speaker !== words[i].speaker;

/** Which words belong to a name: written with a capital where the sentence does not ask for one. */
export function nameWords(words: readonly TimedWord[]): boolean[] {
  const capital = words.map(({ text }) => /^[^\p{L}\p{N}]*\p{Lu}/u.test(text) && !/^I(?:['’]\p{L}+)?$/u.test(text.replace(/[^\p{L}'’]+$/u, "")));
  const inside = words.map((_, i) => !starts(words, i));
  const names = capital.map((big, i) => big && inside[i]);
  // Text in capitals or in Title Case says nothing about names.
  if (names.filter(Boolean).length > inside.filter(Boolean).length * 0.45) return words.map(() => false);
  const known = new Set(words.filter((_, i) => names[i]).map((w) => bare(w.text)));
  return names.map((name, i) => name || (capital[i] && known.has(bare(words[i].text))) ||
    // "Salt and Pepper" is one name.
    (!!names[i - 1] && !!names[i + 1] && !SENTENCE_END.test(words[i - 1].text) && !CLAUSE_END.test(words[i - 1].text) && /^(?:and|&|of|the|de|la|und|y|et)$/i.test(words[i].text)));
}

/** Split what is said into phrases that fill evenly and break where a reader would. */
export function groupPhrases(words: readonly TimedWord[], limits: { maxWords: number; maxChars: number; maxGap: number }): CaptionWord[][] {
  const names = nameWords(words), groups: CaptionWord[][] = [];
  const marked = words.map((word, i): CaptionWord => (names[i] ? { ...word, emphasis: true } : word));
  const sentence = (from: number, to: number) => {
    // The cheapest way to split words `from`..`to`: `cost[i]` ends a phrase before word i.
    const cost = [0], back = [0];
    for (let i = 1; i <= to - from; i++) {
      cost[i] = Infinity; back[i] = i - 1;
      const last = words[from + i - 1], next = from + i < to ? words[from + i] : null;
      let chars = -1;
      let edge = 0;
      if (next) {
        if (names[from + i - 1] && names[from + i]) edge += 2;
        if (LEANING.has(bare(last.text))) edge += 0.6;
        if (FOLLOWING.has(bare(next.text))) edge += 0.5;
        else if (OPENING.has(bare(next.text))) edge -= 0.2;
        if (CLAUSE_END.test(last.text)) edge -= 0.8;
        edge -= Math.min(0.4, Math.max(0, next.start - last.end));
      }
      for (let size = 1; size <= Math.min(i, limits.maxWords); size++) {
        chars += words[from + i - size].text.length + 1;
        if (size > 1 && chars > limits.maxChars) break;
        const total = cost[i - size] + ((size - IDEAL_WORDS) / IDEAL_WORDS) ** 2 + 0.15 + (size === 1 ? 0.5 : 0) + edge;
        if (total < cost[i] - 1e-9) { cost[i] = total; back[i] = i - size; }
      }
    }
    const found: CaptionWord[][] = [];
    for (let i = to - from; i > 0; i = back[i]) found.unshift(marked.slice(from + back[i], from + i));
    groups.push(...found);
  };
  let from = 0;
  for (let i = 1; i <= words.length; i++) {
    if (i < words.length && !starts(words, i) && words[i].start - words[i - 1].end <= limits.maxGap) continue;
    if (i > from) sentence(from, i);
    from = i;
  }
  return groups;
}

/** The words as they are written on screen, with the key words marked. */
export function phraseWords(groups: readonly (readonly CaptionWord[])[], terms?: ReadonlySet<string>): CaptionWord[][] {
  const all = groups.flat();
  const english = all.filter((w) => ENGLISH.has(bare(w.text))).length >= all.length * 0.12;
  const said = new Set<string>();
  return groups.map((group) => {
    let marked = group.map((word): CaptionWord => (/\d/.test(word.text) ? { ...word, emphasis: true } : word));
    if (terms?.size && !marked.some((word) => word.emphasis)) {
      const key = marked.findIndex((word) => !PLAIN.has(bare(word.text)) && footageTerms(word.text).some((term) => terms.has(term) && !said.has(term)));
      marked = marked.map((word, i) => (i === key ? { ...word, emphasis: true } : word));
    }
    for (const word of group) for (const term of footageTerms(word.text)) said.add(term);
    return marked.map((word, i) => {
      const text = word.text.replace(/(?<=[\p{L}\p{N}%'’"”)\]?])[,.;:…!–—-]+$/u, "");
      // "iPhone" and "McDonald" are written the way their owners write them.
      const keep = !english || (i > 0 && i < marked.length - 1 && SMALL.has(bare(text))) || /\p{Ll}\p{Lu}/u.test(text);
      return { ...word, text: keep ? text : text.replace(/^([^\p{L}\p{N}]*)(\p{Ll})/u, (_, lead: string, letter: string) => lead + letter.toUpperCase()) };
    });
  });
}
