import type { Message, Session, TurnDebug, World } from "../shared/types.ts";
import type { DB } from "./db.ts";
import type { Provider } from "./providers/types.ts";
import { listMessages, setSummary } from "./store.ts";
import { estimateTokens } from "./util.ts";

const instructions = (words: number) => `You keep the running summary of an interactive story so its narrator can continue later without the full text.
Merge the new passage into the summary so far and write the result as one updated summary.

Keep: what happened and in what order, what was said that matters, promises, discoveries, injuries, how characters now stand with each other, and questions still open.
Drop: scenery, repeated beats and exact wording. Shorten the older part of the summary to make room for the new.
State events only: no remarks on mood, tension or mystery, and nothing about what may happen next.
Write plain prose in the past tense and third person, at most ${words} words. Reply with the summary only.`;

const shorten = (words: number) => `You keep the running summary of an interactive story. The summary below has grown too long.
Rewrite it in at most ${words} words. Keep what happened and in what order, and what is still unresolved. Drop scenery, repeated beats and exact wording.
Write plain prose in the past tense and third person. Reply with the summary only.`;

/**
 * Most tokens of running summary a world sends. Enough to carry the thread of the story, never so much that it
 * crowds the record out of a small context: the record is what the narrator must not contradict.
 */
export function summaryCap(contextLength: number): number {
  return Math.round(Math.min(500, Math.max(150, contextLength * 0.15)));
}

const SENTENCE = /[^.!?\u2026]+[.!?\u2026]+["'\u201d\u2019)]*\s*/g;

/** The last whole sentences of a summary that fit the cap. The oldest go first: the premise still says how the story began. */
export function fitSummary(summary: string, cap: number): string {
  if (estimateTokens(summary) <= cap) return summary;
  const sentences = summary.match(SENTENCE) ?? [summary];
  let from = sentences.length;
  let size = 0;
  while (from > 0) {
    const next = estimateTokens(sentences[from - 1]!);
    if (size + next > cap && from < sentences.length) break;
    size += next;
    from--;
  }
  return sentences.slice(from).join("").trim();
}

/** What a model wraps around a summary: its thinking, a heading, a copy of the passage, a last sentence cut off by the length limit. */
export function tidySummary(raw: string, speakers: string[]): string {
  let s = raw.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim();
  s = s.replace(/^\W*(updated\s+)?summary(\s+so\s+far)?\W*\n+/i, "");
  const names = [...speakers, "NEW PASSAGE", "SUMMARY SO FAR"].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  // A model that runs on starts copying the passage back; the copy begins at the first "Speaker:" line.
  const echo = s.search(new RegExp(`^(?:(?:${names}):|NEW PASSAGE|SUMMARY SO FAR)`, "m"));
  if (echo > 0) s = s.slice(0, echo).trim();
  if (/[\p{L}\p{N},]$/u.test(s)) s = (s.match(SENTENCE) ?? [s]).join("").trim() || s;
  return s;
}

/** Messages kept out of the fold however tight the context is, so the model always sees the latest exchange in full. */
const ALWAYS_KEPT = 4;

/** The messages a session still sends in full: everything after the point its summary covers. */
export function unsummarized(session: Session, messages: Message[]): Message[] {
  const at = session.summaryThrough ? messages.findIndex((m) => m.id === session.summaryThrough) : -1;
  return messages.slice(at + 1);
}

/**
 * Called when the last turn could not fit all of its history. Folds the oldest messages into the summary until
 * the rest takes about half the room, so the next fold is many turns away instead of every turn.
 */
export async function foldHistory(input: {
  db: DB;
  provider: Provider;
  model: string;
  world: World;
  session: Session;
  playerName?: string;
  /** Tokens available to history in the turn just finished. */
  room: number;
  signal?: AbortSignal;
}): Promise<NonNullable<TurnDebug["summarized"]>> {
  const started = performance.now();
  const { db, world, session } = input;
  const pending = unsummarized(session, listMessages(db, session.id));
  const cost = (m: Message) => estimateTokens(m.content) + 4;

  let kept = 0;
  let keptTokens = 0;
  while (kept < pending.length) {
    const next = cost(pending[pending.length - 1 - kept]!);
    if (kept >= ALWAYS_KEPT && keptTokens + next > input.room / 2) break;
    keptTokens += next;
    kept++;
  }
  let fold = pending.slice(0, pending.length - kept);
  // One call has to fit the summary so far, the passage and the answer.
  const limit = world.settings.contextLength - 900 - estimateTokens(session.summary);
  let size = 0;
  fold = fold.filter((m) => (size += cost(m)) <= limit);
  // What stays must open with the player's turn.
  while (fold.length > 0 && fold.at(-1)!.role === "user") fold.pop();
  if (fold.length === 0) return { messages: 0, ms: 0 };

  const player = input.playerName ?? "Player";
  const speaker = (m: Message) => (m.role === "user" ? player : "Narrator");
  const passage = fold.map((m) => `${speaker(m)}: ${m.content}`).join("\n\n");
  const cap = summaryCap(world.settings.contextLength);
  const words = Math.round((cap * 0.7) / 10) * 10;
  const ask = (system: string, user: string) =>
    input.provider.chat(
      { model: input.model, temperature: 0.3, max_tokens: cap + 150, messages: [{ role: "system", content: system }, { role: "user", content: user }] },
      input.signal,
    );
  try {
    let summary = tidySummary(
      await ask(instructions(words), `SUMMARY SO FAR\n${session.summary || "(nothing yet)"}\n\nNEW PASSAGE\n${passage}`),
      [player, "Narrator"],
    );
    if (!summary) throw new Error("The model returned an empty summary");
    if (estimateTokens(summary) > cap) {
      // Small models overrun a word limit. One request to shorten it; whatever is still over loses its oldest sentences.
      const shorter = await ask(shorten(words), summary).then((raw) => tidySummary(raw, [player, "Narrator"]), () => "");
      if (shorter && shorter.length < summary.length) summary = shorter;
    }
    summary = fitSummary(summary, cap);
    setSummary(db, session.id, summary, fold.at(-1)!.id);
    return { messages: fold.length, ms: Math.round(performance.now() - started) };
  } catch (err) {
    // A failed summary costs nothing: the messages stay unsummarized and the next turn tries again.
    if (input.signal?.aborted) return { messages: 0, ms: 0 };
    return { messages: 0, ms: Math.round(performance.now() - started), error: err instanceof Error ? err.message : String(err) };
  }
}
