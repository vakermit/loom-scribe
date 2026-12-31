import { fitSummary, summaryCap } from "./summary.ts";
import type { ContextSection, Entity, FieldDef, FieldValue, Template, TurnDebug, World } from "../shared/types.ts";
import { type EntityMap, displayValue, isEmpty } from "./events.ts";
import type { ChatMessage } from "./providers/types.ts";
import { estimateTokens, norm } from "./util.ts";

export interface Scene {
  player: Entity | undefined;
  location: Entity | undefined;
  present: Entity[];
  items: Entity[];
}

/** Who and what is in front of the player right now. */
export function sceneOf(world: World, template: Template, entities: EntityMap): Scene {
  const all = [...entities.values()];
  const characters = all.filter((e) => e.type === "character");
  const player = world.playerId ? entities.get(world.playerId) : undefined;
  let present: Entity[];
  let location: Entity | undefined;

  if (template.presence.mode === "flag") {
    const field = template.presence.field;
    present = characters.filter((c) => c.data[field] === true || c.id === player?.id);
  } else {
    const where = player?.data.location;
    location = typeof where === "string" ? entities.get(where) : undefined;
    present = location ? characters.filter((c) => c.data.location === location!.id) : characters;
  }
  if (player) present = [player, ...present.filter((c) => c.id !== player.id)];

  const presentIds = new Set(present.map((c) => c.id));
  const items = all.filter(
    (e) =>
      e.type === "item" &&
      ((typeof e.data.holder === "string" && presentIds.has(e.data.holder)) ||
        (location !== undefined && e.data.location === location.id)),
  );
  return { player, location, present, items };
}

/** Entities the text names, by full name, a character's first name, or a lore keyword. */
export function mentionedIn(text: string, entities: EntityMap, exclude: Set<string>): Entity[] {
  const hay = ` ${norm(text)} `;
  const has = (term: string) => {
    const t = norm(term);
    return t.length >= 3 && hay.includes(` ${t} `);
  };
  return [...entities.values()].filter((e) => {
    if (exclude.has(e.id)) return false;
    if (has(e.name)) return true;
    if (e.type === "character" && has(e.name.split(/\s+/)[0] ?? "")) return true;
    const keywords = e.data.keywords;
    return Array.isArray(keywords) && keywords.some(has);
  });
}

/** Example lines shown per character. More would crowd out the record without making the voice any clearer. */
export const MAX_VOICE_LINES = 5;

/** A field's value as the narrator and the reader are shown it: a list marked `less` goes without what the other list holds. */
function shown(e: Entity, field: FieldDef, key: string): FieldValue | undefined {
  const value = e.data[key];
  if (!field.less || !Array.isArray(value)) return value;
  const out = Array.isArray(e.data[field.less]) ? new Set(e.data[field.less] as string[]) : new Set<string>();
  return value.filter((v) => !out.has(v));
}

export function renderEntity(e: Entity, template: Template, entities: EntityMap, mode: "full" | "brief", forReader = false): string {
  const def = template.types[e.type];
  if (!def) return "";
  const names = mode === "brief" ? def.brief : Object.keys(def.fields);
  const parts = names
    .filter((f) => def.fields[f] && !def.fields[f]!.unseen && !isEmpty(shown(e, def.fields[f]!, f)) && !(forReader && def.fields[f]!.narratorOnly))
    .map((f) => {
      const field = def.fields[f]!;
      const text = forReader ? (field.readerNote ?? field.narratorNote) : field.narratorNote;
      const note = text ? ` (${text})` : "";
      const value = shown(e, field, f);
      if (field.lines && Array.isArray(value)) {
        const lines = value.filter((v) => v.trim()).slice(0, MAX_VOICE_LINES);
        return `${field.label.toLowerCase()}${note}:\n${lines.map((v) => `  "${v.trim().replace(/^["\u201c]+|["\u201d]+$/g, "")}"`).join("\n")}`;
      }
      return `${field.label.toLowerCase()}${note}: ${displayValue(field, value, entities)}`;
    });
  const head = `${e.name} (${def.label.toLowerCase()})`;
  return mode === "brief" ? `- ${head}: ${parts.join("; ")}` : `### ${head}\n${parts.join("\n")}`;
}

export interface AssembledContext {
  messages: ChatMessage[];
  /** The writing rules as the narrator was given them, so a reply that copies them out can be cleaned. */
  rules: string;
  debug: TurnDebug;
}

/** The tense a world's style asks for, when it names one. */
export function styleTense(style: string): "past" | "present" | undefined {
  return /past tense/i.test(style) ? "past" : /present tense/i.test(style) ? "present" : undefined;
}

/**
 * What the narrator is told when the player has asked three questions running. It is worded without present-tense
 * verbs, because a small model tends to narrate in the tense it is addressed in.
 */
export function nudgeText(style: string, player?: string, kind: "press" | "lead" = "press", give?: { name: string; secret: string }): string {
  const tense = /past tense/i.test(style) ? " Keep to the past tense." : "";
  // The player held back: someone else has to move the scene, or it stands still with them. Not by giving away what
  // they hide, though: asked only to "let something give", the sample world's keeper told all three of her secrets to a
  // player who did nothing but wait, in three sessions of eight (BENCH.md, "Pressed for the truth").
  if (kind === "lead")
    return `[${player || "The player"} held back and left the next move to the others. In this reply, have one of them take it: do or say something of their own accord, for what they wanted. What they were hiding stayed hidden for now. ${player || "The player"}'s own part stayed unwritten.${tense}]`;
  // Pressed on what someone hides, the next piece of it is named, and only that one. Asked only to let "something"
  // give, the keeper told all three of her secrets in one reply, or one and then nothing more for five turns.
  if (give)
    return `[Again ${player || "the player"} pressed for an answer. In this reply, make something give: ${give.name} let go of this one thing, said aloud in ${give.name}'s own words: "${give.secret}" Everything else ${give.name} was hiding stayed hidden.${tense}]`;
  return `[Three times in a row ${player || "the player"} pressed for an answer. In this reply, make something give: have a character let go of part of what they were hiding, say what they had held back, or act on what they wanted.${tense}]`;
}

/**
 * A small model now and then copies the writing rules into its reply: "[Tom is the player's character: never write…]".
 * A bracketed aside made of the rules' own words goes, and so does any sentence lifted from them whole.
 */
export function stripEcho(text: string, rules: string): string {
  const ruleWords = norm(rules).split(" ").filter(Boolean);
  if (ruleWords.length === 0) return text;
  const known = new Set(ruleWords);
  const ruleText = ` ${ruleWords.join(" ")} `;
  const wordsOf = (s: string) => norm(s).split(" ").filter(Boolean);
  const madeOfRules = (s: string) => {
    const w = wordsOf(s);
    return w.length >= 6 && w.filter((x) => known.has(x)).length / w.length >= 0.75;
  };
  const lifted = (s: string) => {
    const w = wordsOf(s);
    return w.length >= 5 && ruleText.includes(` ${w.join(" ")} `);
  };
  let changed = false;
  const drop = () => ((changed = true), "");
  const unbracketed = text.replace(/\[[^\[\]]{20,1200}\]/g, (block) => (madeOfRules(block) ? drop() : block));
  const lines = unbracketed.split("\n").map((line) => {
    const sentences = line.split(/(?<=[.!?])\s+/);
    const kept = sentences.filter((s) => !lifted(s));
    if (kept.length === sentences.length) return line;
    changed = true;
    return kept.join(" ");
  });
  if (!changed) return text;
  return lines
    .map((l) => l.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function assembleContext(input: {
  world: World;
  template: Template;
  entities: EntityMap;
  history: { role: "user" | "assistant"; content: string }[];
  corrections: string[];
  /** The session's running summary of messages that are no longer in `history`. */
  summary?: string;
  /** A one-turn request to move the story: "press" after three questions running, "lead" when the player held back. `true` means "press". */
  nudge?: boolean | "press" | "lead";
  /** With "press": the one secret to let go of this time, and whose it is. */
  give?: { name: string; secret: string };
  /** Passages from earlier in the session, already chosen, to show word for word. */
  recalled?: string[];
  /** The outcome of a die rolled for the player's move, already worded for the narrator. */
  ruling?: string;
  /** What the player asked of this one reply, from outside the story ("make her angrier"). Never kept. */
  direction?: string;
  /** The character the player wants to hear from in this one reply, and whether they are in the scene already. */
  speaker?: { name: string; here: boolean };
}): AssembledContext {
  const { world, template, entities, history, corrections } = input;
  const { settings } = world;
  const scene = sceneOf(world, template, entities);

  const header = [
    "You are the narrator of an ongoing interactive story.",
    scene.player ? `The player speaks and acts only as ${scene.player.name}.` : "",
    world.premise ? `# Premise\n${world.premise}` : "",
    // A summary written before the cap existed, or by hand, is cut to it here as well.
    input.summary ? `# The story so far\n${fitSummary(input.summary, summaryCap(settings.contextLength))}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  type Candidate = { title: string; full: string; brief?: string; required?: boolean };
  const candidates: Candidate[] = [];
  const used = new Set<string>();
  const addEntity = (title: string, e: Entity, briefOk = true) => {
    used.add(e.id);
    candidates.push({
      title,
      full: renderEntity(e, template, entities, "full"),
      brief: briefOk ? renderEntity(e, template, entities, "brief") : undefined,
    });
  };

  if (corrections.length > 0) {
    candidates.push({
      title: "Corrections",
      required: true,
      full: `## Corrections\nRecent narration drifted from the record. Quietly return to these facts without commenting on the slip:\n${corrections.map((c) => `- ${c}`).join("\n")}`,
    });
  }
  if (scene.location) addEntity(`Scene: ${scene.location.name}`, scene.location);
  for (const c of scene.present) addEntity(`Present: ${c.name}`, c);
  if (scene.items.length > 0) {
    for (const i of scene.items) used.add(i.id);
    candidates.push({
      title: "Items in scene",
      full: `### Items here\n${scene.items.map((i) => renderEntity(i, template, entities, "brief")).join("\n")}`,
    });
  }
  // What the player pinned comes straight after the scene itself: they asked for it to be in view whatever else is.
  for (const id of settings.pinned ?? []) {
    const e = entities.get(id);
    if (e && !used.has(e.id)) addEntity(`Pinned: ${e.name}`, e);
  }
  const threads = [...entities.values()].filter((e) => e.type === "plot_thread");
  for (const t of threads.filter((t) => t.data.status === "active" || t.data.status === undefined)) {
    addEntity(`Thread: ${t.name}`, t);
  }
  const foreshadowed = threads.filter((t) => t.data.status === "foreshadowed");
  if (foreshadowed.length > 0) {
    for (const t of foreshadowed) used.add(t.id);
    candidates.push({
      title: "Foreshadowing",
      full: `### Foreshadow these: a sign or a hint in passing, not yet the whole of it\n${foreshadowed.map((t) => renderEntity(t, template, entities, "brief")).join("\n")}`,
    });
  }
  for (const t of threads) used.add(t.id);
  // Types the world's owner marked as always in view: a faction, a house rule, the state of a ship.
  for (const e of entities.values()) {
    const def = template.types[e.type];
    if (def?.always && !used.has(e.id)) addEntity(`${def.label}: ${e.name}`, e);
  }
  // Lore its owner marked as always in view: the rules of the world, as a lorebook's always-on entries are.
  for (const e of entities.values()) if (e.type === "lore" && e.data.always === true && !used.has(e.id)) addEntity(`Lore: ${e.name}`, e);
  const recent = history
    .slice(-4)
    .map((m) => m.content)
    .join("\n");
  for (const e of mentionedIn(recent, entities, used)) addEntity(`Mentioned: ${e.name}`, e);

  const intro =
    "# World state\nThis is the authoritative record of the story world. Every fact below is true. Never contradict it, and do not recite it back.";
  const headerTokens = estimateTokens(header) + estimateTokens(intro);
  let budget = Math.max(0, Math.min(settings.injectBudget, settings.contextLength - settings.replyReserve - headerTokens - 400));

  // Breadth before depth: every section gets its short form first, so one long character sheet cannot push out
  // who holds what. What is left of the budget then buys the full forms, in order.
  const sections: ContextSection[] = candidates.map((c) => {
    const fullTokens = estimateTokens(c.full);
    if (c.required) return { title: c.title, tokens: fullTokens, included: "full", text: c.full };
    const tokens = c.brief ? estimateTokens(c.brief) : fullTokens;
    // What was left out is kept by name and size only. Its text was not sent, and in a world of thousands of entries
    // keeping it with every turn made each stored turn hundreds of kilobytes.
    if (tokens > budget) return { title: c.title, tokens: fullTokens, included: "dropped", text: "" };
    budget -= tokens;
    return { title: c.title, tokens, included: c.brief ? "brief" : "full", text: c.brief ?? c.full };
  });
  candidates.forEach((c, i) => {
    const s = sections[i]!;
    const fullTokens = estimateTokens(c.full);
    if (s.included !== "brief" || fullTokens - s.tokens > budget) return;
    budget -= fullTokens - s.tokens;
    sections[i] = { title: c.title, tokens: fullTokens, included: "full", text: c.full };
  });

  const body = sections.filter((s) => s.included !== "dropped").map((s) => s.text);
  // The style rules go last: small models follow what they read most recently.
  const who = scene.player?.name;
  // Unless the world asks for second person, "you" is the commonest way a small model drifts into speaking for the player.
  const byName = who && !/second person/i.test(world.style) ? ` Call ${who} by name, never "you".` : "";
  const rules = [
    world.style,
    who
      ? // Said as what to do before what not to do: told only to leave the player's part alone, a small model writes the others talking among
        // themselves and now and then takes the player's line for one of theirs.
        `${who} is the player's character, and each message from the player is what ${who} says and does. Write what happens next in answer to it: the other characters hear it, answer ${who} directly and act on what they themselves want, each in their own voice. Never write what ${who} says, thinks, decides or does next.${byName} Stop as soon as it is ${who}'s turn to speak or act. Do not ask what ${who} does and do not offer choices.`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  // Recalled passages go last before the rules, worded as settled fact. Measured against a heading that only said
  // they were from earlier, and against putting them beside the newest message: this kept the most detail (BENCH.md).
  const told = input.recalled?.length
    ? `# Already told\nThe narrator wrote the following earlier in this story. It is settled: every name, number and event in it stands exactly as written, and the newest message may be asking about it.\n\n${input.recalled.join("\n\n---\n\n")}`
    : "";
  const system = [header, body.length > 0 ? `${intro}\n\n${body.join("\n\n")}` : "", told, rules ? `# How to write\n${rules}` : ""].filter(Boolean).join("\n\n");
  const systemTokens = estimateTokens(system);

  // The same rules ride along with the newest message as well: a small model weighs what it read last far above the system prompt.
  const kind = input.nudge === true ? "press" : input.nudge || undefined;
  const push = kind ? nudgeText(world.style, who, kind, kind === "press" ? input.give : undefined) : "";
  // A reply is cleaned of sentences lifted from its instructions. The secret named in the request is left out of those,
  // or the confession it asked for would be cleaned out of the reply.
  const pushRules = kind ? nudgeText(world.style, who, kind) : "";
  // The player usually writes "I sit down…": first person, present tense. About one first reply in five followed that
  // into the present tense (16 of 80), whatever the style line at the head of the note said. Naming the tense again as
  // the very last words did nothing on its own; naming it with a verb in each form brought it down to 2 of 40.
  const asked = styleTense(world.style);
  const tenseLast =
    asked === "past"
      ? "Past tense throughout (she said, she looked), never the present (she says, she looks)."
      : asked === "present"
        ? "Present tense throughout (she says, she looks), never the past (she said, she looked)."
        : "";
  const noted = [rules.replace(/\n/g, " "), tenseLast].filter(Boolean).join(" ");
  // A direction is the player speaking to the narrator, not their character acting. It is the last thing read:
  // measured on a 12B model, 16 of 18 were followed there against 12 of 18 ahead of the rules, and in neither place
  // did an order given in the present tense pull the narration into it (0 of 36).
  // Who answers is asked for the same way. Three wordings were measured on a 12B model, nine replies each. A
  // past-tense note of its own ("Ilse was the one who answered") named the chosen character first in 4 of 9 with her
  // in the room and brought her in 2 of 9 times from elsewhere. "Ilse is the one who answers. Begin the reply with
  // what Ilse says or does." did 8 of 9 and 9 of 9, but its present-tense verbs had six of nine replies written twice
  // for the tense. For a character in the scene the wording without a finite verb did 9 of 9 with no rewrites; for
  // one who has to arrive it did 4 of 9, so that case keeps the plain order (one rewrite in nine).
  const answers = input.speaker
    ? input.speaker.here
      ? `${input.speaker.name} to answer, with the reply opening on ${input.speaker.name}'s own words or action.`
      : `${input.speaker.name} arrives and is the one who answers. Begin the reply with ${input.speaker.name} coming in.`
    : "";
  const requests = [answers, input.direction ?? ""].filter(Boolean).join(" ");
  const directed = requests ? `[A request for this one reply, from outside the story: ${requests}]` : "";
  // A ruling goes last of all: it is the one thing in the note the narrator is not free to weigh.
  const note = [noted ? `[${noted}]` : "", push, directed, input.ruling ?? ""].filter(Boolean).join("\n\n");
  const noteTokens = note ? estimateTokens(note) + 2 : 0;
  let room = settings.contextLength - settings.replyReserve - systemTokens - noteTokens;
  const kept: ChatMessage[] = [];
  let historyTokens = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i]!;
    // A reply saved before the rules were cleaned out of it is not shown to the narrator as an example to follow.
    const content = m.role === "assistant" ? stripEcho(m.content, rules) || m.content : m.content;
    const tokens = estimateTokens(content) + 4;
    if (tokens > room && kept.length > 0) break;
    kept.unshift({ role: m.role, content });
    room -= tokens;
    historyTokens += tokens;
  }
  // Several chat templates refuse a conversation that opens with the model's own turn. An opening passage (a card's
  // greeting, the sample world's first scene) gets a stand-in player turn before it; a reply orphaned by trimming is dropped.
  let opened = 0;
  if (kept[0]?.role === "assistant") {
    if (kept.length === history.length) opened = kept.unshift({ role: "user", content: "(The story begins.)" }) && 1;
    else if (kept.length > 1) historyTokens -= estimateTokens(kept.shift()!.content) + 4;
  }

  const last = kept.at(-1);
  if (note && last?.role === "user") {
    kept[kept.length - 1] = { role: "user", content: `${last.content}\n\n${note}` };
    historyTokens += noteTokens;
  }

  return {
    messages: [{ role: "system", content: system }, ...kept],
    rules: [rules, tenseLast, pushRules].filter(Boolean).join(" "),
    debug: {
      system,
      sections,
      systemTokens,
      historyTokens,
      historySent: kept.length - opened,
      historyDropped: history.length - (kept.length - opened),
    },
  };
}
