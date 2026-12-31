/**
 * Keeping track of what a character has owned up to.
 *
 * A character's secrets are listed for the narrator as hidden, to be given up a piece at a time under pressure. That
 * much a 12B model does. What it does not do is remember the giving up: pressed for eight turns in a row, the keeper
 * of the sample world told why she had put the lamp out on the sixth, and on the eighth said "I told you, the lamp
 * failed on its own." The record still called the secret hidden, so the narrator hid it again. This is the story
 * going in circles, as the player meets it.
 *
 * So the reader asks one more small question, on a reply where a character with something still hidden says words
 * that secret is made of: for each hidden thing, did they just say it aloud? What they reveal moves, in the record,
 * from hidden to admitted, and the narrator is told it is no longer denied. The same question is asked of what they
 * have already admitted, and a denial of that is treated as a contradiction: the reply is written once more.
 *
 * A wrong "yes" costs more than a wrong "no". A missed admission stays hidden one turn longer; a false one tells the
 * narrator that a secret is out when nobody has heard it. So the answer is checked three ways before it is believed,
 * and the wording of the question was chosen on 47 replies marked by hand (BENCH.md, "What a character has admitted").
 */
import type { Clash, Entity, Template, World } from "../shared/types.ts";
import type { EntityMap, NewEvent } from "./events.ts";
import type { ChatRequest } from "./providers/types.ts";
import { terms } from "./recall.ts";
import { norm } from "./util.ts";

export const ADMIT_LOOK = "You check what a character in a story has said aloud. Answer from the passage and nothing else.";

/** More than this many hidden things at once and the question stops being a small one. The first ones are asked about: secrets are written least damaging first. */
const MOST = 6;

const SPEECH = /"[^"\n]*"|\u201c[^\u201d\n]*\u201d/g;
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);

/** What a character still hides: their secrets, less what they have admitted. */
export function hiddenOf(e: Entity): string[] {
  const told = new Set(list(e.data.admitted));
  return list(e.data.secrets).filter((s) => !told.has(s));
}

/** What a character has said aloud of their secrets. */
export function toldOf(e: Entity): string[] {
  return list(e.data.admitted);
}

/** "I did it myself" and "she did it herself" say the same thing of the same person. */
const plain = (text: string) => terms(text.replace(/\b(my|her|him|your|our|it)self\b|\b(them|our)selves\b/gi, "oneself"));

/**
 * Whether the speaker says of themselves that they did what the secret says was done: a word of the secret comes
 * straight after "I" or "we", or one word on ("I put out the light", "I never tore it" is caught by the stance).
 * That is the deed. A word of the secret further along is only its subject: "I keep my log private".
 */
function ownsDeed(quote: string, secret: string, names: Set<string>): boolean {
  const deed = new Set(plain(secret).filter((t) => !names.has(t)));
  const words = quote.toLowerCase().replace(/[\u2018\u2019]/g, "'").match(/[\p{L}\p{N}']+/gu) ?? [];
  return words.some((w, i) => /^(i|we)('d|'ve)?$/.test(w) && words.slice(i + 1, i + 3).some((next) => plain(next).some((t) => deed.has(t))));
}

/** How many words of substance a piece of speech shares with a secret. The names of the two people talking do not count: they are in every line. */
function touches(speech: string, secret: string, names: Set<string>): number {
  const said = new Set(plain(speech));
  return new Set(plain(secret).filter((t) => !names.has(t) && said.has(t))).size;
}

/**
 * The passage without the paragraphs that belong to somebody else: those whose narration names another of the people
 * talking and not this character. A narrator sometimes writes the player's line too ("Tom cleared his throat. 'I have
 * it that the light was out all night'"), and what the player says about the secret is not the character owning up.
 * A paragraph that names nobody ("she said") stays.
 */
export function ownWords(replyText: string, who: string, others: string[], pronouns = ""): string {
  const named = (text: string, name: string) => {
    const hay = ` ${bare(text)} `;
    return [name, name.split(/\s+/)[0] ?? ""].some((n) => bare(n).length >= 3 && hay.includes(` ${bare(n)} `));
  };
  // "She looked up at Tom" is hers though it names only him. Her pronoun in the narration keeps the paragraph.
  const theirs = PRONOUNS[pronouns.trim().toLowerCase().split(/[\s/,]+/)[0] ?? ""];
  return replyText
    .split(/\n{2,}/)
    .filter((para) => {
      const narration = para.replace(SPEECH, " ");
      return named(narration, who) || (theirs !== undefined && theirs.test(narration)) || !others.some((o) => o && o !== who && named(narration, o));
    })
    .join("\n\n");
}

const PRONOUNS: Record<string, RegExp> = {
  she: /\b(she|her|hers|herself)\b/i,
  he: /\b(he|him|his|himself)\b/i,
  they: /\b(they|them|their|theirs|themselves|themself)\b/i,
};

/** Lower case, plain spaces, and "Mara's" read as "Mara": a passage may name someone only that way. */
const bare = (text: string) => norm(text.replace(/['\u2019]s\b/g, ""));

/** What the question was about, kept so the answer can be read: the hidden things come first, then those already told. */
export interface AdmitLook {
  request: ChatRequest;
  who: Entity;
  /** Still hidden, in the order asked about. */
  hidden: string[];
  /** Already admitted, asked about after the hidden ones. */
  told: string[];
  /** The names of the two people talking, whose words do not count as touching a secret. */
  names: string[];
}

/**
 * The question, or nothing when no character with a secret, kept or told, said a word that touches it.
 */
export function buildAdmitLook(input: { model: string; world: World; template: Template; entities: EntityMap; replyText: string }): AdmitLook | undefined {
  const { world, template, entities, replyText } = input;
  if (!template.types.character?.fields.admitted) return undefined;
  const speech = (replyText.match(SPEECH) ?? []).join(" ");
  if (!speech) return undefined;
  const mentioned = ` ${bare(replyText)} `;
  const player = world.playerId ? entities.get(world.playerId) : undefined;
  let best: { who: Entity; hidden: string[]; told: string[]; names: string[]; score: number } | undefined;
  for (const e of entities.values()) {
    if (e.type !== "character" || e.id === world.playerId) continue;
    const hidden = hiddenOf(e).slice(0, MOST);
    const told = list(e.data.admitted).filter((s) => list(e.data.secrets).includes(s)).slice(0, MOST - hidden.length);
    if (hidden.length + told.length === 0) continue;
    // Somebody who is not in the passage said nothing in it.
    if (!e.name.split(/\s+/).some((part) => part.length >= 3 && mentioned.includes(` ${bare(part)} `))) continue;
    const names = [e.name, player?.name ?? ""];
    const own = new Set(terms(names.join(" ")));
    const score = Math.max(...[...hidden, ...told].map((s) => touches(speech, s, own)));
    if (score >= 1 && (!best || score > best.score)) best = { who: e, hidden, told, names, score };
  }
  if (!best) return undefined;
  const { who, hidden, told, names } = best;
  // The model is not told which of them are already out: the question is the same either way, and the answer is read differently.
  const facts = [...hidden, ...told];
  const slot = { type: "object", additionalProperties: false, required: ["quote", "stance"], properties: { quote: { type: "string" }, stance: { type: "string", enum: ["reveals", "denies", "neither"] } } };
  const keys = facts.map((_, i) => `fact_${i + 1}`);
  const content = [
    `Things that ${who.name} has been hiding:\n${facts.map((s, i) => `${keys[i]}: ${s}`).join("\n")}`,
    `THE NARRATOR WROTE\n${replyText}`,
    [
      `For each one: does ${who.name}, in what ${who.name} says aloud in this passage, give it away?`,
      // The words come first, so that the model has found them before it judges them.
      `"quote": the words ${who.name} says aloud that bear on it most, copied exactly from the passage. Empty if ${who.name} says nothing about it.`,
      `"stance": "reveals" when ${who.name} says the hidden thing outright, so that whoever is listening now knows it. "denies" when ${who.name} says it did not happen, or keeps to the story that hides it. "neither" when ${who.name} dodges, hints, asks a question back, refuses to say, or does not touch it.`,
    ].join("\n"),
    // Without the worked case the model took "the lamp was lit" for the lamp secret given away, and a hint for a telling.
    'A hint is not a reveal, and neither is a promise to tell later. Sticking to the cover story is a denial: where the hidden thing is that a man took the money, "I never touched it" denies it, "ask the others" is neither, and only "I took it" reveals it.',
  ].join("\n\n");
  return {
    who,
    hidden,
    told,
    names,
    request: {
      model: input.model,
      temperature: 0,
      max_tokens: 200 + 200 * facts.length,
      messages: [
        { role: "system", content: ADMIT_LOOK },
        { role: "user", content },
      ],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "said_aloud",
          strict: true,
          schema: { type: "object", additionalProperties: false, required: keys, properties: Object.fromEntries(keys.map((k) => [k, slot])) },
        },
      },
    },
  };
}

/**
 * Whether the quote is the character's own speech: most of its runs of three words are found in what is said aloud
 * in the passage, the spoken lines taken together. A model asked to copy will join two lines, drop a "she said" or
 * put in an ellipsis; what it must not do is quote the secret itself back, which it does about one time in fifteen.
 */
export function isSpoken(quote: string, replyText: string): boolean {
  const speech = ` ${(replyText.match(SPEECH) ?? []).map((s) => norm(s)).join(" ")} `;
  const words = norm(quote).split(" ").filter(Boolean);
  if (words.length < 2) return false;
  if (words.length < 4) return speech.includes(` ${words.join(" ")} `);
  let found = 0;
  for (let i = 0; i + 3 <= words.length; i++) if (speech.includes(` ${words.slice(i, i + 3).join(" ")} `)) found++;
  return found / (words.length - 2) >= 0.7;
}

/**
 * Reads the answer. A secret counts as admitted when the model says it was revealed, the words it quotes are found
 * in what this character says aloud in the passage, and those words share two words of substance with the secret,
 * or one where it is the thing they say they did ("I put out the light"). One shared word anywhere is not enough:
 * "I keep my log private" and "the lamp was lit" each share one with a secret they do not give away, and in play
 * both were taken for admissions while that was allowed.
 *
 * A secret already told counts as taken back when the model says it was denied, in words found in the passage that
 * share a word with it. Marked by hand, 9 of 10 denials were caught this way and nothing else was taken for one.
 */
export function parseAdmitLook(raw: string, look: Pick<AdmitLook, "who" | "hidden" | "told" | "names">, replyText: string): { events: NewEvent[]; clashes: Clash[] } {
  const { who, hidden, told, names } = look;
  const none = { events: [], clashes: [] };
  const text = raw.replace(/<think>[\s\S]*?<\/think>/g, "");
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  } catch {
    return none;
  }
  const own = new Set(terms(names.join(" ")));
  const theirs = ownWords(replyText, who.name, names, typeof who.data.pronouns === "string" ? who.data.pronouns : "");
  const events: NewEvent[] = [];
  const clashes: Clash[] = [];
  [...hidden, ...told].forEach((secret, i) => {
    const slot = parsed[`fact_${i + 1}`];
    if (!slot || typeof slot !== "object") return;
    const { quote, stance } = slot as { quote?: unknown; stance?: unknown };
    if (typeof quote !== "string" || !isSpoken(quote, theirs)) return;
    // Asking is not telling: "Revenue men? At the landing stage?" gives nothing away, however many of the secret's words it has.
    const sentences = quote.split(/(?<=[.!?\u2026])\s+/).filter((s) => /[\p{L}]/u.test(s));
    if (sentences.length > 0 && sentences.every((s) => s.trim().endsWith("?"))) return;
    const shared = touches(quote, secret, own);
    if (i >= hidden.length) {
      if (stance !== "denies" || shared < 1) return;
      clashes.push({
        entityId: who.id,
        entityName: who.name,
        field: "admitted",
        known: secret,
        stated: quote.trim(),
        evidence: quote.trim(),
        policy: "regenerate",
        correction: `${who.name} told this aloud earlier in the story, and did not take it back or deny it afterwards: ${secret}`,
      });
      return;
    }
    if (stance !== "reveals") return;
    if (shared < 2 && !ownsDeed(quote, secret, own)) return;
    events.push({ change: { op: "add", entityId: who.id, field: "admitted", value: secret }, source: "extraction", status: "applied", risk: "low", confidence: 0.9, evidence: quote.trim() });
  });
  return { events, clashes };
}
