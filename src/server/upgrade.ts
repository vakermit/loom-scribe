import type { Change, Entity, FieldValue, Template, World } from "../shared/types.ts";
import { renderEntity } from "./context.ts";
import { type EntityMap, type NewEvent, isEmpty } from "./events.ts";
import type { Provider } from "./providers/types.ts";
import { estimateTokens } from "./util.ts";

/** What a character sheet made before these fields existed can be missing. */
export type GapField = "pronouns" | "wants" | "voice" | "secrets";

export interface Gap {
  entityId: string;
  name: string;
  missing: GapField[];
}

/** A single long secret gives the narrator nothing to hand over a piece at a time. A short one is fine as it is. */
const oneBlock = (v: FieldValue | undefined) =>
  Array.isArray(v) && v.length === 1 && (v[0]!.trim().split(/\s+/).length >= 30 || v[0]!.split(/(?<=[.!?])\s+/).filter((s) => s.trim()).length >= 3);

/**
 * Characters whose sheets lack what the narrator leans on: pronouns, a want, example lines, and a secret in more
 * than one piece. The player's own character only ever needs pronouns, since the narrator does not write them.
 */
export function gapsOf(world: World, template: Template, entities: EntityMap, alreadyDrafted: Set<string> = new Set()): Gap[] {
  const def = template.types.character;
  if (!def) return [];
  const out: Gap[] = [];
  for (const e of entities.values()) {
    if (e.type !== "character") continue;
    const open = (f: GapField) => Boolean(def.fields[f]) && !alreadyDrafted.has(`${e.id}:${f}`);
    const missing: GapField[] = [];
    if (open("pronouns") && isEmpty(e.data.pronouns)) missing.push("pronouns");
    if (e.id !== world.playerId) {
      if (open("wants") && isEmpty(e.data.wants)) missing.push("wants");
      if (open("voice") && isEmpty(e.data.voice)) missing.push("voice");
      if (open("secrets") && oneBlock(e.data.secrets)) missing.push("secrets");
    }
    if (missing.length > 0) out.push({ entityId: e.id, name: e.name, missing });
  }
  return out;
}

const ASKS: Record<GapField, { schema: object; ask: string }> = {
  pronouns: {
    schema: { type: "string", enum: ["he", "she", "they"] },
    ask: '"pronouns": he, she or they, as the sheet and the passages speak of this character.',
  },
  wants: {
    schema: { type: "string" },
    ask: '"wants": one sentence. What this character is after in the story, and what pulls against it.',
  },
  voice: {
    schema: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 4 },
    ask: '"voice": three short things this character might say aloud, in their own words and manner. The sort of thing they would say on an ordinary day, to show how they talk: nothing that touches a secret on the sheet or gives part of it away. Spoken words only: no quotation marks, no "she said", no actions.',
  },
  secrets: {
    schema: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 4 },
    ask: '"secrets": the secret on the sheet, split into two or three pieces in the order they would come out under pressure: the least damaging admission first, the heart of it last. Each piece is a plain statement of fact about NAME that begins with their name, the way the sheet is written. Never in their own voice, never "I". Add nothing the sheet does not say.',
  },
};

/** Passages from the story that name the character, newest first, to ground the draft in how they have been written. */
export function passagesAbout(name: string, replies: string[], maxTokens = 450): string[] {
  const first = name.split(/\s+/)[0] ?? name;
  const needle = new RegExp(`\\b(${[name, first].map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`);
  const out: string[] = [];
  let room = maxTokens;
  for (const reply of [...replies].reverse()) {
    for (const para of reply.split(/\n{2,}/).reverse()) {
      if (!needle.test(para)) continue;
      const tokens = estimateTokens(para);
      if (tokens > room) return out;
      out.push(para.trim());
      room -= tokens;
    }
  }
  return out;
}

const clean = (s: unknown) => String(s ?? "").trim().replace(/^["\u201c]+|["\u201d]+$/g, "").trim();

/** Turns one character's answer into changes, dropping anything empty or of the wrong shape. */
export function draftChanges(gap: Gap, answer: Record<string, unknown>): Change[] {
  const changes: Change[] = [];
  for (const field of gap.missing) {
    const v = answer[field];
    if (field === "pronouns") {
      const p = clean(v).toLowerCase();
      if (["he", "she", "they"].includes(p)) changes.push({ op: "set", entityId: gap.entityId, field, value: p });
    } else if (field === "wants") {
      const w = clean(v);
      if (w.length >= 8) changes.push({ op: "set", entityId: gap.entityId, field, value: w.slice(0, 400) });
    } else if (Array.isArray(v)) {
      const lines = v.map(clean).filter((l) => l.length >= 3).slice(0, 4).map((l) => l.slice(0, 300));
      // A secret written as the character's own confession would read to the narrator as something already said aloud.
      if (field === "secrets" && lines.some((l) => /\b(I|I'm|I've|I'd|my|me)\b/.test(l))) continue;
      if (lines.length >= 2) changes.push({ op: "set", entityId: gap.entityId, field, value: lines });
    }
  }
  return changes;
}

const parse = (raw: string): Record<string, unknown> => {
  const text = raw.replace(/<think>[\s\S]*?<\/think>/g, "");
  const body = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  const value = JSON.parse(body) as unknown;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The model did not answer with a JSON object");
  return value as Record<string, unknown>;
};

/**
 * Asks the model to fill each gap, one character at a time, and returns the answers as changes that wait for review.
 * Nothing is applied here: a drafted want or secret is the model's guess about someone else's story.
 */
export async function draftUpgrade(input: {
  provider: Provider;
  model: string;
  world: World;
  template: Template;
  entities: EntityMap;
  gaps: Gap[];
  /** Everything the narrator has written in this world, oldest first. */
  replies: string[];
  signal?: AbortSignal;
}): Promise<{ events: NewEvent[]; failed: string[] }> {
  const events: NewEvent[] = [];
  const failed: string[] = [];
  for (const gap of input.gaps) {
    const entity = input.entities.get(gap.entityId) as Entity;
    const passages = passagesAbout(entity.name, input.replies);
    const properties = Object.fromEntries(gap.missing.map((f) => [f, ASKS[f].schema]));
    const messages = [
      {
        role: "system" as const,
        content:
          "You complete character sheets for an ongoing story. Go by the sheet and the passages. Where they are silent, choose what fits them best and stays small: no new events, no new people. Answer with one JSON object and nothing else.",
      },
      {
        role: "user" as const,
        content: [
          input.world.premise ? `# Premise\n${input.world.premise}` : "",
          `# The sheet\n${renderEntity(entity, input.template, input.entities, "full", true)}`,
          passages.length > 0 ? `# Passages from the story that name ${entity.name}\n${passages.join("\n\n")}` : "",
          `# Fill in\n${gap.missing.map((f) => `- ${ASKS[f].ask.replace("NAME", entity.name)}`).join("\n")}`,
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
    ];
    const request = { model: input.model, messages, temperature: 0.4, max_tokens: 400 };
    try {
      let raw: string;
      try {
        raw = await input.provider.chat(
          {
            ...request,
            response_format: {
              type: "json_schema",
              json_schema: { name: "character_sheet", strict: true, schema: { type: "object", additionalProperties: false, required: gap.missing, properties } },
            },
          },
          input.signal,
        );
      } catch (err) {
        // Servers without structured output reject response_format: ask in plain words once.
        if (input.signal?.aborted || !/answered 4\d\d/.test(String(err))) throw err;
        raw = await input.provider.chat(request, input.signal);
      }
      const changes = draftChanges(gap, parse(raw));
      if (changes.length === 0) failed.push(entity.name);
      for (const change of changes) {
        events.push({ change, source: "draft", status: "pending", evidence: passages.length > 0 ? "Drafted from the sheet and the story so far." : "Drafted from the sheet." });
      }
    } catch (err) {
      if (input.signal?.aborted) throw err;
      failed.push(entity.name);
    }
  }
  return { events, failed };
}
