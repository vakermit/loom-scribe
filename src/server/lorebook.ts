import type { SeedSpec } from "./seed.ts";
import { HttpError, clip, norm } from "./util.ts";

/** A lorebook file turned into lore entries. */
export interface LorebookImport {
  /** The book's own name when the file gives one. */
  name: string;
  entities: SeedSpec[];
  /** Plain sentences telling the user what could not be carried over cleanly. */
  notes: string[];
}

export const MAX_LOREBOOK_ENTRIES = 300;
const MAX_TEXT = 1200;

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : undefined);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Keys come as a list, or in older files as one comma-separated line. */
const keysOf = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : []).map((k) => (typeof k === "string" ? k.trim() : "")).filter(Boolean);

/** SillyTavern lets a key be a pattern, written /like this/i. Those cannot be matched as words here. */
const isPattern = (key: string) => /^\/.+\/[a-z]*$/i.test(key);

/**
 * Reads a lorebook: a SillyTavern world-info file (entries keyed by number), a character book as V2 and V3 cards
 * carry it (a list of entries), or a NovelAI or Agnai export, which differ only in what the fields are called.
 * A character card is accepted too, for the book inside it.
 */
export function parseLorebook(bytes: Uint8Array, options?: { playerName?: string }): LorebookImport {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new HttpError(400, "The file is not UTF-8 JSON. A lorebook is a .json file exported from the World Info or Lorebook screen.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new HttpError(400, "The lorebook is not valid JSON.");
  }
  const top = obj(parsed);
  if (!top) throw new HttpError(400, "The lorebook is not a JSON object.");
  const book = obj(obj(top.data)?.character_book) ?? obj(top.character_book) ?? top;
  const list = Array.isArray(book.entries) ? book.entries : obj(book.entries) ? Object.values(book.entries as Raw) : undefined;
  if (!list) throw new HttpError(400, "This file has no lore entries. A lorebook keeps them under \"entries\".");

  const player = options?.playerName?.trim() || "{{user}}";
  const leftover = new Set<string>();
  const fill = (v: unknown) =>
    str(v)
      .replace(/\{\{\s*(\/\/|comment:)[\s\S]*?\}\}/gi, "")
      .replace(/\{\{\s*user\s*\}\}|<user>/gi, player)
      .replace(/\{\{\s*([a-z_]+)[^}]*\}\}/gi, (whole, macro: string) => (leftover.add(macro.toLowerCase()), whole))
      .trim();

  const notes: string[] = [];
  const entities: SeedSpec[] = [];
  const skipped = { disabled: 0, empty: 0, keys: 0, patterns: 0 };
  let always = 0;
  let cut = 0;
  let secondary = 0;
  let over = 0;
  const used = new Set<string>();
  for (const raw of list) {
    const e = obj(raw) ?? {};
    if (e.disable === true || e.enabled === false) {
      skipped.disabled++;
      continue;
    }
    const content = fill(e.content ?? e.text ?? e.entry);
    if (!content) {
      skipped.empty++;
      continue;
    }
    const given = [...new Set(keysOf(e.key ?? e.keys ?? e.keywords).map(fill).filter(Boolean))];
    const words = given.filter((k) => !isPattern(k) && e.use_regex !== true).map((k) => clip(k, 60));
    const constant = e.constant === true || e.forceActivation === true;
    if (words.length === 0 && !constant) {
      if (given.length > 0) skipped.patterns++;
      else skipped.keys++;
      continue;
    }
    if (entities.length >= MAX_LOREBOOK_ENTRIES) {
      over++;
      continue;
    }
    if (keysOf(e.keysecondary ?? e.secondary_keys).length > 0 && e.selective !== false) secondary++;
    const base = clip(fill(e.comment) || fill(e.name) || fill(e.displayName) || words[0] || "Lore", 60);
    let entryName = base;
    for (let n = 2; used.has(norm(entryName)); n++) entryName = `${base} (${n})`;
    used.add(norm(entryName));
    if (content.length > MAX_TEXT) cut++;
    if (constant) always++;
    entities.push({ type: "lore", name: entryName, data: { text: clip(content, MAX_TEXT), keywords: words.slice(0, 12), ...(constant ? { always: true } : {}) } });
  }

  const reasons = [
    skipped.disabled && `${skipped.disabled} disabled`,
    skipped.empty && `${skipped.empty} with no content`,
    skipped.keys && `${skipped.keys} with no keys`,
    skipped.patterns && `${skipped.patterns} whose keys are patterns, not words`,
  ].filter(Boolean);
  if (reasons.length) notes.push(`Some entries were skipped: ${reasons.join(", ")}.`);
  if (over) notes.push(`Only the first ${MAX_LOREBOOK_ENTRIES} usable entries were imported; ${over} more were left out.`);
  if (cut) notes.push(`${cut} ${cut === 1 ? "entry was" : "entries were"} cut to ${MAX_TEXT} characters.`);
  if (always) notes.push(`${always} always-on ${always === 1 ? "entry is" : "entries are"} marked Always in view, so the narrator is shown ${always === 1 ? "it" : "them"} every turn. That room comes out of the world's budget for the record: untick it on entries that only matter now and then.`);
  if (secondary) notes.push(`${secondary} ${secondary === 1 ? "entry needs" : "entries need"} a second keyword as well in the original. Here the first keywords alone bring ${secondary === 1 ? "it" : "them"} in.`);
  if (leftover.size) notes.push(`Some placeholders were left as written because they have no meaning here: ${[...leftover].map((m) => `{{${m}}}`).join(", ")}. Edit them out of the entries if they matter.`);
  return { name: clip(str(book.name) || str(top.name), 80), entities, notes };
}
