/**
 * An opening passage in the wrong voice.
 *
 * Greetings on character cards are mostly written to the reader: "You step into the tavern. She looks up at you."
 * A small model takes its voice from the story so far, and at the first turn the opening is all the story there is.
 * Measured on a 12B model in a world that asked for third person, past tense: from an opening in the second person
 * and the present tense, 24 of 24 replies addressed the player as "you". Rewriting each reply caught most; putting
 * the opening itself into the world's voice, once, removes the cause.
 */
import { narratedTense, narratesAsYou } from "./chat.ts";
import { styleTense } from "./context.ts";
import type { Provider } from "./providers/types.ts";

export interface OpeningFaults {
  /** The opening speaks of the player as "you" and the style asks for the third person. */
  you: boolean;
  /** The tense the opening is in, when the style asks for the other. */
  tense?: "past" | "present";
}

export function openingFaults(style: string, text: string, player?: string): OpeningFaults | undefined {
  const asked = styleTense(style);
  const got = narratedTense(text);
  const you = !!player && /third person/i.test(style) && !/second person/i.test(style) && narratesAsYou(text);
  const tense = asked && got && got !== asked ? got : undefined;
  return you || tense ? { you, ...(tense ? { tense } : {}) } : undefined;
}

const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
/** What is said aloud, each line down to its letters and digits, so a comma that became a full stop is no difference. */
const spoken = (t: string) => (t.match(/"[^"\n]*"|\u201c[^\u201d\n]*\u201d/g) ?? []).map((q) => q.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim());

/**
 * The opening in the world's voice, or undefined when the model's attempt cannot be trusted: still in the wrong
 * voice, a different length, or with a spoken line changed or dropped. An opening is the author's text; a rewrite
 * that loses any of it is worse than a narrator who has to be corrected.
 */
export async function restyleOpening(input: { provider: Provider; model: string; style: string; player: string; text: string; signal?: AbortSignal }): Promise<string | undefined> {
  const faults = openingFaults(input.style, input.text, input.player);
  if (!faults) return undefined;
  // The tense is named whenever the style names one: a passage too short to judge is still better put right.
  const asked = styleTense(input.style);
  const how = [faults.you ? `in the third person: the "you" of the passage is ${input.player}, written by name or as he, she or they to suit` : "", asked ? `in the ${asked} tense` : ""].filter(Boolean).join(", and ");
  const system =
    "You put a passage of a story into a different grammatical voice. Change only what the voice requires. Every event and every detail stays, in the same order and the same paragraphs. Whatever is said aloud, inside quotation marks, stays word for word. Add nothing. Answer with the passage alone.";
  const raw = await input.provider.chat(
    { model: input.model, temperature: 0.2, max_tokens: Math.round(words(input.text) * 2.2) + 150, messages: [{ role: "system", content: system }, { role: "user", content: `Put this passage ${how}.\n\n${input.text}` }] },
    input.signal,
  );
  const out = raw
    .replace(/<think>[\s\S]*?(<\/think>|$)/g, "")
    .trim()
    .replace(/^(here is|here's)[^\n]*:\s*\n+/i, "")
    .trim();
  if (!out || openingFaults(input.style, out, input.player)) return undefined;
  const ratio = words(out) / Math.max(1, words(input.text));
  if (ratio < 0.7 || ratio > 1.4) return undefined;
  const kept = new Set(spoken(out));
  if (!spoken(input.text).every((line) => kept.has(line))) return undefined;
  return out;
}
