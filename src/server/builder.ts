/**
 * The adventure builder: from a paragraph the author writes to a whole world, or a new adventure in one they have.
 *
 * It goes in small steps, because a 12B model keeps to a small JSON answer far better than to a large one, and because
 * each step is something the author can look at and change before the next:
 *
 *   1. read   the sketch: what it states (each with the author's own words, checked), who and what it names, and a few
 *             questions about what it leaves open, each with answers to choose from.
 *   2. plan   the outline: a premise, the truth the player is to find out, and every entry with one line on its part.
 *   3. fill   one entry at a time, rewritable with an instruction ("make her younger"), keeping what the author edited.
 *   4. open   the first passage of the story.
 *   5. weave  the draft into the world, in one go.
 *
 * Nothing touches a world before step 5. A draft is kept in its own table, so it survives a closed tab.
 */
import type { AdventureDraft, DraftOrigin, DraftPiece, Entity, EntityTypeDef, FieldDef, FieldValue, Template, World } from "../shared/types.ts";
import { MAX_VOICE_LINES } from "./context.ts";
import type { DB } from "./db.ts";
import { openingFaults, restyleOpening } from "./opening.ts";
import type { ChatRequest, Provider } from "./providers/types.ts";
import { DEFAULT_STYLE } from "./store.ts";
import { TIMES_OF_DAY } from "./templates.ts";
import { clip, HttpError, newId, norm, now } from "./util.ts";

export const MAX_SKETCH = 4000;
/** An imported chat, as the model is shown it in place of a sketch: about 2,000 tokens, leaving room in 8K for the rest. */
export const MAX_IMPORT_SKETCH = 8000;
export const MAX_TRANSCRIPT_LINES = 600;
const MAX_PIECES = 40;
const MAX_INSTRUCTION = 600;
/** Types the builder plans. A world's own custom types are left to the author. */
const PLANNED = ["character", "location", "item", "plot_thread", "lore"] as const;
/** Fields the model does not write: kept up by the story, or settings of the entry rather than facts about it. */
const NOT_WRITTEN = new Set(["admitted", "developments", "in_scene", "always"]);
/** The player decides these for their own character as they play. */
const PLAYER_DECIDES = new Set(["personality", "speech", "voice", "mood", "wants", "secrets"]);

// ---------- storage ----------

interface DraftRow {
  id: string;
  world_id: string | null;
  data: string;
}

export function getDraft(db: DB, id: string): AdventureDraft {
  const row = db.query<DraftRow, [string]>("SELECT id, world_id, data FROM drafts WHERE id = ?").get(id);
  if (!row) throw new HttpError(404, "Draft not found");
  return JSON.parse(row.data) as AdventureDraft;
}

export function listDrafts(db: DB): Pick<AdventureDraft, "id" | "worldId" | "worldName" | "name" | "stage" | "sketch" | "updatedAt">[] {
  return db
    .query<DraftRow, []>("SELECT id, world_id, data FROM drafts ORDER BY updated_at DESC")
    .all()
    .map((r) => JSON.parse(r.data) as AdventureDraft)
    .map(({ id, worldId, worldName, name, stage, sketch, updatedAt }) => ({ id, worldId, worldName, name, stage, sketch: clip(sketch, 160), updatedAt }));
}

export function saveDraft(db: DB, draft: AdventureDraft): AdventureDraft {
  draft.updatedAt = now();
  db.query("INSERT INTO drafts (id, world_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at").run(
    draft.id,
    draft.worldId,
    JSON.stringify(draft),
    draft.createdAt,
    draft.updatedAt,
  );
  return draft;
}

export function deleteDraft(db: DB, id: string): void {
  db.query("DELETE FROM drafts WHERE id = ?").run(id);
}

/**
 * An imported chat written out as the builder's sketch: who the author plays, then every line as "Name: text". A long
 * chat keeps its beginning, which sets things up, and more of its end, which is where the story carries on from.
 */
export function transcriptSketch(lines: { speaker: string; text: string }[], player: string): string {
  const head = `A roleplay chat the author played elsewhere, copied from screenshots. The story carries on from where it ends. The author plays ${player}.\n\n`;
  const body = lines.map((l) => `${l.speaker || "Unknown"}: ${l.text.replace(/\s*\n\s*/g, " ")}`);
  const room = MAX_IMPORT_SKETCH - head.length;
  const all = body.join("\n");
  if (all.length <= room) return head + all;
  const first: string[] = [];
  const last: string[] = [];
  let used = 20;
  for (const l of body) {
    if (used + l.length + 1 > room * 0.3) break;
    first.push(l);
    used += l.length + 1;
  }
  for (const l of [...body.slice(first.length)].reverse()) {
    if (used + l.length + 1 > room) break;
    last.unshift(l);
    used += l.length + 1;
  }
  return `${head}${first.join("\n")}\n[…]\n${last.join("\n")}`;
}

/** The lines of an imported chat as sent, cleaned: speakers and text trimmed, empty lines gone. */
export function cleanTranscript(raw: unknown): { speaker: string; text: string }[] {
  if (!Array.isArray(raw)) throw new HttpError(400, "The chat should be a list of lines, each with a speaker and text");
  const lines = raw
    .map((l) => (l ?? {}) as Record<string, unknown>)
    .map((l) => ({ speaker: clip(String(l.speaker ?? "").trim(), 60), text: clip(String(l.text ?? "").trim(), 4000) }))
    .filter((l) => l.text);
  if (!lines.length) throw new HttpError(400, "The chat has no lines");
  if (lines.length > MAX_TRANSCRIPT_LINES) throw new HttpError(400, `The chat has more than ${MAX_TRANSCRIPT_LINES} lines`);
  return lines;
}

export function newDraft(input: { sketch: string; templateId: string; world?: World; transcript?: unknown; player?: unknown }): AdventureDraft {
  if (input.transcript !== undefined) {
    const transcript = cleanTranscript(input.transcript);
    const player = typeof input.player === "string" ? input.player.trim().slice(0, 60) : "";
    if (!player || !transcript.some((l) => norm(l.speaker) === norm(player))) throw new HttpError(400, "Choose which speaker in the chat is you");
    return { ...newDraft({ sketch: "x", templateId: input.templateId, world: input.world }), sketch: transcriptSketch(transcript, player), transcript, player };
  }
  const sketch = (input.sketch ?? "").trim();
  if (!sketch) throw new HttpError(400, "Write a few sentences about the story first");
  if (sketch.length > MAX_SKETCH) throw new HttpError(400, `The sketch is longer than ${MAX_SKETCH} characters. The pieces can be filled in afterwards.`);
  const at = now();
  return {
    id: newId(),
    worldId: input.world?.id ?? null,
    worldName: input.world?.name ?? "",
    templateId: input.world?.templateId ?? input.templateId,
    stage: "sketch",
    sketch,
    facts: [],
    named: [],
    questions: [],
    name: "",
    premise: "",
    truth: "",
    player: "",
    timeOfDay: "",
    pieces: [],
    opening: "",
    veil: false,
    notes: [],
    createdAt: at,
    updatedAt: at,
  };
}

// ---------- asking the model ----------

export interface BuildDeps {
  provider: Provider;
  model: string;
  template: Template;
  /** The world the adventure goes into, with what it already holds. */
  world?: World;
  entities?: Entity[];
  signal?: AbortSignal;
}

/** The first JSON object in a model's answer, with any thinking before it left out. */
export function parseObject(raw: string): Record<string, unknown> {
  const text = raw.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // Answered below.
    }
  }
  throw new HttpError(502, "The model's answer could not be read. Try again; a larger model keeps to the format more reliably.");
}

async function askJson(deps: BuildDeps, input: { name: string; system: string; user: string; schema: Record<string, unknown>; temperature: number; maxTokens: number }): Promise<Record<string, unknown>> {
  const request: ChatRequest = {
    model: deps.model,
    temperature: input.temperature,
    max_tokens: input.maxTokens,
    messages: [
      { role: "system", content: input.system },
      { role: "user", content: input.user },
    ],
    response_format: { type: "json_schema", json_schema: { name: input.name, strict: true, schema: input.schema } },
  };
  let raw: string;
  try {
    raw = await deps.provider.chat(request, deps.signal);
  } catch (err) {
    // Servers without structured output reject response_format; spell the shape out instead and ask once more.
    if (deps.signal?.aborted || !/answered 4\d\d/.test(String(err))) throw err;
    const shape = `Answer with one JSON object and nothing else, following this JSON schema: ${JSON.stringify(input.schema)}`;
    raw = await deps.provider.chat({ ...request, response_format: undefined, messages: [...request.messages, { role: "user", content: shape }] }, deps.signal);
  }
  return parseObject(raw);
}

const S = { type: "string" } as const;
const arr = (items: unknown) => ({ type: "array", items });
const obj = (properties: Record<string, unknown>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });

const str = (v: unknown, max = 600) => (typeof v === "string" ? clip(v.replace(/[ \t]+/g, " ").trim(), max) : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** Letters and digits only, for finding the author's words in their sketch whatever the punctuation. */
const plain = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^\p{L}\p{N}']+/gu, " ").trim();

/**
 * Whether a name is used in a text as words of their own. A person is also found by their first name alone ("Mara"
 * for Mara Venn); a place or a thing only by its whole name, less a leading "the", since "lighthouse" in a sketch
 * does not make "Lighthouse of Seabrook" the author's.
 */
export function mentions(text: string, name: string, person = true): boolean {
  const hay = ` ${plain(text)} `;
  const full = plain(name).replace(/^the /, "");
  if (!full) return false;
  if (hay.includes(` ${full} `)) return true;
  const first = full.split(" ")[0]!;
  return person && first.length >= 3 && hay.includes(` ${first} `);
}

/** The name in a list that a model's mention of one most likely means: the same name, or the same first or only word. */
export function matchName(value: string, names: string[]): string | undefined {
  const want = norm(value);
  if (!want) return undefined;
  const exact = names.find((n) => norm(n) === want);
  if (exact) return exact;
  const first = (s: string) => norm(s).split(" ")[0]!;
  const byFirst = names.filter((n) => first(n) === first(value) || first(n) === want || norm(n).split(" ").includes(want));
  return byFirst.length === 1 ? byFirst[0] : undefined;
}

function worldSummary(deps: BuildDeps): string {
  if (!deps.world) return "";
  const lines = [`The world "${deps.world.name}" already exists.`, deps.world.premise ? `Its premise: ${deps.world.premise}` : ""];
  for (const e of (deps.entities ?? []).filter((e) => (PLANNED as readonly string[]).includes(e.type)).slice(0, 60)) {
    const about = typeof e.data.description === "string" ? e.data.description : typeof e.data.summary === "string" ? e.data.summary : typeof e.data.text === "string" ? e.data.text : "";
    lines.push(`- ${deps.template.types[e.type]?.label ?? e.type}: ${e.name}${about ? `: ${clip(about, 160)}` : ""}`);
  }
  return lines.filter(Boolean).join("\n");
}

const typesIn = (template: Template) => PLANNED.filter((t) => template.types[t]);

// ---------- 1. reading the sketch ----------

export async function readSketch(deps: BuildDeps, draft: AdventureDraft): Promise<AdventureDraft> {
  const kinds = typesIn(deps.template).filter((t) => t !== "plot_thread" && t !== "lore");
  const schema = obj({
    facts: arr(obj({ fact: S, quote: S })),
    names: arr(obj({ name: S, kind: { type: "string", enum: [...kinds, "other"] }, quote: S })),
    questions: arr(obj({ question: S, options: arr(S) })),
  });
  const system = [
    "You help an author set up an interactive story, which they will play as one character while a narrator voices everyone else. They have written a short sketch.",
    "Answer with JSON:",
    '- "facts": each thing the sketch states, as one short sentence, with "quote": the words of the sketch it comes from, copied exactly.',
    `- "names": every person, place or thing the sketch names, with its kind (${[...kinds, "other"].join(", ")}) and the quote it is named in. Write each name with a capital letter.`,
    '- "questions": three to five questions about what the sketch leaves open, the answers to which would most change the story. Each has two or three short possible answers that differ from each other. Never ask what the sketch already says.',
    deps.world ? "The story is a new adventure in a world that already exists. Never ask about what its record already says." : "",
    draft.transcript ? `Here the sketch is a chat the author already played, in which they are ${draft.player}. The chat's speakers are the people it names; ask only about what the chat leaves open.` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const user = [worldSummary(deps), `The sketch:\n${draft.sketch}`].filter(Boolean).join("\n\n");
  const answer = await askJson(deps, { name: "sketch_reading", system, user, schema, temperature: 0.4, maxTokens: 1400 });

  const words = plain(draft.sketch);
  const facts: AdventureDraft["facts"] = [];
  for (const f of list(answer.facts)) {
    const o = (f ?? {}) as Record<string, unknown>;
    const text = str(o.fact, 300);
    const quote = str(o.quote, 300);
    // A fact is kept only when the words it came from are really in the sketch: otherwise it is the model's, not the author's.
    if (text && quote && words.includes(plain(quote)) && !facts.some((x) => norm(x.text) === norm(text))) facts.push({ text, quote });
  }
  const named: AdventureDraft["named"] = [];
  for (const n of list(answer.names)) {
    const o = (n ?? {}) as Record<string, unknown>;
    const name = str(o.name, 80);
    const kind = (kinds as string[]).includes(String(o.kind)) ? String(o.kind) : "other";
    if (name && mentions(draft.sketch, name) && !named.some((x) => norm(x.name) === norm(name))) named.push({ name: name.charAt(0).toUpperCase() + name.slice(1), kind });
  }
  const questions = list(answer.questions)
    .map((q) => (q ?? {}) as Record<string, unknown>)
    .map((q) => ({ id: newId(), text: str(q.question, 300), options: [...new Set(list(q.options).map((o) => str(o, 200)).filter(Boolean))].slice(0, 4), answer: "" }))
    .filter((q) => q.text)
    .slice(0, 6);
  return { ...draft, facts, named, questions, stage: "questions" };
}

// ---------- 2. the outline ----------

/** Pages the author ticked, at most this many, so they leave the model room for the story. */
export const MAX_SOURCES_USED = 6;

/** The reference pages the author ticked, as the model is shown them. */
export function usedSources(draft: AdventureDraft) {
  return (draft.sources ?? []).filter((s) => s.use).slice(0, MAX_SOURCES_USED);
}

function references(draft: AdventureDraft): string {
  const used = usedSources(draft);
  if (!used.length) return "";
  return [
    "Reference pages the author chose. Keep to what they say, spell their names as they do, and take people, places and things from them where the story needs them. Where the author names a group, such as a band, a family or a team, and a page lists its members, each member who matters is a character of their own, by the name the page uses; the group itself is not a character.",
    ...used.map((s) => `- ${s.title} (${s.site}): ${s.text.replace(/\s*\n\s*/g, " ")}`),
    used.some((s) => s.real)
      ? "Some of these are real people. Write them as fictional versions of their public selves, as fan fiction does, and leave their private lives out."
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** What the author has settled, put the way the model is told it in every later step. */
function brief(draft: AdventureDraft): string {
  const answered = draft.questions.map((q) => `- ${q.text} ${q.answer.trim() ? q.answer.trim() : "(the author left this to you)"}`);
  return [
    `The author's sketch:\n${draft.sketch}`,
    draft.facts.length ? `Facts the author gave, which must all hold:\n${draft.facts.map((f) => `- ${f.text}`).join("\n")}` : "",
    answered.length ? `Questions the author was asked, with their answers:\n${answered.join("\n")}` : "",
    references(draft),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function originOf(draft: AdventureDraft, name: string, deps: Pick<BuildDeps, "entities">, type = "character"): DraftOrigin {
  if ((deps.entities ?? []).some((e) => e.type === type && norm(e.name) === norm(name))) return "world";
  const said = [draft.sketch, ...draft.facts.map((f) => f.text), ...draft.questions.map((q) => q.answer)].join("\n");
  if (mentions(said, name, type === "character")) return "sketch";
  // A name from a page the author ticked is the page's, not the model's. Only the whole name counts here: a first
  // name alone turns up in too many pages.
  const read = usedSources(draft).map((s) => `${s.title}\n${s.text}`).join("\n");
  // A name the model gave a nickname in brackets, "Bang Chan (CB97)", is still the page's name.
  const bare = name.replace(/\s*\([^)]*\)/g, "").trim();
  return read && (mentions(read, name, false) || (bare !== name && mentions(read, bare, false))) ? "lookup" : "invented";
}

const piece = (type: string, name: string, role: string, origin: DraftOrigin, data: Record<string, FieldValue> = {}): DraftPiece => ({
  key: newId(),
  type,
  name,
  role,
  origin,
  filled: false,
  data,
  edited: [],
  include: true,
  notes: [],
});

export async function planOutline(deps: BuildDeps, draft: AdventureDraft, instruction = ""): Promise<AdventureDraft> {
  const types = typesIn(deps.template);
  const entry = obj({ name: S, role: S });
  const properties: Record<string, unknown> = {
    title: S,
    premise: S,
    truth: S,
    player: S,
    time_of_day: { type: "string", enum: TIMES_OF_DAY },
    characters: arr(entry),
  };
  if (types.includes("location")) properties.locations = arr(entry);
  if (types.includes("item")) properties.items = arr(entry);
  properties.threads = arr(obj({ name: S, role: S, status: { type: "string", enum: deps.template.types.plot_thread?.fields.status?.options ?? ["active", "foreshadowed"] } }));
  properties.lore = arr(entry);
  // What the author has already fixed by hand stays as it is; the model plans around it.
  const kept = draft.pieces.filter((p) => p.edited.length > 0 || p.origin === "world");
  const system = [
    "You plan an interactive story from an author's sketch. The author plays one character; a narrator voices everyone else.",
    "Keep every fact the author gave and every name they used: you may add a surname, never change a name. Invent what they left open, so the story has:",
    `- "title": a short name for ${deps.world ? "this adventure" : "the world"}.`,
    '- "premise": three to five sentences on where and when it happens, its tone, and why the player\'s character is there.',
    '- "truth": what really happened or is going on, which the player is to find out. It is never told to the player directly.',
    '- "player": the name of the character the author plays.',
    `- "characters": the player's character and two to six others.${types.includes("location") ? ' "locations": two to six places.' : ""}${types.includes("item") ? ' "items": one to six things that matter to the story.' : ""}`,
    '- "threads": two to four plot threads. "lore": up to three pieces of background the narrator should know, or none.',
    'Each entry has a "role": one line on who or what it is and what it is for in the story.',
    deps.world ? "The adventure happens in a world that already exists. Use its people and places by name where they fit, and add only what the adventure needs." : "",
    draft.transcript ? `The sketch is a chat already played: the story carries on from where it ends, so the plan must fit everything that happened in it. Everyone who speaks in it is a character, and the author plays ${draft.player}.` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const user = [
    worldSummary(deps),
    brief(draft),
    kept.length ? `Already settled, to be kept as they are:\n${kept.map((p) => `- ${deps.template.types[p.type]?.label ?? p.type}: ${p.name}: ${p.role}`).join("\n")}` : "",
    draft.premise && instruction ? `The plan so far: ${draft.premise}\nThe truth so far: ${draft.truth}` : "",
    instruction ? `The author asks for this change to the plan: ${clip(instruction, MAX_INSTRUCTION)}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const answer = await askJson(deps, { name: "story_outline", system, user, schema: obj(properties), temperature: 0.8, maxTokens: 2200 });

  const notes: string[] = [];
  const pieces: DraftPiece[] = [...kept];
  const taken = (type: string, name: string) => pieces.some((p) => p.type === type && norm(p.name) === norm(name));
  const take = (type: string, raw: unknown, extra?: (o: Record<string, unknown>) => Record<string, FieldValue>) => {
    for (const e of list(raw)) {
      const o = (e ?? {}) as Record<string, unknown>;
      const name = str(o.name, 80);
      if (!name || taken(type, name) || pieces.length >= MAX_PIECES) continue;
      const origin = originOf(draft, name, deps, type);
      // Something the world already has is used as it is, not made again.
      if (origin === "world") continue;
      pieces.push(piece(type, name, str(o.role, 300), origin, extra?.(o) ?? {}));
    }
  };
  take("character", answer.characters);
  if (types.includes("location")) take("location", answer.locations);
  if (types.includes("item")) take("item", answer.items);
  const statuses = deps.template.types.plot_thread?.fields.status?.options ?? [];
  take("plot_thread", answer.threads, (o): Record<string, FieldValue> => (statuses.includes(String(o.status)) ? { status: String(o.status) } : {}));
  if (types.includes("lore")) take("lore", answer.lore);

  // Everyone and everything the author named gets an entry, whether or not the model kept it.
  const kindOf: Record<string, string> = { character: "character", location: "location", item: "item" };
  for (const n of draft.named) {
    const type = kindOf[n.kind];
    if (!type || !deps.template.types[type]) continue;
    const there = [...pieces.filter((p) => p.type === type).map((p) => p.name), ...(deps.entities ?? []).filter((e) => e.type === type).map((e) => e.name)];
    if (matchName(n.name, there)) continue;
    // "Old Barnaby" in the sketch and "Barnaby" in the plan, or "Rhea" and "Captain Rhea Solano", are one person.
    if (there.some((t) => sameByWords(n.name, t))) continue;
    // A band or a family named in the sketch, whose members the plan made from a page the author chose, is those members.
    const page = usedSources(draft).find((s) => norm(s.title) === norm(n.name));
    if (page && pieces.some((p) => p.type === "character" && p.origin === "lookup" && mentions(page.text, p.name, false))) continue;
    const where = draft.transcript?.length ? "chat" : "sketch";
    pieces.push(piece(type, n.name, `Named in your ${where}.`, "sketch"));
    notes.push(`The plan left out ${n.name}, whom your ${where} names, so an entry was added for them.`);
  }

  // In an imported chat the author has said who they are.
  let player = draft.transcript && draft.player ? draft.player : str(answer.player, 80);
  const cast = [...pieces.filter((p) => p.type === "character").map((p) => p.name), ...(deps.entities ?? []).filter((e) => e.type === "character").map((e) => e.name)];
  player = matchName(player, cast) ?? player;
  if (player && !matchName(player, cast)) pieces.unshift(piece("character", player, "The character you play.", originOf(draft, player, deps)));
  if (!player && cast[0]) player = cast[0];

  const time = String(answer.time_of_day);
  return {
    ...draft,
    stage: "workbench",
    name: draft.name && !instruction ? draft.name : str(answer.title, 80) || draft.name,
    premise: str(answer.premise, 1500) || draft.premise,
    truth: str(answer.truth, 1500) || draft.truth,
    player,
    timeOfDay: TIMES_OF_DAY.includes(time) ? time : draft.timeOfDay || "morning",
    pieces,
    notes,
  };
}

// ---------- 3. filling one entry ----------

/** The fields the model writes for an entry of this type, and how each is asked for. */
function writable(typeDef: EntityTypeDef, isPlayer: boolean): [string, FieldDef][] {
  return Object.entries(typeDef.fields).filter(([field, def]) => !NOT_WRITTEN.has(field) && !def.unseen && !def.ownQuestion && def.kind !== "flag" && !(isPlayer && PLAYER_DECIDES.has(field)));
}

function fieldSchema(def: FieldDef): unknown {
  if (def.kind === "enum") return { type: "string", enum: [...(def.options ?? []), ""] };
  if (def.kind === "list") return arr(S);
  if (def.kind === "map" && def.keyRefType) return arr(obj({ name: S, value: S }));
  if (def.kind === "map") return obj(Object.fromEntries((def.keys ?? []).map((k) => [k, S])));
  return S;
}

/**
 * The model's fields for an entry, kept to what the type allows. A link is kept only when it names an entry that is
 * in the draft or the world; anything else is noted and left out, so the record never points at nothing.
 */
export function cleanFields(template: Template, type: string, raw: Record<string, unknown>, names: (refType: string) => string[], selfName: string): { data: Record<string, FieldValue>; notes: string[] } {
  const typeDef = template.types[type]!;
  const data: Record<string, FieldValue> = {};
  const notes: string[] = [];
  const link = (refType: string, value: string, label: string) => {
    if (!value) return undefined;
    const candidates = names(refType).filter((n) => norm(n) !== norm(selfName) || refType !== type);
    // A small model often answers with a sentence ("standing outside the Old Mill"): the longest known name inside it is meant.
    const inside = candidates.filter((n) => ` ${norm(value)} `.includes(` ${norm(n)} `)).sort((a, b) => b.length - a.length)[0];
    const found = matchName(value, candidates) ?? inside;
    if (!found) notes.push(`${label}: "${clip(value, 60)}" is not an entry of the draft or the world, so it was left out.`);
    return found;
  };
  for (const [field, def] of Object.entries(typeDef.fields)) {
    if (!(field in raw)) continue;
    const v = raw[field];
    if (def.kind === "text") {
      const t = str(v, field === "description" || field === "summary" || field === "text" || field === "wants" ? 1500 : 400);
      if (t) data[field] = t;
    } else if (def.kind === "enum") {
      if (typeof v === "string" && def.options?.includes(v)) data[field] = v;
    } else if (def.kind === "ref") {
      const found = link(def.refType!, str(v, 120), def.label);
      if (found) data[field] = found;
    } else if (def.kind === "list") {
      const max = def.lines ? MAX_VOICE_LINES : 8;
      // Lines of speech are shown to the narrator in quotation marks already, so the model's own are taken off.
      const unquote = (s: string) => (def.lines ? s.replace(/^["'\u2018\u201c]+|["'\u2019\u201d]+$/g, "").trim() : s);
      const items = list(v).map((x) => unquote(str(x, def.lines ? 240 : 400))).filter(Boolean);
      const kept = def.refType ? items.map((x) => link(def.refType!, x, def.label)).filter((x): x is string => !!x) : items;
      const unique = [...new Set(kept)].slice(0, max);
      if (unique.length) data[field] = unique;
    } else if (def.kind === "map" && def.keyRefType) {
      const out: Record<string, string> = {};
      for (const pair of list(v)) {
        const o = (pair ?? {}) as Record<string, unknown>;
        const who = link(def.keyRefType, str(o.name, 120), def.label);
        const what = str(o.value, 300);
        if (who && what) out[who] = what;
      }
      if (Object.keys(out).length) data[field] = out;
    } else if (def.kind === "map") {
      const o = (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
      const out: Record<string, string> = {};
      for (const [k, x] of Object.entries(o)) {
        const t = str(x, 200);
        if (t && (!def.keys || def.keys.includes(k))) out[k] = t;
      }
      if (Object.keys(out).length) data[field] = out;
    }
  }
  // Either/or pairs: an item someone carries is not also lying somewhere. Who holds it wins.
  if (data.holder !== undefined) for (const other of typeDef.fields.holder?.clears ?? []) delete data[other];
  return { data, notes };
}

/** Names of the draft's entries and the world's, by type, for links. */
function namesFor(draft: AdventureDraft, deps: BuildDeps) {
  return (refType: string) => [...draft.pieces.filter((p) => p.include && p.type === refType).map((p) => p.name), ...(deps.entities ?? []).filter((e) => e.type === refType).map((e) => e.name)];
}

export async function fillPiece(deps: BuildDeps, draft: AdventureDraft, key: string, instruction = ""): Promise<AdventureDraft> {
  const target = draft.pieces.find((p) => p.key === key);
  if (!target) throw new HttpError(404, "That entry is no longer in the draft");
  const typeDef = deps.template.types[target.type];
  if (!typeDef) throw new HttpError(400, `This world has no ${target.type} entries`);
  const isPlayer = target.type === "character" && norm(target.name) === norm(draft.player);
  const fields = writable(typeDef, isPlayer);
  const schema = obj(Object.fromEntries(fields.map(([f, def]) => [f, fieldSchema(def)])));
  const names = namesFor(draft, deps);
  const others = draft.pieces.filter((p) => p.include && p.key !== key).map((p) => `- ${deps.template.types[p.type]?.label ?? p.type}: ${p.name}: ${p.role}`);
  const system = [
    `You write one ${typeDef.label.toLowerCase()} entry of an interactive story's record, for a narrator who will play it. Write in plain, concrete words, true to the plan.`,
    "Keep every fact the author gave. Where a field names a person, place or thing, use a name from the lists exactly as written there, or leave it empty.",
    target.type === "character" && !isPlayer
      ? "Secrets are what this character knows and hides, drawn from the truth where it touches them, in the order they would give them up. Example lines are things they might say, in their own voice, each different."
      : "",
    isPlayer ? "This is the author's own character: describe who they are and how they look, and leave what they think and want to the author." : "",
    "The fields:",
    ...fields.map(([f, def]) => `- ${f}: ${def.hint}${def.options ? ` (${def.options.join(", ")})` : ""}`),
  ]
    .filter(Boolean)
    .join("\n");
  const current = target.filled ? `The entry as it stands:\n${JSON.stringify(target.data)}` : "";
  const user = [
    worldSummary(deps),
    brief(draft),
    `The plan.\nPremise: ${draft.premise}\nThe truth, hidden from the player: ${draft.truth}\nThe player's character: ${draft.player}`,
    others.length ? `The other entries:\n${others.join("\n")}` : "",
    `Write the entry for ${target.name}: ${target.role}`,
    current,
    instruction ? `The author asks for this change: ${clip(instruction, MAX_INSTRUCTION)}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const answer = await askJson(deps, { name: "story_entry", system, user, schema, temperature: 0.8, maxTokens: 1500 });
  const { data, notes } = cleanFields(deps.template, target.type, answer, names, target.name);
  if (target.type === "character" && !data.status && typeDef.fields.status) data.status = "alive";
  // What the author wrote by hand stays, unless they emptied it to have it written again.
  for (const field of target.edited) {
    const mine = target.data[field];
    if (mine !== undefined && mine !== "" && !(Array.isArray(mine) && mine.length === 0)) data[field] = mine;
  }
  // The plan's status for a thread is kept when the model gives none.
  if (target.type === "plot_thread" && !data.status && target.data.status) data.status = target.data.status;
  const pieces = draft.pieces.map((p) => (p.key === key ? { ...p, data, filled: true, notes } : p));
  return { ...draft, pieces };
}

// ---------- 4. the opening ----------

export async function writeOpening(deps: BuildDeps, draft: AdventureDraft, instruction = ""): Promise<AdventureDraft> {
  const style = deps.world?.style || DEFAULT_STYLE;
  const cast = draft.pieces.filter((p) => p.include && p.type === "character");
  const where = draft.pieces.find((p) => p.include && p.type === "location");
  const player = cast.find((p) => norm(p.name) === norm(draft.player));
  const system = [
    "You write the first passage of an interactive story. It sets the scene and ends at a moment where the player's character can act: someone has just spoken to them, or something has just happened.",
    `${style} Never write what the player's character, ${draft.player}, says, decides or does beyond arriving; never call them "you".`,
    "Show, do not explain: the truth stays hidden, and nobody gives away a secret. Two to four short paragraphs. Answer with the passage alone.",
  ].join("\n");
  const user = [
    `Premise: ${draft.premise}`,
    `The truth, which must not be told: ${draft.truth}`,
    player ? `${player.name}: ${player.role} ${typeof player.data.description === "string" ? player.data.description : ""}` : `The player's character is ${draft.player}.`,
    `Others in the story:\n${cast
      .filter((p) => p !== player)
      .map((p) => `- ${p.name}: ${typeof p.data.description === "string" ? p.data.description : p.role}${typeof p.data.speech === "string" ? ` Speech: ${p.data.speech}` : ""}`)
      .join("\n")}`,
    where ? `It begins at ${where.name}: ${typeof where.data.description === "string" ? where.data.description : where.role}` : "",
    draft.timeOfDay ? `It is ${draft.timeOfDay}.` : "",
    draft.opening && instruction ? `The passage so far:\n${draft.opening}` : "",
    instruction ? `The author asks for this change: ${clip(instruction, MAX_INSTRUCTION)}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const raw = await deps.provider.chat(
    {
      model: deps.model,
      temperature: 0.85,
      max_tokens: 550,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    },
    deps.signal,
  );
  let text = raw
    .replace(/<think>[\s\S]*?(<\/think>|$)/g, "")
    .trim()
    .replace(/^(here is|here's)[^\n]*:\s*\n+/i, "")
    .trim();
  text = trimOpening(text);
  if (!text) throw new HttpError(502, "The model wrote nothing. Try again.");
  // Small models drift into "you" and the present tense; the same fix as for an imported opening puts it right.
  if (openingFaults(style, text, draft.player)) text = (await restyleOpening({ provider: deps.provider, model: deps.model, style, player: draft.player, text, signal: deps.signal })) ?? text;
  return { ...draft, opening: clip(text, 6000) };
}

/**
 * An opening ends where the player can act. A small model runs on past that point, into what the player's character
 * feels and does next and a paragraph of scene-setting summary. The passage is cut after the last of its first four
 * paragraphs in which someone speaks; one with no speech at all keeps its first three.
 */
export function trimOpening(text: string): string {
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const head = paragraphs.slice(0, 4);
  const spoken = head.map((p) => /["\u201c][^"\u201d]{2,}["\u201d]/.test(p));
  const last = spoken.lastIndexOf(true);
  return (last >= 0 ? head.slice(0, last + 1) : paragraphs.slice(0, 3)).join("\n\n");
}

// ---------- the author's own edits ----------

/** Applies the author's changes to an entry, marking each field they changed so a rewrite keeps it. */
export function editPiece(template: Template, draft: AdventureDraft, key: string, patch: { name?: unknown; role?: unknown; include?: unknown; data?: unknown }): AdventureDraft {
  const target = draft.pieces.find((p) => p.key === key);
  if (!target) throw new HttpError(404, "That entry is no longer in the draft");
  const next: DraftPiece = { ...target, data: { ...target.data }, edited: [...target.edited] };
  const name = str(patch.name, 80);
  if (name && name !== target.name) {
    if (draft.pieces.some((p) => p !== target && p.type === target.type && norm(p.name) === norm(name))) throw new HttpError(409, `The draft already has an entry called ${name}`);
    next.name = name;
    // Links to it follow the new name.
    for (const p of draft.pieces) if (p !== target) renameLinks(template, p, target.type, target.name, name);
  }
  if (typeof patch.role === "string") next.role = str(patch.role, 300);
  if (typeof patch.include === "boolean") next.include = patch.include;
  if (patch.data && typeof patch.data === "object") {
    const typeDef = template.types[target.type]!;
    for (const [field, value] of Object.entries(patch.data as Record<string, unknown>)) {
      const def = typeDef.fields[field];
      if (!def) continue;
      const empty = value === "" || value === null || (Array.isArray(value) && value.length === 0) || (typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).length === 0);
      if (empty) delete next.data[field];
      else if (def.kind === "list" && Array.isArray(value)) next.data[field] = value.map((v) => str(v, 400)).filter(Boolean);
      else if (def.kind === "map" && typeof value === "object" && !Array.isArray(value)) next.data[field] = Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [str(k, 120), str(v, 300)]).filter(([k, v]) => k && v));
      else if (def.kind === "enum" && typeof value === "string" && def.options?.includes(value)) next.data[field] = value;
      else if ((def.kind === "text" || def.kind === "ref") && typeof value === "string") next.data[field] = str(value, 1500);
      else continue;
      if (!next.edited.includes(field)) next.edited.push(field);
    }
  }
  if (draft.player && norm(draft.player) === norm(target.name) && next.name !== target.name) draft = { ...draft, player: next.name };
  return { ...draft, pieces: draft.pieces.map((p) => (p.key === key ? next : p)) };
}

function renameLinks(template: Template, p: DraftPiece, type: string, from: string, to: string): void {
  const typeDef = template.types[p.type];
  if (!typeDef) return;
  for (const [field, def] of Object.entries(typeDef.fields)) {
    const v = p.data[field];
    if (def.kind === "ref" && def.refType === type && typeof v === "string" && norm(v) === norm(from)) p.data[field] = to;
    if (def.kind === "list" && def.refType === type && Array.isArray(v)) p.data[field] = v.map((x) => (norm(x) === norm(from) ? to : x));
    if (def.kind === "map" && def.keyRefType === type && v && typeof v === "object" && !Array.isArray(v)) p.data[field] = Object.fromEntries(Object.entries(v).map(([k, x]) => [norm(k) === norm(from) ? to : k, x]));
  }
}

export function addPiece(template: Template, draft: AdventureDraft, input: { type?: unknown; name?: unknown; role?: unknown }, deps: Pick<BuildDeps, "entities">): AdventureDraft {
  const type = String(input.type ?? "");
  if (!template.types[type] || !(PLANNED as readonly string[]).includes(type)) throw new HttpError(400, "That kind of entry cannot be added here");
  const name = str(input.name, 80);
  if (!name) throw new HttpError(400, "The entry needs a name");
  if (draft.pieces.length >= MAX_PIECES) throw new HttpError(400, `A draft holds at most ${MAX_PIECES} entries`);
  if (draft.pieces.some((p) => p.type === type && norm(p.name) === norm(name))) throw new HttpError(409, `The draft already has an entry called ${name}`);
  if ((deps.entities ?? []).some((e) => e.type === type && norm(e.name) === norm(name))) throw new HttpError(409, `The world already has an entry called ${name}`);
  const added = piece(type, name, str(input.role, 300), "sketch");
  return { ...draft, pieces: [...draft.pieces, added] };
}

/** Whether one name is the other with words added, such as a title or a surname: whole words only, at least four letters. */
export function sameByWords(a: string, b: string): boolean {
  const wa = norm(a).split(/[^\p{L}\p{N}']+/u).filter(Boolean);
  const wb = norm(b).split(/[^\p{L}\p{N}']+/u).filter(Boolean);
  const [short, long] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  if (!short.length || short.join("").length < 4 || short.length === long.length) return false;
  for (let i = 0; i + short.length <= long.length; i++) if (short.every((w, j) => long[i + j] === w)) return true;
  return false;
}

// ---------- 5. weaving it in ----------

/**
 * An imported chat as a session's messages: the author's lines are theirs, everyone else's the narrator's. Lines in a
 * row from the same side are one message. Where more than one other speaker talks, each line says who.
 */
export function transcriptMessages(lines: { speaker: string; text: string }[], player: string): { role: "user" | "assistant"; content: string }[] {
  const mine = (s: string) => norm(s) === norm(player);
  const others = new Set(lines.filter((l) => !mine(l.speaker)).map((l) => norm(l.speaker)));
  const out: { role: "user" | "assistant"; content: string }[] = [];
  for (const l of lines) {
    const role = mine(l.speaker) ? "user" : "assistant";
    const text = role === "assistant" && others.size > 1 && l.speaker ? `${l.speaker}: ${l.text}` : l.text;
    const last = out.at(-1);
    if (last?.role === role) last.content += `\n\n${text}`;
    else out.push({ role, content: text });
  }
  return out;
}

/** The draft's entries as the record takes them: links only to what will exist, and the world's own names as they are spelled there. */
export function weaveSpecs(template: Template, draft: AdventureDraft, entities: Entity[]): { specs: { type: string; name: string; data: Record<string, FieldValue> }[]; notes: string[] } {
  const notes: string[] = [];
  const pieces = draft.pieces.filter((p) => p.include && template.types[p.type] && !entities.some((e) => e.type === p.type && norm(e.name) === norm(p.name)));
  const names = (refType: string) => [...pieces.filter((p) => p.type === refType).map((p) => p.name), ...entities.filter((e) => e.type === refType).map((e) => e.name)];
  const specs = pieces.map((p) => {
    const raw: Record<string, unknown> = {};
    const typeDef = template.types[p.type]!;
    // The draft keeps maps of links as name → value; cleanFields reads them as pairs.
    for (const [field, value] of Object.entries(p.data)) {
      const def = typeDef.fields[field];
      raw[field] = def?.kind === "map" && def.keyRefType && value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value).map(([name, v]) => ({ name, value: v })) : value;
    }
    const { data, notes: lost } = cleanFields(template, p.type, raw, names, p.name);
    // An entry never written still says what it is: its one line goes where its type keeps a description.
    const about = ["description", "summary", "text"].find((f) => typeDef.fields[f]);
    if (about && !data[about] && p.role) data[about] = p.role;
    // A plot thread's status and a character's are set by hand as often as by the model; both survive the cleaning above.
    notes.push(...lost.map((n) => `${p.name}: ${n}`));
    return { type: p.type, name: p.name, data };
  });
  const left = draft.pieces.filter((p) => p.include && !pieces.includes(p));
  if (left.length) notes.push(`Already in the world, so not added again: ${left.map((p) => p.name).join(", ")}.`);
  return { specs, notes };
}
