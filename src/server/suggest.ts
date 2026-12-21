/**
 * Ideas for the player's next move, for when they are stuck.
 *
 * The model is shown only what the player has already read: the latest part of the story, who is in the scene, and the
 * player's own character. It is not shown the record. The record holds what the other characters hide, and a
 * suggestion to "ask Mara about her brother's boat" would give the story away.
 */
import type { TurnDeps } from "./chat.ts";
import { sceneOf } from "./context.ts";
import { loadEntities } from "./events.ts";
import { getSession, getWorld, listMessages } from "./store.ts";
import { templateOf } from "./templates.ts";
import { HttpError } from "./util.ts";

const COMMON = new Set("i i'd i'll i'm i've mr mrs miss ms dr sir madam monday tuesday wednesday thursday friday saturday sunday god".split(" "));

/**
 * A name the story has not shown: a capitalised word, not at the start of a sentence, that appears nowhere in what the
 * player has read. Asked for a third idea, a small model likes to bring in "your assistant, Aiden".
 */
export function inventsName(suggestion: string, story: string): boolean {
  const known = new Set(story.toLowerCase().match(/[\p{L}']+/gu) ?? []);
  const words = suggestion.match(/[\p{L}'\u2019]+|[.!?"\u201c\u201d]/gu) ?? [];
  let opens = true;
  for (const w of words) {
    if (/^[.!?"\u201c\u201d]$/.test(w)) {
      opens = true;
      continue;
    }
    const plain = w.replace(/\u2019/g, "'").toLowerCase();
    if (!opens && /^\p{Lu}/u.test(w) && !COMMON.has(plain) && !known.has(plain) && !known.has(plain.replace(/'s$/, ""))) return true;
    opens = false;
  }
  return false;
}

/** Something the player could send as it stands: it begins with I, or with a spoken line. An instruction ("Ask her about…") is not. */
export const sendable = (s: string) => /^(I\b|["\u201c])/.test(s);

/**
 * A small model wraps a suggestion in quotation marks of its own, around the ones the spoken line already has:
 * `""Where were you?" I ask."`. The extra pair goes, and a spoken line keeps its own.
 */
export function tidyQuotes(raw: string): string {
  let t = raw.replace(/[\u201c\u201d]/g, '"').trim();
  t = t.replace(/^""+/, '"').replace(/""+$/, '"');
  // Narration in quotes ("I lean forward.") is the model quoting its own idea. A spoken line is followed by who says it.
  const m = t.match(/^"(I\b[^"]*)"(.*)$/s);
  if (m && !/^\s*I (say|ask|tell|add|reply|call|whisper|murmur|answer|mutter|begin|go on)\b/.test(m[2]!)) {
    let rest = m[2]!.trim();
    if (rest.endsWith('"') && (rest.match(/"/g) ?? []).length % 2 === 1) rest = `"${rest}`;
    t = [m[1]!.trim(), rest].filter(Boolean).join(" ");
  }
  const count = () => (t.match(/"/g) ?? []).length;
  if (count() % 2 === 1 && t.endsWith('"')) t = t.slice(0, -1);
  if (count() % 2 === 1 && t.startsWith('"')) t = t.slice(1);
  return t.replace(/([.!?,])"(?=[A-Z])/g, '$1 "').trim();
}

/** Numbered or bulleted lines, cleaned of their numbers, labels and wrapping quotes: each a line the player could send. */
export function parseSuggestions(raw: string, most = 3): string[] {
  const out: string[] = [];
  for (const line of raw.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").split("\n")) {
    const m = line.match(/^\s*(?:\d+\s*[.):-]|[-*\u2022])\s*(.+)$/);
    if (!m) continue;
    let text = m[1]!
      .replace(/\*\*/g, "")
      // "Presses: I ask her again" keeps the move and drops the label.
      .replace(/^(?:presses?|press on|another way(?: round)?|unexpected|surprise|option \d)\s*[:\u2014-]\s*/i, "")
      .trim();
    text = tidyQuotes(text);
    if (text.length < 4) continue;
    if (text.length > 240) text = `${text.slice(0, 240).replace(/\s+\S*$/, "")}…`;
    if (!out.some((o) => o.toLowerCase() === text.toLowerCase())) out.push(text);
    if (out.length === most) break;
  }
  return out;
}

export async function suggestMoves(deps: TurnDeps, sessionId: string, signal?: AbortSignal): Promise<string[]> {
  const { db, provider, config } = deps;
  if (!config.chatModel) throw new HttpError(400, "Choose a chat model in Settings first");
  const session = getSession(db, sessionId);
  const world = getWorld(db, session.worldId);
  const messages = listMessages(db, sessionId);
  if (messages.length === 0) throw new HttpError(400, "The story has not started yet");
  if (messages.at(-1)!.role === "user") throw new HttpError(400, "Your last message is still waiting for its reply");
  const entities = loadEntities(db, world.id);
  const scene = sceneOf(world, templateOf(world), entities);
  const player = scene.player?.name ?? "the player's character";
  const own = typeof scene.player?.data.description === "string" && scene.player.data.description ? ` ${scene.player.data.description}` : "";
  const others = scene.present.filter((c) => c.id !== scene.player?.id).map((c) => c.name);
  const where = [scene.location ? `Where: ${scene.location.name}.` : "", others.length > 0 ? `With: ${others.join(", ")}.` : ""].filter(Boolean).join(" ");
  // The last few messages, newest last, within about 1,200 words.
  const tail: string[] = [];
  let words = 0;
  for (const m of messages.slice(-8).reverse()) {
    words += m.content.split(/\s+/).length;
    if (tail.length > 0 && words > 1200) break;
    tail.unshift(`${m.role === "user" ? player : "Narrator"}: ${m.content}`);
  }
  // No worked example is given: one was ("I pick up the lantern and go down the steps") and it came back as the first
  // idea in four asks out of ten, in a kitchen with no lantern.
  // Five are asked for and the first three that can be sent as they stand are kept: on a 12B model about half of what
  // came back was an instruction ("Ask about her assistant") or named somebody the story had never shown.
  const ask = [
    `${player} is the player's character.${own}`,
    where,
    `THE STORY, LATEST PART\n${tail.join("\n\n")}`,
    `Write five different things ${player} could do or say next, exactly as the player would type them. Every one begins with the word I, or with a line ${player} says aloud in quotation marks followed by I say or I ask. No more than twenty-five words each.\nThe first two press on what is in front of ${player}. The next two try another way round, with a person, place or thing the story has already shown. The last is something nobody in the scene expects.\nBring in nobody and nothing the story has not shown. A numbered list, 1 to 5, and nothing else.`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const raw = await provider.chat(
    {
      model: config.chatModel,
      temperature: Math.max(0.7, world.settings.temperature),
      max_tokens: 380 + (provider.reasoningAllowance?.(config.chatModel) ?? 0),
      messages: [
        { role: "system", content: "You help the player of a roleplay story think of a next move. You do not write the story, and you do not speak for any other character." },
        { role: "user", content: ask },
      ],
    },
    signal,
  );
  const read = messages.map((m) => m.content).join("\n") + `\n${player}\n${others.join(" ")}\n${scene.location?.name ?? ""}`;
  const found = parseSuggestions(raw, 8).filter((s) => sendable(s) && !inventsName(s, read)).slice(0, 3);
  if (found.length === 0) throw new HttpError(502, "The model gave nothing usable. Try again.");
  return found;
}
