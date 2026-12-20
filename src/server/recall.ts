import { estimateTokens } from "./util.ts";

/**
 * Recall: passages from earlier in a session that the model can no longer see, chosen because they share uncommon
 * words with the player's newest message. No model is involved. Scoring is BM25 over paragraph-sized pieces of the
 * narrator's own text, so a name, an object or a place the player brings up again pulls back the scene it came from.
 */

const STOP = new Set(
  "the and but for nor yet not with from into onto over under about after before again once then than that this these those there here where when what which who whom whose why how was were are has had have did does been being its his her hers him she they them their you your yours our ours out off all any some each just very can could would should will shall may might must said says say asked asks ask tell told back down still even much more most such only own same too also away upon while been one two"
    .split(" "),
);

/** English endings only, and only the safe ones: plurals, -ed and -ing. Other languages pass through untouched. */
function stem(w: string): string {
  if (!/^[a-z]+$/.test(w) || w.length < 4) return w;
  if (w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (/(s|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  return w;
}

/** The content words of a text, lightly stemmed so "keys" finds "key" and "burned" finds "burn". */
export function terms(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((w) => w.length >= 3 && !STOP.has(w))
    .map(stem);
}

const WORDS_PER_PIECE = 90;

/** A message cut into pieces of a paragraph or two, small enough that three of them cost little context. */
export function pieces(text: string): string[] {
  const out: string[] = [];
  let current = "";
  for (const para of text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)) {
    const joined = current ? `${current}\n\n${para}` : para;
    if (current && joined.split(/\s+/).length > WORDS_PER_PIECE) {
      out.push(current);
      current = para;
    } else current = joined;
  }
  if (current) out.push(current);
  return out;
}

export interface Recalled {
  text: string;
  score: number;
  /** What brought the passage back. Absent when only words were compared. */
  by?: "words" | "meaning" | "both";
}

/** Every piece of the given messages, in order: what `recall` scores, and what `similarity` must line up with. */
export function allPieces(older: string[]): string[] {
  return older.flatMap((text) => pieces(text));
}

/** Below this many pieces there is too little to tell a close passage from an ordinary one. */
export const MIN_FOR_MEANING = 8;
/**
 * A passage needs this much combined score to come back when meaning is compared: it must stand out from the others.
 * Kept low on purpose. A higher bar (2.5) looked better on the 140 passages of the benchmark, where it kept unrelated
 * messages from bringing anything back, and then missed the one passage that mattered in a real session of 34, where
 * the right one stood 2.35 deviations out. How far the best passage stands out depends on how many there are, and an
 * unrelated message has a best passage too, so no bar tells the two apart; the budget is what keeps recall cheap.
 */
const FLOOR = 1.5;

/**
 * Up to `max` pieces of `older` that bear on `query`, in the order they were written.
 * A piece must share two content words with the query, or one that is rare among the pieces: sharing "lamp" in a
 * story about a lighthouse proves nothing.
 *
 * With `similarity` (how close each piece is to the query in meaning, one number per piece of `allPieces(older)`),
 * the two are added: how many standard deviations a piece stands above the others in closeness, plus its word score
 * as a share of the best word score. So a passage comes back for sharing rare words, for being about the same thing
 * in other words, or for a little of both.
 */
export function recall(older: string[], query: string, options: { maxTokens: number; max?: number; similarity?: number[] }): Recalled[] {
  const wanted = [...new Set(terms(query))];
  const docs = older.flatMap((text, message) => pieces(text).map((piece) => ({ piece, message, words: terms(piece) })));
  const sim = options.similarity?.length === docs.length && docs.length >= MIN_FOR_MEANING ? options.similarity : undefined;
  if (docs.length === 0 || (wanted.length === 0 && !sim)) return [];
  const df = new Map<string, number>();
  for (const d of docs) for (const w of new Set(d.words)) df.set(w, (df.get(w) ?? 0) + 1);
  const mean = docs.reduce((n, d) => n + d.words.length, 0) / docs.length || 1;
  const rareAt = Math.max(1, Math.floor(docs.length * 0.2));
  const scored = docs
    .map((d, order) => {
      const counts = new Map<string, number>();
      for (const w of d.words) counts.set(w, (counts.get(w) ?? 0) + 1);
      let score = 0;
      let shared = 0;
      let rare = false;
      for (const w of wanted) {
        const tf = counts.get(w) ?? 0;
        if (tf === 0) continue;
        const n = df.get(w)!;
        shared++;
        if (n <= rareAt) rare = true;
        score += Math.log(1 + (docs.length - n + 0.5) / (n + 0.5)) * ((tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (d.words.length / mean))));
      }
      return { order, text: d.piece, score, ok: (shared >= 2 || (shared >= 1 && rare)) && score > 0, by: undefined as Recalled["by"] };
    })
    .filter((d) => sim || d.ok);
  if (sim) {
    const avg = sim.reduce((a, b) => a + b, 0) / sim.length;
    const sd = Math.sqrt(sim.reduce((a, b) => a + (b - avg) ** 2, 0) / sim.length) || 1;
    const best = Math.max(0, ...scored.filter((d) => d.ok).map((d) => d.score)) || 1;
    for (const d of scored) {
      const z = (sim[d.order]! - avg) / sd;
      d.by = d.ok ? (z >= 2 ? "both" : "words") : "meaning";
      d.score = z + (d.ok ? d.score / best : 0);
    }
  }
  scored.splice(0, scored.length, ...scored.filter((d) => !sim || d.score >= FLOOR).sort((a, b) => b.score - a.score));
  const chosen: typeof scored = [];
  let room = options.maxTokens;
  for (const d of scored) {
    if (chosen.length >= (options.max ?? 3)) break;
    const cost = estimateTokens(d.text) + 4;
    if (cost > room) continue;
    chosen.push(d);
    room -= cost;
  }
  return chosen.sort((a, b) => a.order - b.order).map(({ text, score, by }) => ({ text, score: Math.round(score * 100) / 100, ...(by ? { by } : {}) }));
}

/** Tokens a world spends on recalled passages at most: a small slice, since the record and the newest chat come first. */
export function recallBudget(contextLength: number): number {
  return Math.round(Math.min(350, Math.max(120, contextLength * 0.06)));
}
