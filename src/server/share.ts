import type { World, WorldSettings } from "../shared/types.ts";
import type { DB } from "./db.ts";
import { DEFAULT_WORLD_SETTINGS, createWorld, getWorld } from "./store.ts";
import { getTemplate } from "./templates.ts";
import { HttpError, clip } from "./util.ts";

/**
 * A world's setup without its story, as a file to hand to somebody else: which kinds of entry it keeps (the built-in
 * set it started from and the kinds made for it), how it is written, and how it is tuned.
 *
 * Nothing of the story goes in: no entries, no messages, no log, no premise, no openings, no pins. A template made
 * from a private world gives nothing of it away but the names of its kinds of entry and its writing style, which the
 * person sharing can read in the file before sending it.
 */
export interface TemplateFile {
  format: "loom-scribe-template";
  version: 1;
  name: string;
  /** The built-in set of entry kinds this starts from. */
  templateId: string;
  style: string;
  /** The world's settings, the kinds of entry made for it among them. */
  settings: Partial<WorldSettings>;
}

/** Settings that belong to one story and not to the setup. */
const STORY_ONLY = new Set<keyof WorldSettings>(["openings", "pinned", "models"]);

export function exportTemplate(world: World): TemplateFile {
  const settings: Record<string, unknown> = {};
  for (const key of Object.keys(DEFAULT_WORLD_SETTINGS) as (keyof WorldSettings)[]) {
    if (!STORY_ONLY.has(key)) settings[key] = world.settings[key];
  }
  return { format: "loom-scribe-template", version: 1, name: world.name, templateId: world.templateId, style: world.style, settings: settings as Partial<WorldSettings> };
}

/** Makes a new, empty world set up as the file says. Returns it; the caller gives it its clock and first session. */
export function worldFromTemplate(db: DB, input: unknown, name?: string): World {
  const file = input as Partial<TemplateFile> | null;
  if (!file || typeof file !== "object" || file.format !== "loom-scribe-template" || file.version !== 1) {
    throw new HttpError(400, "Not a Loom Scribe template file");
  }
  if (typeof file.templateId !== "string") throw new HttpError(400, "This template file does not say which kinds of entry it starts from");
  getTemplate(file.templateId);
  const given = file.settings && typeof file.settings === "object" && !Array.isArray(file.settings) ? (file.settings as Record<string, unknown>) : {};
  // Only settings this version knows, and only where the value is of the kind expected. Anything else in the file is dropped.
  const settings: Record<string, unknown> = {};
  for (const key of Object.keys(DEFAULT_WORLD_SETTINGS) as (keyof WorldSettings)[]) {
    if (STORY_ONLY.has(key) || !(key in given)) continue;
    const expected = DEFAULT_WORLD_SETTINGS[key];
    const value = given[key];
    const sameKind = typeof value === typeof expected && Array.isArray(value) === Array.isArray(expected) && value !== null;
    if (sameKind) settings[key] = value;
  }
  const world = createWorld(db, {
    name: clip((name ?? "").trim() || String(file.name ?? "").trim() || "New world", 80),
    templateId: file.templateId,
    style: typeof file.style === "string" && file.style.trim() ? clip(file.style, 4000) : undefined,
    settings: settings as Partial<WorldSettings>,
  });
  // Reading it back checks the kinds of entry the file brought, as every world's are checked.
  return getWorld(db, world.id);
}
