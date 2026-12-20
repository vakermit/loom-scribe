import type { EntityTypeDef, FieldDef, Template } from "../shared/types.ts";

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

export const TEMPLATES: Record<string, Template> = {
  "full-rpg": {
    id: "full-rpg",
    name: "Full RPG",
    description: "Characters, locations, items and plot threads. Who is where and who holds what is tracked.",
    presence: { mode: "location" },
    types: { character: character("location"), location, item, plot_thread: plotThread, lore },
  },
  "characters-narrative": {
    id: "characters-narrative",
    name: "Characters + Narrative",
    description: "Deep character sheets and plot threads, with no map or inventory to maintain.",
    presence: { mode: "flag", field: "in_scene" },
    types: { character: character("flag"), plot_thread: plotThread, lore },
  },
};

export function getTemplate(id: string): Template {
  const t = TEMPLATES[id];
  if (!t) throw new Error(`Unknown template: ${id}`);
  return t;
}

export function clashPolicy(def: FieldDef) {
  return def.clash ?? (def.hard ? "regenerate" : "remind");
}

export function extractMode(def: FieldDef): boolean | "once" {
  if (def.hard) return "once";
  return def.extract ?? true;
}
