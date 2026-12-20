import type { Message, Session, TurnDebug, World } from "../shared/types.ts";
import type { DB } from "./db.ts";
import type { Provider } from "./providers/types.ts";
import { listMessages, setSummary } from "./store.ts";
import { estimateTokens } from "./util.ts";

const INSTRUCTIONS = `You keep the running summary of an interactive story so its narrator can continue later without the full text.
Merge the new passage into the summary so far and write the result as one updated summary.

Keep: what happened and in what order, what was said that matters, promises, discoveries, injuries, how characters now stand with each other, and questions still open.
Drop: scenery, repeated beats and exact wording.
Write plain prose in the past tense and third person, at most 300 words. Reply with the summary only.`;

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

  const speaker = (m: Message) => (m.role === "user" ? (input.playerName ?? "Player") : "Narrator");
  const passage = fold.map((m) => `${speaker(m)}: ${m.content}`).join("\n\n");
  try {
    const raw = await input.provider.chat(
      {
        model: input.model,
        temperature: 0.3,
        max_tokens: 600,
        messages: [
          { role: "system", content: INSTRUCTIONS },
          { role: "user", content: `SUMMARY SO FAR\n${session.summary || "(nothing yet)"}\n\nNEW PASSAGE\n${passage}` },
        ],
      },
      input.signal,
    );
    const summary = raw.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim();
    if (!summary) throw new Error("The model returned an empty summary");
    setSummary(db, session.id, summary, fold.at(-1)!.id);
    return { messages: fold.length, ms: Math.round(performance.now() - started) };
  } catch (err) {
    // A failed summary costs nothing: the messages stay unsummarized and the next turn tries again.
    if (input.signal?.aborted) return { messages: 0, ms: 0 };
    return { messages: 0, ms: Math.round(performance.now() - started), error: err instanceof Error ? err.message : String(err) };
  }
}
