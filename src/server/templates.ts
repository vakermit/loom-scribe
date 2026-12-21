import type { EntityTypeDef, FieldDef, Template } from "../shared/types.ts";
import { HttpError } from "./util.ts";

const character = (presence: "location" | "flag"): EntityTypeDef => {
  const where: Record<string, FieldDef> =
    presence === "location"
      ? {
          location: {
            kind: "ref",
            refType: "location",
            label: "Location",
            hint: "Where they are right now (name of a known location)",
          },
        }
      : {
          in_scene: {
            kind: "flag",
            label: "In scene",
            hint: "true while they are present in the current scene, false once they leave",
          },
        };
  return {
    label: "Character",
    plural: "Characters",
    discover: true,
    brief: ["description", "status", "mood"],
    fields: {
      description: {
        kind: "text",
        label: "Description",
        hint: "One or two sentences on who they are",
        extract: "once",
        clash: "ignore",
      },
      pronouns: {
        kind: "text",
        label: "Pronouns",
        hint: "he, she or they. Used to tell whose line a bare \"he said\" is",
        extract: false,
      },
      appearance: {
        kind: "map",
        label: "Appearance",
        hint: "Permanent physical details keyed by part: eyes, hair, build, height, age, skin, marks",
        keys: ["eyes", "hair", "build", "height", "age", "skin", "marks"],
        hard: true,
      },
      outfit: { kind: "text", label: "Outfit", hint: "What they are wearing now", clash: "ignore" },
      personality: {
        kind: "list",
        label: "Personality",
        hint: "Lasting traits",
        extract: false,
      },
      speech: {
        kind: "text",
        label: "Speech",
        hint: "How they talk: vocabulary, rhythm, verbal habits",
        extract: false,
      },
      voice: {
        kind: "list",
        label: "Example lines",
        hint: "Two to five things they might say, in their own words. The narrator copies the manner, not the lines",
        // No present-tense verbs here either: see the note on secrets below.
        narratorNote: "samples of the voice, for its rhythm and choice of words. Not said in the story, and never to be reused word for word",
        extract: false,
        lines: true,
        narratorOnly: true,
      },
      mood: { kind: "text", label: "Mood", hint: "Current emotional state, a few words", clash: "ignore" },
      wants: {
        kind: "text",
        label: "Wants",
        hint: "What they are after in the story, and what pulls against it",
        extract: false,
      },
      status: {
        kind: "enum",
        options: ["alive", "unconscious", "missing", "dead"],
        label: "Status",
        hint: "alive, unconscious, missing or dead",
        risk: "high",
        clash: "regenerate",
        inert: ["dead"],
      },
      ...where,
      relationships: {
        kind: "map",
        keyRefType: "character",
        label: "Relationships",
        hint: "How they currently regard another character, keyed by that character's name",
        clash: "ignore",
      },
      secrets: {
        kind: "list",
        label: "Secrets",
        hint: "Things they know and hide from others",
        // No present-tense verbs: the narrator tends to write in the tense it is addressed in.
        narratorNote:
          "hidden. To be denied or dodged at first, then given up one piece at a time, in the order written here, each time the character was pressed again or caught in a lie",
        readerNote: "hidden: they do not say this aloud or admit it unless the story forces it out of them",
        extract: false,
        less: "admitted",
      },
      admitted: {
        kind: "list",
        label: "Admitted",
        hint: "Secrets they have already told someone in the story. Filled in as the story goes, when they say one aloud; take a line out to make it hidden again",
        // No present-tense verbs: see the note on secrets.
        narratorNote: "said aloud earlier in this story, and known to whoever heard it. Never denied again or taken back; further questions about it got straight answers",
        readerNote: "already said aloud earlier in the story",
        extract: false,
      },
    },
  };
};

const plotThread: EntityTypeDef = {
  label: "Plot thread",
  plural: "Plot threads",
  brief: ["summary", "status"],
  fields: {
    summary: { kind: "text", label: "Summary", hint: "What this thread is about", extract: "once", clash: "ignore" },
    status: {
      kind: "enum",
      options: ["active", "foreshadowed", "resolved"],
      label: "Status",
      hint: "active, foreshadowed or resolved",
    },
    developments: {
      kind: "list",
      label: "Developments",
      hint: "One short note when the exchange reveals something new about this thread",
    },
  },
};

const lore: EntityTypeDef = {
  label: "Lore",
  plural: "Lore",
  brief: ["text"],
  fields: {
    text: { kind: "text", label: "Text", hint: "Background the narrator should know", extract: false },
    keywords: {
      kind: "list",
      label: "Keywords",
      hint: "Words that bring this entry into context when they appear in the story",
      extract: false,
    },
    always: {
      kind: "flag",
      label: "Always in view",
      hint: "Shown to the narrator every turn, not only when a keyword comes up. For the rules of the world; each one takes room from everything else",
      extract: false,
      unseen: true,
    },
  },
};

const location: EntityTypeDef = {
  label: "Location",
  plural: "Locations",
  discover: true,
  brief: ["description", "state"],
  fields: {
    description: {
      kind: "text",
      label: "Description",
      hint: "What the place is like",
      extract: "once",
      clash: "ignore",
    },
    state: {
      kind: "text",
      label: "Current state",
      hint: "Temporary condition of the place itself, not who is in it: dark, flooded, on fire",
      clash: "ignore",
    },
    exits: {
      kind: "list",
      refType: "location",
      label: "Exits",
      hint: "Locations directly reachable from here",
      extract: false,
    },
  },
};

const item: EntityTypeDef = {
  label: "Item",
  plural: "Items",
  discover: true,
  brief: ["description", "state", "holder", "location"],
  fields: {
    description: {
      kind: "text",
      label: "Description",
      hint: "What it is",
      extract: "once",
      clash: "ignore",
    },
    state: { kind: "text", label: "State", hint: "Physical condition, not where it is: broken, lit, locked, empty", clash: "ignore" },
    holder: {
      kind: "ref",
      refType: "character",
      label: "Held by",
      hint: "Character carrying it (empty if nobody)",
      clears: ["location"],
      clash: "regenerate",
    },
    location: {
      kind: "ref",
      refType: "location",
      label: "Lying at",
      hint: "Location where it sits (empty while someone carries it)",
      clears: ["holder"],
      clash: "regenerate",
    },
  },
};

export const TIMES_OF_DAY = ["dawn", "morning", "noon", "afternoon", "evening", "night"];

/**
 * When it is. A world has one entry of this type, which the narrator is always shown, so the sun does not set twice.
 * There is no number kind, so the day is text: "Day 3" by default, or a weekday or a date if the world's owner prefers.
 */
const clock: EntityTypeDef = {
  label: "Time",
  plural: "Time",
  always: true,
  brief: ["day", "time_of_day"],
  fields: {
    day: {
      kind: "text",
      label: "Day",
      hint: 'Which day of the story it is: "Day 2", or a weekday or a date. A counted day moves on by itself when a night passes',
      // Kept by a question of its own (clock.ts), not by the reader's checklist.
      extract: false,
      ownQuestion: true,
      clash: "ignore",
    },
    time_of_day: {
      kind: "enum",
      options: TIMES_OF_DAY,
      label: "Time of day",
      hint: "The part of the day it is now",
      extract: false,
      ownQuestion: true,
      clash: "ignore",
    },
  },
};

/** The entry a new world starts with. */
export const CLOCK_SEED = { type: "clock", name: "Now", data: { day: "Day 1" } };

export const TEMPLATES: Record<string, Template> = {
  "full-rpg": {
    id: "full-rpg",
    name: "Full RPG",
    description: "Characters, locations, items and plot threads. Who is where and who holds what is tracked.",
    presence: { mode: "location" },
    types: { character: character("location"), location, item, plot_thread: plotThread, lore, clock },
  },
  "characters-narrative": {
    id: "characters-narrative",
    name: "Characters + Narrative",
    description: "Deep character sheets and plot threads, with no map or inventory to maintain.",
    presence: { mode: "flag", field: "in_scene" },
    types: { character: character("flag"), plot_thread: plotThread, lore, clock },
  },
};

export function getTemplate(id: string): Template {
  const t = TEMPLATES[id];
  if (!t) throw new Error(`Unknown template: ${id}`);
  return t;
}

export const MAX_CUSTOM_TYPES = 8;
const MAX_CUSTOM_FIELDS = 12;
/**
 * Words a custom type's id may not be. The reader's checklist names its lists "<type>_<field>" and "new_<type>", so an
 * id that is the first word of a built-in one ("plot" beside "plot_thread") could name two lists the same.
 */
const RESERVED_IDS = new Set(["new", "contradictions", "summary", "name", "plot", "thread"]);

const slug = (text: string, join: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .join(join);

const short = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/**
 * Checks what a world's owner entered for a type of their own and builds the type from it.
 * The id comes from the label with no separator ("Secret society" is `secretsociety`), field keys from theirs.
 */
/** Built-in types an entry cannot link to: the reader is never shown them, so it could not tell which entry a story means. */
const NOT_LINKABLE = new Set(["lore", "clock"]);

/** The types a field of a world's own type can link to, beside the type itself. */
export function linkableTypes(templateId: string, custom: Record<string, EntityTypeDef> = {}): { id: string; label: string }[] {
  const base = getTemplate(templateId).types;
  return [
    ...Object.entries(base).filter(([id]) => !NOT_LINKABLE.has(id)),
    ...Object.entries(custom).filter(([id]) => !base[id]),
  ].map(([id, def]) => ({ id, label: def.label }));
}

export function customType(
  input: unknown,
  templateId: string,
  /** The world's other types of its own that a link may point at, and the id this type is stored under when it has one already. */
  world: { known?: Iterable<string>; selfId?: string } = {},
): { id: string; def: EntityTypeDef } {
  const fail = (message: string): never => {
    throw new HttpError(400, message);
  };
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const label = short(raw.label, 40);
  const id = slug(label, "");
  if (!label || !id) fail("A type needs a name with at least one letter or digit.");
  if (RESERVED_IDS.has(id) || getTemplate(templateId).types[id]) fail(`"${label}" is already the name of a built-in type or is reserved. Choose another name.`);
  const rawFields = Array.isArray(raw.fields) ? raw.fields : [];
  if (rawFields.length === 0) fail("A type needs at least one field.");
  if (rawFields.length > MAX_CUSTOM_FIELDS) fail(`A type can have at most ${MAX_CUSTOM_FIELDS} fields.`);
  const fields: Record<string, FieldDef> = {};
  for (const entry of rawFields) {
    const f = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const fieldLabel = short(f.label, 40);
    const key = slug(fieldLabel, "_");
    if (!key) fail("Every field needs a name with at least one letter or digit.");
    if (key === "name") fail('A field cannot be called "Name": every entity has a name already.');
    if (fields[key]) fail(`Two fields are both called "${fieldLabel}".`);
    const kind =
      f.kind === "list" || f.kind === "enum" || f.kind === "ref" ? f.kind : f.kind === "text" || f.kind === undefined ? "text" : fail(`"${String(f.kind)}" is not a kind of field. Use text, list, enum or ref.`);
    const def: FieldDef = { kind, label: fieldLabel, hint: short(f.hint, 200), extract: f.track !== false };
    if (f.hard === true) def.hard = true;
    if (kind === "ref" || (kind === "list" && f.refType !== undefined && f.refType !== "")) {
      const wanted = f.refType === "self" || f.refType === id ? (world.selfId ?? id) : String(f.refType ?? "");
      const builtIn = getTemplate(templateId).types[wanted] && !NOT_LINKABLE.has(wanted);
      if (!wanted) fail(`The field "${fieldLabel}" needs a type to link to.`);
      if (!builtIn && wanted !== (world.selfId ?? id) && ![...(world.known ?? [])].includes(wanted)) fail(`The field "${fieldLabel}" links to a type this world does not have.`);
      def.refType = wanted;
    }
    if (kind === "enum") {
      const options = [...new Set((Array.isArray(f.options) ? f.options : []).map((o) => short(o, 40)).filter(Boolean))];
      if (options.length < 2 || options.length > 12) fail(`The field "${fieldLabel}" needs between 2 and 12 options.`);
      def.options = options;
    }
    fields[key] = def;
  }
  return {
    id,
    def: {
      label,
      plural: short(raw.plural, 40) || `${label}s`,
      fields,
      brief: Object.keys(fields).slice(0, 2),
      discover: raw.discover === true,
      always: raw.always === true,
      custom: true,
    },
  };
}

/** A type as its owner would enter it again, so a stored type can be put back through the same checks. */
const asInput = (def: EntityTypeDef) => ({
  label: def.label,
  plural: def.plural,
  always: def.always,
  discover: def.discover,
  fields: Object.values(def.fields ?? {}).map((f) => ({ label: f.label, kind: f.kind, options: f.options, hint: f.hint, track: f.extract !== false, refType: f.refType, hard: f.hard })),
});

/** Stored custom types, each put through the checks again. One that no longer passes is left out, never trusted. */
export function cleanCustomTypes(stored: unknown, templateId: string): Record<string, EntityTypeDef> {
  const out: Record<string, EntityTypeDef> = {};
  if (!stored || typeof stored !== "object" || Array.isArray(stored) || !TEMPLATES[templateId]) return out;
  const entries = Object.entries(stored as Record<string, EntityTypeDef>).slice(0, MAX_CUSTOM_TYPES);
  const ids = entries.map(([id]) => id);
  for (const [id, def] of entries) {
    try {
      // The id is kept as stored: a type that was renamed still answers to the id its entries were made under.
      if (!/^[a-z0-9]{1,40}$/.test(id) || RESERVED_IDS.has(id) || TEMPLATES[templateId]!.types[id]) continue;
      out[id] = customType(asInput(def), templateId, { known: ids, selfId: id }).def;
    } catch {
      // Not a type this version can use.
    }
  }
  // A link to a type that did not come through is hidden with it, and a type left with no fields goes too.
  for (let changed = true; changed; ) {
    changed = false;
    for (const [id, def] of Object.entries(out)) {
      const kept = Object.entries(def.fields).filter(([, f]) => !f.refType || TEMPLATES[templateId]!.types[f.refType] || out[f.refType]);
      if (kept.length === Object.keys(def.fields).length) continue;
      changed = true;
      if (kept.length === 0) delete out[id];
      else out[id] = { ...def, fields: Object.fromEntries(kept), brief: kept.slice(0, 2).map(([k]) => k) };
    }
  }
  return out;
}

/** A world's template with the world's own types added after the built-in ones. */
export function templateOf(world: { templateId: string; settings: { customTypes?: Record<string, EntityTypeDef> } }): Template {
  const base = getTemplate(world.templateId);
  const custom = world.settings.customTypes ?? {};
  if (Object.keys(custom).length === 0) return base;
  return { ...base, types: { ...base.types, ...Object.fromEntries(Object.entries(custom).filter(([id]) => !base.types[id])) } };
}

export function clashPolicy(def: FieldDef) {
  return def.clash ?? (def.hard ? "regenerate" : "remind");
}

export function extractMode(def: FieldDef): boolean | "once" {
  if (def.hard) return "once";
  return def.extract ?? true;
}
