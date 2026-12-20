import type { Clash, Entity, FieldDef, FieldValue, Template, World } from "../shared/types.ts";
import { mentionedIn, renderEntity, sceneOf } from "./context.ts";
import { type EntityMap, type NewEvent, applyChange, displayValue } from "./events.ts";
import type { ChatRequest, Provider } from "./providers/types.ts";
import { clashPolicy, extractMode } from "./templates.ts";
import { clip, newId, norm } from "./util.ts";

interface RawChange {
  op?: string;
  entity?: string;
  entity_type?: string;
  field?: string;
  key?: string;
  value?: unknown;
  confidence?: unknown;
  evidence?: string;
}

interface RawConflict {
  entity?: string;
  field?: string;
  key?: string;
  stated?: string;
  evidence?: string;
}

export interface ExtractionResult {
  events: NewEvent[];
  clashes: Clash[];
  dropped: { item: unknown; reason: string }[];
}

const INSTRUCTIONS = `You keep the record for an ongoing story. Read the latest exchange and report two things as JSON.

"changes": facts the exchange clearly establishes that are new or different from the record. Report only what the text states outright. Do not guess, do not report what the record already says, and do not report passing feelings as lasting facts.
"conflicts": places where the exchange gets a recorded fact wrong, such as a different eye colour, a dead character acting, or an item somewhere the record says it is not.

Each change has:
- "op": "set" gives a field a value. "add" or "remove" changes one entry of a list field. "create" records a new named character, place or item that is missing from the record. "delete" is only for something destroyed for good.
- "entity": the name exactly as the record spells it. For "create", the new name.
- "entity_type": the kind of entity.
- "field": a field name from FIELDS. Use "" for create and delete.
- "key": only for fields marked [key], otherwise "".
- "value": the new value as short plain text. Where a field points at a character or place, give its name from the record.
- "confidence": 0 to 1.
- "evidence": a short exact quote from the exchange.

Each conflict has "entity", "field", "key", "stated" (what the exchange claims) and "evidence".

If nothing changed, answer {"changes": [], "conflicts": []}.`;

function describeField(name: string, def: FieldDef): string {
  const keyed = def.kind === "map" ? "[key]" : "";
  const kind =
    def.kind === "enum"
      ? (def.options ?? []).join(" | ")
      : def.kind === "ref"
        ? `name of a ${def.refType}`
        : def.kind === "flag"
          ? "true | false"
          : def.kind;
  const once = extractMode(def) === "once" ? "; fill only when the record has no value" : "";
  return `  ${name}${keyed} (${kind}): ${def.hint}${once}`;
}

export function buildExtractionRequest(input: {
  model: string;
  world: World;
  template: Template;
  entities: EntityMap;
  userText: string;
  replyText: string;
}): ChatRequest {
  const { world, template, entities, userText, replyText } = input;
  const types = Object.entries(template.types).filter(([, t]) =>
    Object.values(t.fields).some((f) => extractMode(f) !== false),
  );
  const fields = types
    .map(
      ([id, t]) =>
        `${id}:\n${Object.entries(t.fields)
          .filter(([, f]) => extractMode(f) !== false)
          .map(([name, f]) => describeField(name, f))
          .join("\n")}`,
    )
    .join("\n");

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

  const playerLabel = scene.player ? `Player (as ${scene.player.name})` : "Player";
  const str = { type: "string" };
  return {
    model: input.model,
    temperature: 0,
    max_tokens: 900,
    messages: [
      { role: "system", content: INSTRUCTIONS },
      {
        role: "user",
        content: `FIELDS\n${fields}\n\nRECORD\n${record || "(empty)"}\n\nEXCHANGE\n${playerLabel}: ${userText}\n\nNarrator: ${replyText}`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "story_record_update",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["changes", "conflicts"],
          properties: {
            changes: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                required: ["op", "entity", "entity_type", "field", "key", "value", "confidence", "evidence"],
                properties: {
                  op: { type: "string", enum: ["set", "add", "remove", "create", "delete"] },
                  entity: str,
                  entity_type: { type: "string", enum: types.map(([id]) => id) },
                  field: str,
                  key: str,
                  value: str,
                  confidence: { type: "number" },
                  evidence: str,
                },
              },
            },
            conflicts: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                required: ["entity", "field", "key", "stated", "evidence"],
                properties: { entity: str, field: str, key: str, stated: str, evidence: str },
              },
            },
          },
        },
      },
    },
  };
}

export function parseExtraction(raw: string): { changes: RawChange[]; conflicts: RawConflict[] } {
  const text = raw.replace(/<think>[\s\S]*?<\/think>/g, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("The extractor did not return JSON");
  const parsed = JSON.parse(text.slice(start, end + 1)) as { changes?: unknown; conflicts?: unknown };
  return {
    changes: Array.isArray(parsed.changes) ? (parsed.changes as RawChange[]) : [],
    conflicts: Array.isArray(parsed.conflicts) ? (parsed.conflicts as RawConflict[]) : [],
  };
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

export function correctionText(c: Clash): string {
  const key = c.key ? ` (${c.key})` : "";
  return `${c.entityName}: ${c.field}${key} is "${c.known}", not "${c.stated}".`;
}

/** Checks everything the model proposed against the template and the record. Nothing reaches the event log without passing here. */
export function resolveExtraction(input: {
  raw: { changes: RawChange[]; conflicts: RawConflict[] };
  world: World;
  template: Template;
  entities: EntityMap;
  userText: string;
  replyText: string;
}): ExtractionResult {
  const { raw, world, template } = input;
  const work: EntityMap = structuredClone(input.entities);
  const exchange = ` ${norm(`${input.userText} ${input.replyText}`)} `;
  const events: NewEvent[] = [];
  const clashes: Clash[] = [];
  const dropped: ExtractionResult["dropped"] = [];
  const drop = (item: unknown, reason: string) => void dropped.push({ item, reason });

  const addClash = (e: Entity, def: FieldDef, key: string, known: string, stated: string, evidence: string) => {
    const policy = clashPolicy(def);
    const field = def.label.toLowerCase();
    if (policy === "ignore" || !known || !stated || sameFact(known, stated)) return;
    if (clashes.some((c) => c.entityId === e.id && c.field === field && (c.key ?? "") === key)) return;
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
    const rawConfidence = Number(c.confidence);
    let confidence = Number.isFinite(rawConfidence) ? Math.min(1, Math.max(0, rawConfidence)) : 0.5;
    const evidence = clip(String(c.evidence ?? "").trim(), 240);
    const quoted = norm(evidence);
    // A quote that is not in the exchange means the model is working from memory, not the text.
    if (quoted.length < 4 || !exchange.includes(quoted)) confidence *= 0.5;
    const gate = (risk: "low" | "high") =>
      risk === "high" || confidence < world.settings.autoApplyThreshold ? "pending" : "applied";
    const base = { source: "extraction" as const, confidence, evidence };

    if (op === "create") {
      const type = String(c.entity_type ?? "");
      const name = clip(String(c.entity ?? "").trim(), 80);
      const typeDef = template.types[type];
      if (!typeDef || !Object.values(typeDef.fields).some((f) => extractMode(f) !== false)) drop(c, "unknown entity type");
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
    const def = template.types[entity.type]?.fields[field];
    const mode = def ? extractMode(def) : false;
    if (!def || mode === false) {
      drop(c, def ? "field is edited by hand only" : "unknown field");
      continue;
    }
    const text = typeof c.value === "string" ? c.value.trim() : c.value == null ? "" : String(c.value);
    const risk = def.risk ?? "low";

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
      if (def.hard) addClash(entity, def, rawKey, known, stated, evidence);
      else drop(c, "already recorded");
      continue;
    }
    push({ ...base, risk, change: { op: "set", entityId: entity.id, field, key, value } }, gate(risk));
  }

  for (const c of raw.conflicts) {
    const entity = findEntity(work, c.entity);
    if (!entity) {
      drop(c, "conflict names an entity not on record");
      continue;
    }
    const { field, key: rawKey } = splitField(String(c.field ?? ""), String(c.key ?? "").trim());
    const def = template.types[entity.type]?.fields[field];
    if (!def) {
      drop(c, "conflict names an unknown field");
      continue;
    }
    const key = resolveKey(entity, field, def, rawKey) ?? undefined;
    // Compare against the record as it stood before this exchange: a change reported above is not a conflict with itself.
    const before = valueAt(input.entities, entity.id, field, def, key);
    if (!before) drop(c, "nothing recorded to conflict with");
    else if (valueAt(work, entity.id, field, def, key) !== before) drop(c, "reported as a change instead");
    else addClash(entity, def, key === undefined ? "" : rawKey, before, String(c.stated ?? "").trim(), clip(String(c.evidence ?? ""), 240));
  }

  return { events, clashes, dropped };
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
  const req = buildExtractionRequest(input);
  let raw = "";
  try {
    try {
      raw = await input.provider.chat(req, input.signal);
    } catch (err) {
      // Servers without structured output reject response_format; the prompt alone still asks for JSON.
      if (input.signal?.aborted || !/answered 4\d\d/.test(String(err))) throw err;
      raw = await input.provider.chat({ ...req, response_format: undefined }, input.signal);
    }
    const resolved = resolveExtraction({ ...input, raw: parseExtraction(raw) });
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
