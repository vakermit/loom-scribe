import type { DB } from "./db.ts";
import { HttpError } from "./util.ts";

/**
 * A character's picture. Pictures are kept beside the record, not in it: they are not facts the story can change,
 * and a megabyte of image has no place in an event log that is replayed on every load.
 */

export const MAX_PORTRAIT_BYTES = 4 * 1024 * 1024;

const starts = (bytes: Uint8Array, sig: number[], at = 0) => sig.every((b, i) => bytes[at + i] === b);

/** Told from the first bytes, never from a file name or a header. SVG is left out on purpose: it can carry script. */
export function imageType(bytes: Uint8Array): string | undefined {
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts(bytes, [0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (starts(bytes, [0x52, 0x49, 0x46, 0x46]) && starts(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return undefined;
}

const TEXT_CHUNKS = new Set(["tEXt", "zTXt", "iTXt", "eXIf"]);

/**
 * A PNG with its text chunks taken out. A card image carries the whole card in one (system prompt, creator's notes
 * and all), and a photograph may carry where and when it was taken: the picture is kept, the rest is not.
 * A file that does not parse as PNG chunks is returned as it came.
 */
export function stripPngText(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const latin1 = new TextDecoder("latin1");
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  let pos = 8;
  let ended = false;
  while (pos + 12 <= bytes.length) {
    const length = view.getUint32(pos);
    const type = latin1.decode(bytes.subarray(pos + 4, pos + 8));
    const end = pos + 12 + length;
    if (end > bytes.length) return bytes;
    if (!TEXT_CHUNKS.has(type)) kept.push(bytes.subarray(pos, end));
    pos = end;
    if (type === "IEND") {
      ended = true;
      break;
    }
  }
  if (!ended) return bytes;
  const out = new Uint8Array(kept.reduce((n, k) => n + k.length, 0));
  let at = 0;
  for (const k of kept) {
    out.set(k, at);
    at += k.length;
  }
  return out;
}

interface Row {
  mime: string;
  hash: string;
  image: Uint8Array;
}

/** Stores a picture for an entity, replacing any it had. Returns the short hash the page uses to know it changed. */
export function setPortrait(db: DB, worldId: string, entityId: string, raw: Uint8Array): string {
  const mime = imageType(raw);
  if (!mime) throw new HttpError(400, "That file is not a PNG, JPEG, WebP or GIF image.");
  const bytes = mime === "image/png" ? stripPngText(raw) : raw;
  if (bytes.length > MAX_PORTRAIT_BYTES) throw new HttpError(413, "That picture is larger than 4 MB. Save a smaller copy and try again.");
  const hash = new Bun.CryptoHasher("sha256").update(bytes).digest("hex").slice(0, 12);
  db.query("INSERT INTO portraits (world_id, entity_id, mime, hash, image) VALUES (?, ?, ?, ?, ?) ON CONFLICT(world_id, entity_id) DO UPDATE SET mime = excluded.mime, hash = excluded.hash, image = excluded.image").run(
    worldId,
    entityId,
    mime,
    hash,
    bytes,
  );
  return hash;
}

export function getPortrait(db: DB, worldId: string, entityId: string): Row | undefined {
  return db.query<Row, [string, string]>("SELECT mime, hash, image FROM portraits WHERE world_id = ? AND entity_id = ?").get(worldId, entityId) ?? undefined;
}

export function deletePortrait(db: DB, worldId: string, entityId: string): void {
  db.query("DELETE FROM portraits WHERE world_id = ? AND entity_id = ?").run(worldId, entityId);
}

/** Which entities of a world have a picture, with each picture's hash. */
export function portraitStamps(db: DB, worldId: string): Record<string, string> {
  const rows = db.query<{ entity_id: string; hash: string }, [string]>("SELECT entity_id, hash FROM portraits WHERE world_id = ?").all(worldId);
  return Object.fromEntries(rows.map((r) => [r.entity_id, r.hash]));
}

export interface PortraitFile {
  entityId: string;
  mime: string;
  /** The image, base64. */
  data: string;
}

export function exportPortraits(db: DB, worldId: string): PortraitFile[] {
  const rows = db.query<Row & { entity_id: string }, [string]>("SELECT entity_id, mime, hash, image FROM portraits WHERE world_id = ?").all(worldId);
  return rows.map((r) => ({ entityId: r.entity_id, mime: r.mime, data: Buffer.from(r.image).toString("base64") }));
}

/** Writes the pictures from an exported world. One that is not an image, or is too large, is passed over: the world still loads. */
export function importPortraits(db: DB, worldId: string, list: unknown, has: (entityId: string) => boolean): void {
  for (const p of Array.isArray(list) ? list : []) {
    if (typeof p?.entityId !== "string" || typeof p.data !== "string" || !has(p.entityId)) continue;
    try {
      setPortrait(db, worldId, p.entityId, new Uint8Array(Buffer.from(p.data, "base64")));
    } catch {
      // Not a picture this app keeps.
    }
  }
}
