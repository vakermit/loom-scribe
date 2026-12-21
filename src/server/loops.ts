/**
 * Breaking the narrator's loops, word by word, as it writes.
 *
 * A small model copies its own earlier wording forward: "her voice steady but with an undercurrent of", "like the hum
 * of a wire in the wind", a whole sentence from three replies back. The DRY sampler stops that inside the model
 * server, by making the token that would carry a repeat on less likely. LM Studio does not offer DRY (it was sent and
 * ignored, BENCH.md), and it has no way to name a token to ban without the model's own token numbers, which it does
 * not give out. What it does do is carry on from a half-written reply, and say which words it would have chosen next.
 *
 * So this works on words. While the reply streams, each finished word is checked: do the last `LOOP_WORDS` words
 * repeat a run the narrator has already written, in an earlier reply or earlier in this one? If so, the reply is cut
 * just before the word that completed the repeat, the model is asked for its likeliest next words there, the first
 * that does not carry the repeat on is taken, and the reply goes on from it. Five words in a row are let through: "the
 * key at her belt" is a fact said again, not a habit.
 *
 * A run does not reach across a line break or a quotation mark, and a paragraph's last words never join the next
 * one's first. What a character says is left alone: a keeper may say "nineteen years" every time she is asked, and a
 * first try that swapped words in speech turned that into "nineteen yours". It is the narrator's own wording that wears.
 *
 * A word the model itself gives less than a 1% chance is not taken: when nothing likelier is on offer, the repeat
 * stands.
 */

/** A run of this many words already written is a repeat; the last of them is the word swapped out. */
export const LOOP_WORDS = 6;
/** At most this many swaps in one reply: each one costs a short extra request. */
export const MAX_SWAPS = 6;
/** The least likely a word taken in place of a repeat may be, as a log-probability: 1%. */
export const MIN_LOGPROB = Math.log(0.01);

const BREAK = /["\u201c\u201d\n]/;

interface Word {
  word: string;
  start: number;
  end: number;
  segment: number;
}

/** Every word with where it starts and ends, and which stretch between line breaks and quotation marks it is in. */
function wordsOf(text: string): Word[] {
  const out: Word[] = [];
  let segment = 0;
  let last = 0;
  for (const m of text.matchAll(/[A-Za-z][A-Za-z'\u2019]*/g)) {
    if (BREAK.test(text.slice(last, m.index))) segment++;
    out.push({ word: m[0].toLowerCase().replace(/\u2019/g, "'"), start: m.index, end: m.index + m[0].length, segment });
    last = m.index + m[0].length;
  }
  return out;
}

/** Whether a text ends inside a quoted line: an odd number of straight quotes, or an opening curly quote not yet closed. */
export function inSpeech(text: string): boolean {
  const straight = (text.match(/"/g) ?? []).length;
  if (straight % 2 === 1) return true;
  return text.lastIndexOf("\u201c") > text.lastIndexOf("\u201d");
}

/** Every run of `n` words in the texts that stays within one stretch. */
export function runsOf(texts: string[], n = LOOP_WORDS): Set<string> {
  const out = new Set<string>();
  for (const text of texts) addRuns(wordsOf(text), n, out);
  return out;
}

function addRuns(words: Word[], n: number, into: Set<string>, upTo = words.length): void {
  for (let i = 0; i + n <= upTo; i++) {
    if (words[i]!.segment !== words[i + n - 1]!.segment) continue;
    into.add(words.slice(i, i + n).map((w) => w.word).join(" "));
  }
}

/**
 * Whether the reply so far ends on a repeat. Only finished words count: a reply that ends inside a word is checked
 * without it. Returns where the word that completes the repeat starts, with the whitespace before it, and that word.
 */
export function loopAt(text: string, before: Set<string>, n = LOOP_WORDS): { cut: number; word: string; run: string } | undefined {
  const words = wordsOf(text);
  // A word still being written is left until it is done.
  if (words.length && words.at(-1)!.end === text.length) words.pop();
  if (words.length < n) return undefined;
  const tail = words.slice(-n);
  if (tail[0]!.segment !== tail[n - 1]!.segment) return undefined;
  if (inSpeech(text.slice(0, tail[0]!.start))) return undefined;
  const run = tail.map((w) => w.word).join(" ");
  let seen = before.has(run);
  if (!seen) {
    // A loop inside this reply: the same run earlier on, ending before this one starts.
    const own = new Set<string>();
    addRuns(words, n, own, words.length - n);
    seen = own.has(run);
  }
  if (!seen) return undefined;
  const last = tail[n - 1]!;
  let cut = last.start;
  while (cut > 0 && /[ \t]/.test(text[cut - 1]!)) cut--;
  return { cut, word: last.word, run };
}

/**
 * The first of the model's next choices that does not carry the repeat on: it must hold a letter, and must not be
 * the banned word, the start of it, or the banned word with more after it ("under" for "undercurrent"). Given the run
 * and the runs already written, it must not make another repeat either: swapping "did not look up" for "did not look
 * away", when both have been written before, only trades one for the other.
 */
export function pickOther(choices: { text: string; logprob?: number }[], banned: string, run?: string, written?: Set<string>): string | undefined {
  const lead = run?.split(" ").slice(0, -1).join(" ");
  for (const c of choices) {
    if (c.logprob !== undefined && c.logprob < MIN_LOGPROB) continue;
    const letters = c.text.toLowerCase().replace(/\u2019/g, "'").match(/[a-z][a-z']*/)?.[0];
    if (!letters) continue;
    if (banned.startsWith(letters) || letters.startsWith(banned)) continue;
    if (lead && written?.has(`${lead} ${letters}`)) continue;
    // A choice that starts a new paragraph or speech mid-sentence is not taken either.
    if (BREAK.test(c.text)) continue;
    return c.text;
  }
  return undefined;
}
