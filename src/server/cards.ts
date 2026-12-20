import { MAX_VOICE_LINES } from "./context.ts";
import type { FieldValue } from "../shared/types.ts";
import type { SeedSpec } from "./seed.ts";
import { clip, HttpError, norm } from "./util.ts";

/** A SillyTavern / TavernAI character card turned into seed specs. */
export interface CardImport {
  /** The character's name. */
  name: string;
  /** One character SeedSpec first, then one lore SeedSpec per usable character-book entry. */
  entities: SeedSpec[];
  /** The card's opening message, with placeholders filled in. Empty string when the card has none. */
  greeting: string;
  /** Every opening the card offers: its first message, then its alternate greetings. */
  greetings: string[];
  /** The card's scenario text, offered to the user as a world premise. Empty string when absent. */
  scenario: string;
  /** Plain sentences telling the user what could not be carried over cleanly. */
  notes: string[];
}

const MAX_BYTES = 10 * 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

type Card = Record<string, unknown>;

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Reads the tEXt chunks of a PNG by hand, stopping safely at any malformed length. */
function pngText(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const latin1 = new TextDecoder("latin1");
  const found = new Map<string, string>();
  let pos = 8;
  while (pos + 12 <= bytes.length) {
    const length = view.getUint32(pos);
    const type = latin1.decode(bytes.subarray(pos + 4, pos + 8));
    const start = pos + 8;
    if (length > bytes.length - start - 4) break;
    if (type === "tEXt") {
      const data = bytes.subarray(start, start + length);
      const zero = data.indexOf(0);
      if (zero > 0) found.set(latin1.decode(data.subarray(0, zero)).toLowerCase(), latin1.decode(data.subarray(zero + 1)));
    }
    if (type === "IEND") break;
    pos = start + length + 4;
  }
  return found;
}

function decodeBase64(text: string): string {
  const clean = text.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) throw new HttpError(400, "The card data in this image is not valid base64.");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(clean, "base64"));
  } catch {
    throw new HttpError(400, "The card data in this image is not valid UTF-8 text.");
  }
}

function readJson(bytes: Uint8Array): Card {
  let text: string;
  if (PNG_SIGNATURE.every((b, i) => bytes[i] === b)) {
    const chunks = pngText(bytes);
    const encoded = chunks.get("ccv3") ?? chunks.get("chara");
    if (encoded === undefined) throw new HttpError(400, "This image does not contain a character card.");
    text = decodeBase64(encoded);
  } else {
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new HttpError(400, "The file is neither a PNG card nor UTF-8 JSON. Cards packed as .charx archives are not supported; export the card as PNG or JSON.");
    }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new HttpError(400, "The card is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new HttpError(400, "The card is not a JSON object.");
  const card = parsed as Card;
  // V2 and V3 keep the fields under `data`; V1 is flat.
  const data = card.data;
  const flat = data && typeof data === "object" && !Array.isArray(data) ? (data as Card) : card;
  // The older TavernAI and Pygmalion exports name the same fields differently.
  const legacy: Record<string, string> = { char_name: "name", char_persona: "description", world_scenario: "scenario", char_greeting: "first_mes", example_dialogue: "mes_example" };
  for (const [old, now] of Object.entries(legacy)) if (!str(flat[now]) && str(flat[old])) flat[now] = flat[old];
  return flat;
}

/**
 * What a character says in a card's example dialogue, which is written as "Name: line" turns. A turn runs until the
 * next line that opens with a speaker. Stage directions between asterisks are dropped, since they are not speech.
 */
export function ownLines(examples: string, names: string[]): string[] {
  const mine = new Set(names.map((n) => n.toLowerCase()));
  const out: string[] = [];
  let current: string[] | null = null;
  const close = () => {
    const line = (current ?? []).join(" ").replace(/\*[^*]*\*/g, " ").replace(/["\u201c\u201d]/g, "").replace(/\s+/g, " ").trim();
    if (line.length >= 3 && !out.includes(line)) out.push(line);
    current = null;
  };
  for (const raw of examples.split("\n")) {
    const turn = raw.match(/^\s*([^:\n]{1,60}):\s*(.*)$/);
    if (turn) {
      if (current) close();
      if (mine.has(turn[1]!.trim().toLowerCase())) current = [turn[2]!];
    } else if (current) current.push(raw);
  }
  if (current) close();
  return out;
}

/** Turns a character card (JSON or PNG, V1 to V3) into seed specs for one character and its lore. */
export function parseCard(bytes: Uint8Array, options?: { playerName?: string }): CardImport {
  if (bytes.length === 0) throw new HttpError(400, "The card file is empty.");
  if (bytes.length > MAX_BYTES) throw new HttpError(400, "The card file is larger than 10 MiB.");
  const card = readJson(bytes);

  const name = clip(str(card.name), 120);
  if (!name) throw new HttpError(400, "The card has no character name.");
  const player = options?.playerName?.trim() || "the player";
  // A V3 card may give a nickname, which is what {{char}} stands for when it is there.
  const called = clip(str(card.nickname), 120) || name;
  const leftover = new Set<string>();
  const fill = (v: unknown) =>
    str(v)
      .replace(/\{\{\s*(\/\/|comment:)[\s\S]*?\}\}/gi, "")
      .replace(/\{\{\s*char\s*\}\}|<bot>/gi, called)
      .replace(/\{\{\s*user\s*\}\}|<user>/gi, player)
      .replace(/\{\{\s*([a-z_]+)[^}]*\}\}/gi, (whole, macro: string) => (leftover.add(macro.toLowerCase()), whole))
      .trim();
  const notes: string[] = [];

  const data: Record<string, FieldValue> = { status: "alive" };
  const personality = fill(card.personality);
  const pieces = personality
    .split(/[,;]/)
    .map((p) => p.trim())
    .filter(Boolean);
  const isTraitList = pieces.length > 0 && pieces.length <= 12 && pieces.every((p) => p.length < 40) && !/\n/.test(personality);
  if (isTraitList) data.personality = [...new Set(pieces)];

  const full = [fill(card.description), isTraitList ? "" : personality].filter(Boolean).join("\n\n");
  if (full) {
    data.description = clip(full, 1500);
    if (full.length > 1500) notes.push(`The description was cut from ${full.length} to 1500 characters.`);
  }

  const examples = fill(card.mes_example)
    .replace(/<START>/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (examples) {
    // The character's own turns in the example become example lines. Dialogue written some other way is kept whole.
    const own = ownLines(examples, [name, called]);
    if (own.length > 0) {
      data.voice = own.slice(0, MAX_VOICE_LINES).map((l) => clip(l, 240));
      if (own.length > MAX_VOICE_LINES) notes.push(`${MAX_VOICE_LINES} of the card's ${own.length} example lines were kept.`);
    } else {
      data.speech = `Example lines: ${clip(examples, 600)}`;
      if (examples.length > 600) notes.push(`The example dialogue was cut from ${examples.length} to 600 characters.`);
    }
  }

  const entities: SeedSpec[] = [{ type: "character", name, data }];

  const book = card.character_book as { entries?: unknown } | undefined;
  const entries = Array.isArray(book?.entries) ? book.entries : [];
  const skipped = { disabled: 0, empty: 0, keys: 0, regex: 0 };
  let constant = 0;
  const used = new Set<string>();
  for (const raw of entries) {
    const e = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    if (e.enabled === false) {
      skipped.disabled++;
      continue;
    }
    const content = fill(e.content);
    if (!content) {
      skipped.empty++;
      continue;
    }
    let keys = Array.isArray(e.keys) ? [...new Set(e.keys.map(fill).filter(Boolean))].slice(0, 12) : [];
    if (e.use_regex === true && keys.length > 0) {
      skipped.regex++;
      continue;
    }
    // An always-on entry has no keys by design. Here it is tied to the character: it shows whenever they are named.
    if (keys.length === 0 && e.constant === true) {
      keys = [...new Set([name, called])];
      constant++;
    }
    if (keys.length === 0) {
      skipped.keys++;
      continue;
    }
    const base = clip(fill(e.name) || fill(e.comment) || keys[0]!, 60);
    let entryName = base;
    for (let n = 2; used.has(norm(entryName)); n++) entryName = `${base} (${n})`;
    used.add(norm(entryName));
    if (content.length > 1200) notes.push(`The lore entry "${entryName}" was cut from ${content.length} to 1200 characters.`);
    entities.push({ type: "lore", name: entryName, data: { text: clip(content, 1200), keywords: keys } });
  }
  const reasons = [
    skipped.disabled && `${skipped.disabled} disabled`,
    skipped.empty && `${skipped.empty} with no content`,
    skipped.keys && `${skipped.keys} with no keys`,
    skipped.regex && `${skipped.regex} whose keys are patterns, not words`,
  ].filter(Boolean);
  if (reasons.length) notes.push(`Some character book entries were skipped: ${reasons.join(", ")}.`);
  if (constant) notes.push(`${constant} always-on character book ${constant === 1 ? "entry was" : "entries were"} given the character's name as keyword, so ${constant === 1 ? "it shows" : "they show"} whenever ${called} is mentioned.`);

  const alternates = (Array.isArray(card.alternate_greetings) ? card.alternate_greetings : []).map((g) => fill(g)).filter(Boolean);
  if (alternates.length) notes.push(`${alternates.length} alternate greeting${alternates.length === 1 ? " was" : "s were"} kept as ${alternates.length === 1 ? "an opening" : "openings"}: an empty session offers ${alternates.length === 1 ? "it" : "them"} to start from.`);

  const ignored = ["system_prompt", "post_history_instructions", "creator_notes"].filter((k) => str(card[k]));
  if (ignored.length) notes.push(`These card fields were ignored: ${ignored.join(", ")}.`);

  if (called !== name) notes.push(`The card's nickname "${called}" was used where its text says {{char}}; the character is recorded as ${name}.`);
  const group = Array.isArray(card.group_only_greetings) ? card.group_only_greetings.filter((g) => str(g)).length : 0;
  if (group) notes.push(`${group} group-only greeting${group === 1 ? " was" : "s were"} not imported.`);
  if (leftover.size) notes.push(`Some placeholders were left as written because they have no meaning here: ${[...leftover].map((m) => `{{${m}}}`).join(", ")}. Edit them out of the character if they show in the story.`);

  notes.push("Cards are free prose, so appearance, outfit, mood and relationships were left for the story to fill in.");

  const greeting = fill(card.first_mes);
  return { name, entities, greeting, greetings: [greeting, ...alternates].filter(Boolean), scenario: fill(card.scenario), notes };
}
