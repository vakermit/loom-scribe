import type { TurnDebug } from "./types.ts";

/**
 * How the model's context was filled on one turn, for the meter under the message box.
 *
 * Every figure is an estimate: tokens are counted by rule of thumb, not by the model's own tokenizer. The meter is for
 * seeing the shape of things (the record is crowding the story; the oldest messages have left), not for arithmetic.
 */
export interface ContextUse {
  /** Tokens the model can hold, as the world's settings say. */
  length: number;
  /** The record, the rules and whatever else is told before the story. */
  record: number;
  /** The messages of the story that were sent. */
  story: number;
  /** Kept free for the reply. */
  reply: number;
  /** What was left over. */
  free: number;
  /** Share of the context taken, reply room included, 0 to 100. */
  percent: number;
  /** Messages that were not sent in full this turn. */
  leftOut: number;
  /** "ok", "tight" from 85%, "full" when nothing was left over or messages were left out with no summary to stand for them. */
  state: "ok" | "tight" | "full";
}

export function contextUse(debug: Pick<TurnDebug, "systemTokens" | "historyTokens" | "historyDropped">, settings: { contextLength: number; replyReserve: number }, summarised: boolean): ContextUse {
  const length = Math.max(1, settings.contextLength);
  const record = Math.max(0, debug.systemTokens);
  const story = Math.max(0, debug.historyTokens);
  const reply = Math.max(0, Math.min(settings.replyReserve, length));
  const used = record + story + reply;
  const free = Math.max(0, length - used);
  const percent = Math.min(100, Math.round((used / length) * 100));
  const leftOut = Math.max(0, debug.historyDropped);
  const state = free === 0 || (leftOut > 0 && !summarised) ? "full" : percent >= 85 ? "tight" : "ok";
  return { length, record, story, reply, free, percent, leftOut, state };
}

/** One line a player can read without knowing what a token is. */
export function describeUse(use: ContextUse, summarised: boolean): string {
  const share = (n: number) => `${Math.round((n / use.length) * 100)}%`;
  const parts = [`The model's memory is about ${use.percent}% full: ${share(use.record)} the record and rules, ${share(use.story)} the story so far, ${share(use.reply)} kept free for the reply.`];
  if (use.leftOut > 0)
    parts.push(
      summarised
        ? `The oldest ${use.leftOut} message${use.leftOut === 1 ? " is" : "s are"} no longer sent word for word; the summary stands in for ${use.leftOut === 1 ? "it" : "them"}.`
        : `The oldest ${use.leftOut} message${use.leftOut === 1 ? " was" : "s were"} left out to make room, with no summary to stand in.`,
    );
  else parts.push("Every message of this session is still sent word for word.");
  return parts.join(" ");
}
