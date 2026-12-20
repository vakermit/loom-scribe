import type { Clash, Entity, FieldDef, FieldValue, Template, World } from "../shared/types.ts";
import { mentionedIn, renderEntity, sceneOf } from "./context.ts";
import { type EntityMap, type NewEvent, applyChange, displayValue, isEmpty } from "./events.ts";
import type { ChatRequest, Provider } from "./providers/types.ts";
import { colourSlips, sideSlips } from "./slips.ts";
import { clashPolicy, extractMode } from "./templates.ts";
import { clip, newId, norm } from "./util.ts";

/** One proposed change in the form the validator checks, whatever shape the model answered in. */
export interface RawChange {
  op?: string;
  entity?: string;
  entity_type?: string;
  field?: string;
  key?: string;
  value?: unknown;
  /** 0 to 1. Left out when the model gave none, which is the normal case. */
  confidence?: unknown;
  evidence?: string;
}

export interface RawConflict {
  entity?: string;
  field?: string;
  key?: string;
  stated?: string;
  evidence?: string;
}

export interface RawExtraction {
  changes: RawChange[];
  conflicts: RawConflict[];
  /** The model's one-sentence account of the exchange. */
  summary?: string;
}

export interface ExtractionResult {
  summary?: string;
  events: NewEvent[];
  clashes: Clash[];
  dropped: { item: unknown; reason: string }[];
}

const INSTRUCTIONS = `You keep the record for an ongoing story. Compare the newest exchange with the RECORD, then fill in the CHECKLIST as one JSON object.

Rules
- Leave a list [] unless the exchange clearly shows it. On most turns most lists stay empty.
- Report only what the exchange itself says. Do not guess, and never copy a value from the record: an entry means something is new or different.
- Put each fact in the one list that fits it best.
- What the player writes counts as much as what the narrator writes.
- "you" in the narrator's reply means the player's character.
- "name" is who or what the fact is about, spelled as in the record.
- "quote" is a few words copied exactly from the exchange that show the fact.`;

const SUMMARY = "what_happened";
const HAPPENS = "changes during this exchange";
const ASSUMED = "was already so before this exchange";

/** One list in the checklist the model fills in. Small models follow a fixed list of named questions far better than a free-form change format. */
interface Slot {
  key: string;
  type: string;
  /** Absent for the lists that report new entities. */
  field?: string;
  def?: FieldDef;
}

const asksHow = (def: FieldDef) => def.kind === "ref" && !def.hard && clashPolicy(def) !== "ignore";

function slotHelp(owner: string, field: string, def: FieldDef): string {
  const label = field.replace(/_/g, " ");
  const parts = [
    def.hard
      ? `The exchange states a detail of ${owner}'s ${label} that is missing from the record or differs from it. Copy the detail as the text gives it.`
      : extractMode(def) === "once"
        ? `${owner} has no ${label} on record and the exchange supplies one.`
        : def.kind === "list"
          ? `Something to add to ${owner}'s ${label}.`
          : `A change to ${owner}'s ${label}.`,
    `${def.hint}.`,
  ];
  if (def.kind === "ref") parts.push('Use "none" when it becomes nobody or nowhere.');
  if (def.kind === "map") parts.push(def.keyRefType ? `"key" is the other ${def.keyRefType}.` : '"key" names which detail.');
  if (asksHow(def)) {
    parts.push(`"shown" is "${HAPPENS}" when the text shows it happening, or "${ASSUMED}" when the text treats it as an existing fact although the record says otherwise.`);
  }
  return parts.join(" ");
}

/** Builds the checklist for this world: one list per changeable field, with names limited to what is on record. */
export function buildChecklist(template: Template, entities: EntityMap): { slots: Slot[]; schema: object; help: string } {
  const namesOf = (type?: string) => [...entities.values()].filter((e) => e.type === type).map((e) => e.name);
  const str = { type: "string" };
  const oneOf = (values: string[]) => ({ type: "string", enum: values });
  const list = (props: Record<string, unknown>) => ({
    type: "array",
    items: { type: "object", additionalProperties: false, required: Object.keys(props), properties: props },
  });
  const slots: Slot[] = [];
  const properties: Record<string, unknown> = {};
  const help: string[] = [];
  const add = (slot: Slot, props: Record<string, unknown>, text: string) => {
    slots.push(slot);
    properties[slot.key] = list(props);
    help.push(`${slot.key} {${Object.keys(props).join(", ")}}: ${text}`);
  };

  // New arrivals come first: they are the easiest thing for a model to overlook once it is deep in the list.
  for (const [type, typeDef] of Object.entries(template.types)) {
    if (!typeDef.discover) continue;
    const props: Record<string, unknown> = { name: str };
    if (typeDef.fields.description) props.description = str;
    for (const [field, def] of Object.entries(typeDef.fields)) {
      if (def.kind === "ref" && extractMode(def) !== false && namesOf(def.refType).length > 0) props[field] = oneOf([...namesOf(def.refType), "none"]);
    }
    props.quote = str;
    add({ key: `new_${type}`, type }, props, `${typeDef.label} that appears in the exchange and is missing from the record. Give it a short plain name.`);
  }

  // Where things are and who holds them first, free text next, established facts last.
  const rank = (def: FieldDef) => (def.hard ? 5 : { ref: 0, flag: 0, enum: 1, text: 2, map: 3, list: 4 }[def.kind]);
  const fieldNames = new Set<string>();
  const all = Object.entries(template.types).flatMap(([type, typeDef]) =>
    Object.entries(typeDef.fields).map(([field, def]) => ({ type, typeDef, field, def })),
  );
  for (const { type, typeDef, field, def } of all.sort((a, b) => rank(a.def) - rank(b.def))) {
    const owner = `${/^[aeiou]/i.test(typeDef.label) ? "an" : "a"} ${typeDef.label.toLowerCase()}`;
    {
      const mode = extractMode(def);
      // A fill-once field is only worth asking about for the entities still missing it.
      const names = [...entities.values()]
        .filter((e) => e.type === type && (mode !== "once" || def.hard || isEmpty(e.data[field])))
        .map((e) => e.name);
      if (mode === false || names.length === 0) continue;
      const pointsAt = def.refType && (def.kind === "ref" || def.kind === "list") ? namesOf(def.refType) : undefined;
      const keys = def.keyRefType ? namesOf(def.keyRefType) : undefined;
      if (pointsAt?.length === 0 || (keys && keys.length < 2)) continue;
      const props: Record<string, unknown> = { name: oneOf(names) };
      if (def.kind === "map") props.key = keys ? oneOf(keys) : def.keys ? oneOf(def.keys) : str;
      props.value =
        def.kind === "enum"
          ? oneOf(def.options ?? [])
          : def.kind === "flag"
            ? oneOf(["true", "false"])
            : pointsAt
              ? oneOf(def.kind === "ref" ? [...pointsAt, "none"] : pointsAt)
              : str;
      if (asksHow(def)) props.shown = oneOf([HAPPENS, ASSUMED]);
      props.quote = str;
      fieldNames.add(field);
      add({ key: `${type}_${field}`, type, field, def }, props, slotHelp(owner, field, def));
    }
  }

  const everyone = [...entities.values()].filter((e) => e.type !== "lore").map((e) => e.name);
  if (everyone.length > 0 && fieldNames.size > 0) {
    add(
      { key: "contradictions", type: "" },
      { name: oneOf(everyone), field: oneOf([...fieldNames]), text_says: str, quote: str },
      'The exchange states something that disagrees with the record. "field" is which part of the record, "text_says" is what the exchange claims.',
    );
  }

  // Writing one plain sentence first gives the model a place to read the exchange before it starts filling lists.
  const withSummary = { [SUMMARY]: str, ...properties };
  return {
    slots,
    help: `${SUMMARY}: One plain sentence saying what happened in the exchange.\n${help.join("\n")}`,
    schema: { type: "object", additionalProperties: false, required: Object.keys(withSummary), properties: withSummary },
  };
}

export function buildExtractionRequest(input: {
  model: string;
  world: World;
  template: Template;
  entities: EntityMap;
  userText: string;
  replyText: string;
}): { request: ChatRequest; slots: Slot[] } {
  const { world, template, entities, userText, replyText } = input;
  const checklist = buildChecklist(template, entities);

  const scene = sceneOf(world, template, entities);
  const detailed = new Map<string, Entity>();
  for (const e of [scene.location, ...scene.present, ...scene.items]) if (e) detailed.set(e.id, e);
  for (const e of entities.values()) if (e.type === "plot_thread" && e.data.status !== "resolved") detailed.set(e.id, e);
  for (const e of mentionedIn(`${userText}\n${replyText}`, entities, new Set(detailed.keys()))) detailed.set(e.id, e);
  const others = [...entities.values()].filter((e) => !detailed.has(e.id) && e.type !== "lore");
  const record = [
    ...[...detailed.values()].filter((e) => e.type !== "lore").map((e) => renderEntity(e, template, entities, "full")),
    others.length > 0 ? `Also on record: ${others.map((e) => `${e.name} (${e.type})`).join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const who = scene.player ? `The player, as ${scene.player.name}, wrote` : "The player wrote";
  // Only said when the narration itself addresses the player; a reply in third person gets no extra words to trip over.
  const narration = replyText.replace(/"[^"]*"|\u201c[^\u201d]*\u201d/g, " ");
  const you = scene.player && /\byou(r|rs)?\b/i.test(narration) ? ` (where "you" and "your" mean ${scene.player.name})` : "";
  return {
    slots: checklist.slots,
    request: {
      model: input.model,
      temperature: 0,
      // Room for a model that thinks before it answers; one that does not stops as soon as the object is closed.
      max_tokens: 2500,
      messages: [
        { role: "system", content: INSTRUCTIONS },
        {
          role: "user",
          content: `CHECKLIST\n${checklist.help}\n\nRECORD\n${record || "(empty)"}\n\nEXCHANGE\n${who}:\n${userText}\n\nThe narrator replied${you}:\n${replyText}`,
        },
      ],
      response_format: { type: "json_schema", json_schema: { name: "story_record_update", strict: true, schema: checklist.schema } },
    },
  };
}

/** Reads the model's filled-in checklist into plain proposed changes and conflicts. */
/**
 * An answer cut off by the token limit still holds every list the model had finished, and the lists that matter
 * most come first. This keeps the finished ones: the text up to the last complete top-level entry, closed off.
 */
function cutToLastEntry(text: string): string | undefined {
  let depth = 0;
  let inString = false;
  let last = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") depth--;
    else if (ch === "," && depth === 1) last = i;
  }
  return last < 0 ? undefined : `${text.slice(0, last)}}`;
}

/**
 * "…out of her own pocket, where it had been all morning": a past perfect together with a span of time is the text
 * itself saying this was already so. When the record disagrees, that is a contradiction and not a change.
 */
const HAD = /\bhad (been|carried|kept|held|worn|lain|stood|sat|hung|waited|stayed|lived|had)\b/;
const SPAN = /\b(all (morning|afternoon|evening|night|day|week|along|this time)|the whole (time|morning|evening|night|day)|since|for (hours|days|weeks|years)|always)\b/;
export function claimsItWasAlreadySo(text: string, quote: string): boolean {
  const start = norm(quote).split(" ").slice(0, 4).join(" ");
  if (!start) return false;
  const sentence = text.split(/(?<=[.!?])\s+/).find((s) => norm(s).includes(start));
  const plain = sentence?.toLowerCase() ?? "";
  return HAD.test(plain) && SPAN.test(plain);
}

export function parseExtraction(raw: string, slots: Slot[]): RawExtraction {
  const text = raw.replace(/<think>[\s\S]*?<\/think>/g, "");
  const start = text.indexOf("{");
  if (start < 0) throw new Error("The extractor did not return JSON");
  const end = text.lastIndexOf("}");
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  } catch (err) {
    const kept = cutToLastEntry(text.slice(start));
    if (!kept) throw err;
    parsed = JSON.parse(kept) as Record<string, unknown>;
  }
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v));
  const out: RawExtraction = { changes: [], conflicts: [], summary: s(parsed[SUMMARY]) || undefined };

  for (const slot of slots) {
    const got = parsed[slot.key];
    // A model answering without the schema often gives one object where a list was asked for.
    const items = (Array.isArray(got) ? got : got && typeof got === "object" ? [got] : []) as Record<string, unknown>[];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const entity = s(item.name);
      const evidence = s(item.quote);
      if (slot.key === "contradictions") {
        out.conflicts.push({ entity, field: s(item.field), key: "", stated: s(item.text_says), evidence });
      } else if (slot.def && slot.field) {
        const base = { entity, field: slot.field, key: s(item.key), evidence };
        if (item.shown === ASSUMED) out.conflicts.push({ ...base, stated: s(item.value) });
        else out.changes.push({ ...base, op: slot.def.kind === "list" ? "add" : "set", entity_type: slot.type, value: s(item.value) });
      } else {
        out.changes.push({ op: "create", entity, entity_type: slot.type, evidence });
        for (const [field, value] of Object.entries(item)) {
          if (field === "name" || field === "quote" || !s(value) || s(value) === "none") continue;
          out.changes.push({ op: "set", entity, entity_type: slot.type, field, key: "", value: s(value), evidence });
        }
      }
    }
  }
  return out;
}

function findEntity(entities: EntityMap, name: string | undefined, type?: string): Entity | undefined {
  const want = norm(name ?? "");
  if (!want) return undefined;
  const pool = [...entities.values()].filter((e) => !type || e.type === type);
  const exact = pool.find((e) => norm(e.name) === want);
  if (exact) return exact;
  const loose = pool.filter((e) => {
    const n = norm(e.name);
    return n.split(" ")[0] === want || ` ${n} `.includes(` ${want} `) || ` ${want} `.includes(` ${n} `);
  });
  return loose.length === 1 ? loose[0] : undefined;
}

const SPELLING: [RegExp, string][] = [
  [/\bgray\b/g, "grey"],
  [/\bblonde\b/g, "blond"],
  [/\bcolor/g, "colour"],
];

/** Loose equality for facts: "grey" matches "storm-grey eyes", and US or UK spelling does not count as a difference. */
export function sameFact(a: string, b: string): boolean {
  const clean = (s: string) => SPELLING.reduce((acc, [re, to]) => acc.replace(re, to), norm(s));
  const x = clean(a);
  const y = clean(b);
  return x === y || (x.length > 0 && y.length > 0 && (x.includes(y) || y.includes(x)));
}

const NOTHING = new Set(["", "none", "nobody", "no one", "nowhere", "null", "n a"]);

function splitField(field: string, key: string): { field: string; key: string } {
  const m = /^([\w ]+?)[.\[]\s*([^\]]+?)\]?$/.exec(field.trim());
  return m ? { field: m[1]!.trim(), key: key || m[2]!.trim() } : { field: field.trim(), key };
}

const stem = (s: string) => norm(s).replace(/s$/, "");

/** Maps a key the model chose ("eye colour") onto one already recorded ("eyes"), so the same fact is not stored twice. */
function matchKey(existing: string[], raw: string): string {
  const want = norm(raw);
  if (existing.includes(want)) return want;
  return existing.find((k) => ` ${want} `.includes(` ${stem(k)}`) || ` ${norm(k)} `.includes(` ${stem(want)}`)) ?? want;
}

function valueAt(entities: EntityMap, entityId: string, field: string, def: FieldDef, key?: string): string {
  const v = entities.get(entityId)?.data[field];
  if (def.kind === "map" && key !== undefined) return (v as Record<string, string> | undefined)?.[key] ?? "";
  return displayValue(def, v, entities);
}

/** The key as a correction should show it: the recorded spelling for details, the name the model gave for people. */
const shownKey = (def: FieldDef, key: string | null | undefined, rawKey: string) => (def.kind !== "map" ? "" : def.keyRefType ? rawKey : (key ?? rawKey));

export function correctionText(c: Clash): string {
  const key = c.key ? ` (${c.key})` : "";
  return `${c.entityName}: ${c.field}${key} is "${c.known}", not "${c.stated}".`;
}

/** Checks everything the model proposed against the template and the record. Nothing reaches the event log without passing here. */
export function resolveExtraction(input: {
  raw: RawExtraction;
  world: World;
  template: Template;
  entities: EntityMap;
  userText: string;
  replyText: string;
}): ExtractionResult {
  const { raw, world, template } = input;
  const work: EntityMap = structuredClone(input.entities);
  const spoken = new Set(norm(`${input.userText} ${input.replyText}`).split(" "));
  const events: NewEvent[] = [];
  const clashes: Clash[] = [];
  const dropped: ExtractionResult["dropped"] = [];
  const drop = (item: unknown, reason: string) => void dropped.push({ item, reason });

  /** A quote counts as real when nearly all of its words occur in the exchange; an invented one means the model is working from memory. */
  const grounded = (quote: string) => {
    const words = norm(quote.replace(/^\s*(the\s+)?(narrator|player)[^:]{0,40}:/i, "")).split(" ").filter((w) => w.length > 2);
    return words.length >= 1 && words.filter((w) => spoken.has(w)).length / words.length >= 0.8;
  };

  const inText = (value: string) => {
    const words = norm(value).split(" ").filter((w) => w.length > 2);
    return words.length > 0 && words.filter((w) => spoken.has(w)).length / words.length >= 0.6;
  };

  /**
   * Rewriting a reply is slow and can throw away a better one, so it is kept for contradictions that are beyond doubt:
   * a named person, place or option that differs, or one confirmed without the model. A model's opinion that two
   * descriptions differ ("lean" against "tall and spare") only earns a reminder.
   */
  const addClash = (e: Entity, def: FieldDef, key: string, known: string, stated: string, evidence: string, certain = false) => {
    const sure = certain || def.kind === "ref" || def.kind === "enum" || def.kind === "flag";
    const policy = clashPolicy(def) === "regenerate" && !sure ? "remind" : clashPolicy(def);
    const field = def.label.toLowerCase();
    if (policy === "ignore" || !known || !stated || sameFact(known, stated)) return;
    if (!sure && norm(stated).split(" ").length > 4) return;
    const seen = clashes.find((c) => c.entityId === e.id && c.field === field && (c.key ?? "") === key);
    if (seen) {
      if (policy === "regenerate") Object.assign(seen, { policy, known, stated, evidence });
      return;
    }
    clashes.push({ entityId: e.id, entityName: e.name, field, key: key || undefined, known, stated, evidence, policy });
  };

  const push = (ev: NewEvent, status: "applied" | "pending") => {
    events.push({ ...ev, status });
    if (status === "applied") applyChange(work, world.id, ev.change, template);
  };

  /** Resolves the key of a map field to its stored form; null means the key is unusable. */
  const resolveKey = (entity: Entity, field: string, def: FieldDef, rawKey: string): string | null | undefined => {
    if (def.kind !== "map") return undefined;
    if (!rawKey) return null;
    if (def.keyRefType) {
      const target = findEntity(work, rawKey, def.keyRefType);
      return target && target.id !== entity.id ? target.id : null;
    }
    return matchKey(Object.keys((entity.data[field] as Record<string, string> | undefined) ?? {}), rawKey);
  };

  for (const c of raw.changes) {
    const op = String(c.op ?? "");
    const given = Number(c.confidence);
    const evidence = clip(String(c.evidence ?? "").trim(), 240);
    const confidence = (c.confidence !== undefined && Number.isFinite(given) ? Math.min(1, Math.max(0, given)) : 0.9) * (grounded(evidence) ? 1 : 0.5);
    const gate = (risk: "low" | "high") =>
      risk === "high" || confidence < world.settings.autoApplyThreshold ? "pending" : "applied";
    const base = { source: "extraction" as const, confidence, evidence };

    if (op === "create") {
      const type = String(c.entity_type ?? "");
      const name = clip(String(c.entity ?? "").trim(), 80);
      if (!template.types[type]?.discover) drop(c, "this kind of entry is added by hand only");
      else if (!name) drop(c, "no name");
      else if (findEntity(work, name)) drop(c, "already on record");
      else push({ ...base, risk: "low", change: { op: "create", entityId: newId(), type, name } }, gate("low"));
      continue;
    }

    const typeHint = template.types[String(c.entity_type)] ? String(c.entity_type) : undefined;
    const entity = findEntity(work, c.entity, typeHint) ?? findEntity(work, c.entity);
    if (!entity) {
      drop(c, "entity not on record");
      continue;
    }
    if (op === "delete") {
      push({ ...base, risk: "high", change: { op: "delete", entityId: entity.id } }, "pending");
      continue;
    }
    if (op !== "set" && op !== "add" && op !== "remove") {
      drop(c, "unknown op");
      continue;
    }

    const { field, key: rawKey } = splitField(String(c.field ?? ""), String(c.key ?? "").trim());
    const fields = template.types[entity.type]?.fields ?? {};
    const def = fields[field];
    const mode = def ? extractMode(def) : false;
    if (!def || mode === false) {
      drop(c, def ? "field is edited by hand only" : "unknown field");
      continue;
    }
    // Someone recorded as dead cannot change mood or walk into a room: the text has them acting, which is the clash.
    const inert = Object.entries(fields).find(([f, d]) => f !== field && d.inert?.includes(String(entity.data[f] ?? "")));
    if (inert) {
      addClash(entity, inert[1], "", String(entity.data[inert[0]]), "active in the scene", evidence, true);
      drop(c, `${entity.name} is ${String(entity.data[inert[0]])}`);
      continue;
    }
    const text = typeof c.value === "string" ? c.value.trim() : c.value == null ? "" : String(c.value);
    const risk = def.risk ?? "low";
    if (/\b(no change|unchanged|same as before|not stated|unknown)\b/i.test(text) || (def.kind === "text" && NOTHING.has(norm(text)))) {
      drop(c, "no change");
      continue;
    }
    // "mood: guarded, dry" when those are the recorded personality: the model is reading the record back, not the story.
    const flat = (v: unknown) => norm(Array.isArray(v) ? v.join(" ") : typeof v === "string" ? v : "");
    // "one page torn out" against "one page has been torn out", or a mood assembled from traits already listed.
    const mine = new Set(Object.values(entity.data).flatMap((v) => flat(v).split(" ")));
    const here = new Set(flat(entity.data[field]).split(" "));
    const said = norm(text).split(" ").filter(Boolean);
    const reworded = def.kind === "text" && said.length > 0 && said.every((w) => mine.has(w)) && said.some((w) => here.has(w));
    // A plot development is a short note in the record keeper's words, not a paragraph lifted from the narration.
    const lifted = def.kind !== "ref" && said.length > 15 && norm(input.replyText).includes(norm(text));
    if (lifted) {
      drop(c, "copied from the narration at length");
      continue;
    }
    const labelled = new RegExp(`^(${Object.keys(fields).join("|")})\\s*:`, "i").test(text);
    if (def.kind === "text" && (labelled || reworded || Object.entries(entity.data).some(([f, v]) => f !== field && flat(v) !== "" && flat(v) === norm(text)))) {
      drop(c, "copied from another part of the record");
      continue;
    }
    // An established fact is only taken from the story's own words: a detail the text never states is the model filling a gap.
    if (def.hard && !inText(text)) {
      drop(c, "detail is not in the text");
      continue;
    }

    const key = resolveKey(entity, field, def, rawKey);
    if (key === null) {
      drop(c, def.keyRefType ? "key does not name a known entity" : "keyed field needs a key");
      continue;
    }

    let value: FieldValue;
    if (def.kind === "ref" || (def.kind === "list" && def.refType)) {
      if (NOTHING.has(norm(text))) value = "";
      else {
        const target = findEntity(work, text, def.refType);
        if (!target) {
          drop(c, `"${text}" is not a known ${def.refType}`);
          continue;
        }
        value = target.id;
      }
    } else if (def.kind === "enum") {
      const option = (def.options ?? []).find((o) => o === norm(text));
      if (!option) {
        drop(c, "value is not one of the allowed options");
        continue;
      }
      value = option;
    } else if (def.kind === "flag") {
      const t = norm(text);
      if (!["true", "false", "yes", "no"].includes(t)) {
        drop(c, "flag needs true or false");
        continue;
      }
      value = t === "true" || t === "yes";
    } else value = op === "remove" && def.kind === "map" ? "" : clip(text, 300);

    const current = entity.data[field];
    if (def.kind === "list") {
      const list = Array.isArray(current) ? current : [];
      const entry = value as string;
      const has = def.refType ? list.includes(entry) : list.some((x) => norm(x) === norm(entry));
      if (!entry) drop(c, "empty list entry");
      else if (op === "remove" ? !has : has) drop(c, "no change");
      else {
        const stored = op === "remove" && !def.refType ? (list.find((x) => norm(x) === norm(entry)) ?? entry) : entry;
        push({ ...base, risk, change: { op: op === "remove" ? "remove" : "add", entityId: entity.id, field, value: stored } }, gate(risk));
      }
      continue;
    }
    if (op === "add" || (op === "remove" && def.kind !== "map")) {
      drop(c, `${op} does not apply to this field`);
      continue;
    }

    const known = valueAt(work, entity.id, field, def, key);
    const stated = def.kind === "ref" && typeof value === "string" && value ? (work.get(value)?.name ?? text) : String(value === true ? "yes" : value === false ? "no" : value);
    const unchanged = def.kind === "ref" || def.kind === "flag" ? (current ?? (def.kind === "ref" ? "" : undefined)) === value : norm(known) === norm(stated);
    if (unchanged) {
      drop(c, "no change");
      continue;
    }
    if (mode === "once" && known) {
      if (def.hard) addClash(entity, def, shownKey(def, key, rawKey), known, stated, evidence);
      else drop(c, "already recorded");
      continue;
    }
    if (asksHow(def) && known && claimsItWasAlreadySo(input.replyText, evidence)) {
      addClash(entity, def, "", known, stated, evidence, true);
      drop(c, "the text says this was already so");
      continue;
    }
    push({ ...base, risk, change: { op: "set", entityId: entity.id, field, key, value } }, gate(risk));
  }

  const scene = sceneOf(world, template, input.entities);
  const slips = [...colourSlips(input.replyText, template, scene.present, scene.player), ...sideSlips(input.replyText, template, scene.present, scene.player)];
  for (const c of [...raw.conflicts, ...slips]) {
    const entity = findEntity(work, c.entity);
    if (!entity) {
      drop(c, "conflict names an entity not on record");
      continue;
    }
    const split = splitField(String(c.field ?? ""), String(c.key ?? "").trim());
    const def = template.types[entity.type]?.fields[split.field];
    if (!def) {
      drop(c, "conflict names an unknown field");
      continue;
    }
    const stated = String(c.stated ?? "").trim();
    const evidence = clip(String(c.evidence ?? ""), 240);
    let rawKey = split.key;
    if (def.kind === "map" && !rawKey && !def.keyRefType) {
      // "green eyes" against a map of details: find which recorded detail the claim is about.
      const claim = ` ${norm(`${stated} ${evidence}`)} `;
      rawKey = Object.keys((entity.data[split.field] as Record<string, string> | undefined) ?? {}).find((k) => claim.includes(` ${stem(k)}`)) ?? "";
      if (!rawKey) {
        drop(c, "cannot tell which recorded detail this is about");
        continue;
      }
    }
    const key = resolveKey(entity, split.field, def, rawKey) ?? undefined;
    // Compare against the record as it stood before this exchange: a change reported above is not a conflict with itself.
    const before = valueAt(input.entities, entity.id, split.field, def, key);
    if (!before) drop(c, "nothing recorded to conflict with");
    else if (valueAt(work, entity.id, split.field, def, key) !== before) drop(c, "reported as a change instead");
    else addClash(entity, def, shownKey(def, key, rawKey), before, stated, evidence, slips.includes(c));
  }

  return { summary: raw.summary, events, clashes, dropped };
}

export async function runExtraction(input: {
  provider: Provider;
  model: string;
  world: World;
  template: Template;
  entities: EntityMap;
  userText: string;
  replyText: string;
  signal?: AbortSignal;
}): Promise<ExtractionResult & { raw: string; error?: string; ms: number }> {
  const started = performance.now();
  const { request, slots } = buildExtractionRequest(input);
  let raw = "";
  try {
    try {
      raw = await input.provider.chat(request, input.signal);
    } catch (err) {
      // Servers without structured output reject response_format; spell the shape out in the prompt and try once more.
      if (input.signal?.aborted || !/answered 4\d\d/.test(String(err))) throw err;
      const keys = slots.map((s) => `"${s.key}"`).join(", ");
      const plain = [...request.messages, { role: "user" as const, content: `Answer with one JSON object and nothing else. Its keys are exactly: ${keys}.` }];
      raw = await input.provider.chat({ ...request, messages: plain, response_format: undefined }, input.signal);
    }
    const resolved = resolveExtraction({ ...input, raw: parseExtraction(raw, slots) });
    return { ...resolved, raw, ms: Math.round(performance.now() - started) };
  } catch (err) {
    if (input.signal?.aborted) throw err;
    return {
      events: [],
      clashes: [],
      dropped: [],
      raw,
      error: err instanceof Error ? err.message : String(err),
      ms: Math.round(performance.now() - started),
    };
  }
}
