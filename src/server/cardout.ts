import type { Entity, World } from "../shared/types.ts";
import { HttpError } from "./util.ts";

/**
 * A character written out as a character card (the V2 format SillyTavern and its relatives read), so that somebody
 * made here can be played elsewhere.
 *
 * A card holds who a character is, not where their story has got to. What lasts goes in: description, appearance,
 * personality, the way they talk, what they want, their example lines, and what they hide. What the story changes is
 * left out: mood, outfit, where they are, whom they regard how, and what they have already admitted.
 *
 * Secrets go in because a card is read by a model, not by the player: there they are what makes the character hold
 * something back. Whoever shares the card shares them, so the export can leave them out.
 */
export interface CardFile {
  filename: string;
  mime: string;
  bytes: Uint8Array;
  /** Things the person exporting should know: what was left out, and why there is no picture. */
  notes: string[];
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()) : []);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The card as an object, before it is written to a file. */
export function cardOf(input: { world: World; entity: Entity; entities: Entity[]; secrets?: boolean }): { card: Record<string, unknown>; notes: string[] } {
  const { world, entity, entities } = input;
  if (entity.type !== "character") throw new HttpError(400, "Only a character can be exported as a card.");
  const notes: string[] = [];
  const player = world.playerId ? entities.find((e) => e.id === world.playerId) : undefined;
  if (player?.id === entity.id) notes.push("This is the player's own character. A card describes the character a model plays, so in another program you would play opposite them.");
  // Where the text names the player's character, a card says {{user}}: whoever plays it next has another name.
  const names = player && player.id !== entity.id ? [player.name, ...(player.name.includes(" ") ? [player.name.split(/\s+/)[0]!] : [])] : [];
  const generic = (s: string) => names.reduce((out, n) => out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(n)}(?![\\p{L}\\p{N}])`, "gu"), "{{user}}"), s);

  const d = entity.data;
  const appearance =
    d.appearance && typeof d.appearance === "object" && !Array.isArray(d.appearance)
      ? Object.entries(d.appearance)
          .filter(([, v]) => text(v))
          .map(([k, v]) => `${k}: ${text(v)}`)
          .join("; ")
      : "";
  const secrets = list(d.secrets);
  const withSecrets = input.secrets !== false;
  const description = [
    text(d.description),
    text(d.pronouns) ? `Pronouns: ${text(d.pronouns)}.` : "",
    appearance ? `Appearance: ${appearance}.` : "",
    text(d.speech) ? `Speech: ${text(d.speech)}` : "",
    text(d.wants) ? `Wants: ${text(d.wants)}` : "",
    withSecrets && secrets.length > 0 ? `Hidden, denied or dodged at first and given up one piece at a time under pressure, in this order:\n${secrets.map((s) => `- ${s}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .map(generic)
    .join("\n\n");
  if (secrets.length > 0 && !withSecrets) notes.push(`${secrets.length} secret${secrets.length === 1 ? " was" : "s were"} left out, as asked.`);
  if (secrets.length > 0 && withSecrets) notes.push(`${secrets.length} secret${secrets.length === 1 ? " is" : "s are"} written into the card's description. Anyone you give the card to can read ${secrets.length === 1 ? "it" : "them"}.`);

  const openings = world.settings.openings ?? [];
  const own = openings.filter((o) => o.from.trim().toLowerCase() === entity.name.trim().toLowerCase());
  const greetings = (own.length > 0 ? own : []).map((o) => generic(o.text));
  if (greetings.length === 0 && openings.length > 0) notes.push("The card has no greeting: none of this world's openings came from this character.");

  const voice = list(d.voice);
  const lore = entities.filter((e) => e.type === "lore" && text(e.data.text));
  const book = lore.map((e, i) => ({
    keys: list(e.data.keywords),
    content: generic(text(e.data.text)),
    extensions: {},
    enabled: true,
    insertion_order: 100 + i,
    name: e.name,
    constant: e.data.always === true,
  }));
  // An entry with no keywords and not always on would never be shown by a program that goes by keywords.
  const usable = book.filter((b) => b.keys.length > 0 || b.constant);
  if (usable.length < book.length) notes.push(`${book.length - usable.length} lore ${book.length - usable.length === 1 ? "entry has" : "entries have"} no keywords and went in switched to always on, since nothing else would show ${book.length - usable.length === 1 ? "it" : "them"}.`);

  const card = {
    spec: "chara_card_v2",
    spec_version: "2.0",
    data: {
      name: entity.name,
      description,
      personality: list(d.personality).join(", "),
      scenario: generic(world.premise.trim()),
      first_mes: greetings[0] ?? "",
      mes_example: voice.map((line) => `<START>\n{{char}}: ${generic(line)}`).join("\n"),
      creator_notes: `Exported from the Loom Scribe world "${world.name}".`,
      system_prompt: "",
      post_history_instructions: "",
      alternate_greetings: greetings.slice(1),
      tags: [],
      creator: "",
      character_version: "",
      extensions: {},
      ...(book.length > 0 ? { character_book: { name: world.name, extensions: {}, entries: book.map((b) => (b.keys.length > 0 || b.constant ? b : { ...b, constant: true })) } } : {}),
    },
  };
  return { card, notes };
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Writes a tEXt chunk into a PNG, just before its end. This is where a card lives inside a picture. */
export function withPngText(png: Uint8Array, keyword: string, value: string): Uint8Array {
  if (png.length < 20 || PNG_SIGNATURE.some((b, i) => png[i] !== b)) throw new HttpError(400, "That picture is not a PNG.");
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let offset = 8;
  let end = -1;
  while (offset + 12 <= png.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(png[offset + 4]!, png[offset + 5]!, png[offset + 6]!, png[offset + 7]!);
    if (type === "IEND") {
      end = offset;
      break;
    }
    offset += 12 + length;
  }
  if (end < 0) throw new HttpError(400, "That PNG has no end marker.");
  const body = new TextEncoder().encode(`${keyword}\0${value}`);
  const typed = new Uint8Array(4 + body.length);
  typed.set(new TextEncoder().encode("tEXt"), 0);
  typed.set(body, 4);
  const chunk = new Uint8Array(12 + body.length);
  const out = new DataView(chunk.buffer);
  out.setUint32(0, body.length);
  chunk.set(typed, 4);
  out.setUint32(8 + body.length, Bun.hash.crc32(typed) >>> 0);
  const result = new Uint8Array(png.length + chunk.length);
  result.set(png.subarray(0, end), 0);
  result.set(chunk, end);
  result.set(png.subarray(end), end + chunk.length);
  return result;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "character";

/** The card as a file: inside the character's picture when that is a PNG, as JSON otherwise. */
export function cardFile(input: { world: World; entity: Entity; entities: Entity[]; secrets?: boolean; portrait?: { mime: string; image: Uint8Array } }): CardFile {
  const { card, notes } = cardOf(input);
  const json = JSON.stringify(card, null, 2);
  if (input.portrait?.mime === "image/png") {
    const b64 = Buffer.from(json, "utf8").toString("base64");
    return { filename: `${slug(input.entity.name)}.card.png`, mime: "image/png", bytes: withPngText(new Uint8Array(input.portrait.image), "chara", b64), notes };
  }
  if (input.portrait) notes.push("The picture is not a PNG, and a card can only be carried inside a PNG, so the card is a JSON file without it.");
  return { filename: `${slug(input.entity.name)}.card.json`, mime: "application/json; charset=utf-8", bytes: new TextEncoder().encode(json), notes };
}
