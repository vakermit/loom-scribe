import { homeDb } from "./routed.ts";
import type { BinnedWorld, Message, MessageVersion, Origin, Session, TurnDebug, World, WorldModels, WorldSettings, Opening, Sampler } from "../shared/types.ts";
import type { DB } from "./db.ts";
import { listEvents } from "./events.ts";
import { cleanCustomTypes, getTemplate } from "./templates.ts";
import { HttpError, newId, now } from "./util.ts";

export const DEFAULT_WORLD_SETTINGS: WorldSettings = {
  contextLength: 8192,
  injectBudget: 2000,
  replyReserve: 500,
  temperature: 0.8,
  sampler: {},
  extraction: "auto",
  autoApplyThreshold: 0.6,
  regenerateOnClash: true,
  stopAtPlayer: true,
  toThePoint: true,
  breakLoops: true,
  summarize: "auto",
  nudge: true,
  recall: true,
  customTypes: {},
  openings: [],
  pinned: [],
  models: { chat: "", extract: "" },
};

export const DEFAULT_STYLE =
  "Narrate in third person, past tense. Keep each reply to two or three short paragraphs. Voice every character except the player's.";

interface WorldRow {
  id: string;
  name: string;
  template_id: string;
  premise: string;
  style: string;
  player_id: string | null;
  settings: string;
  created_at: string;
  origin: string | null;
  deleted_at: string | null;
}

const toWorld = (r: WorldRow): World => ({
  id: r.id,
  name: r.name,
  templateId: r.template_id,
  premise: r.premise,
  style: r.style,
  playerId: r.player_id,
  settings: withCleanTypes({ ...DEFAULT_WORLD_SETTINGS, ...JSON.parse(r.settings) }, r.template_id),
  createdAt: r.created_at,
  ...(originOf(r.origin) ? { origin: originOf(r.origin) } : {}),
});

function originOf(raw: string | null): Origin | undefined {
  if (!raw) return undefined;
  try {
    const o = JSON.parse(raw) as Partial<Origin>;
    if (typeof o.worldId !== "string" || typeof o.worldName !== "string") return undefined;
    return { worldId: o.worldId, worldName: o.worldName, from: typeof o.from === "string" ? o.from : "", messages: typeof o.messages === "number" ? o.messages : 0, at: typeof o.at === "string" ? o.at : "" };
  } catch {
    return undefined;
  }
}

/** Notes on a new world where it was branched from. */
export function setOrigin(db: DB, id: string, origin: Origin): World {
  db.query("UPDATE worlds SET origin = ? WHERE id = ?").run(JSON.stringify(origin), id);
  return getWorld(db, id);
}

/** Custom types can arrive in an imported file, so they are rebuilt from their checked parts every time a world is read. */
function withCleanTypes(settings: WorldSettings, templateId: string): WorldSettings {
  return { ...settings, customTypes: cleanCustomTypes(settings.customTypes, templateId), openings: cleanOpenings(settings.openings), sampler: cleanSampler(settings.sampler), pinned: cleanPins(settings.pinned) };
}

/** The range each sampler setting is kept to, and whether it is a whole number. */
export const SAMPLER_RANGES: Record<keyof Sampler, { min: number; max: number; whole?: boolean; above?: boolean }> = {
  topP: { min: 0, max: 1, above: true },
  topK: { min: 1, max: 1000, whole: true },
  minP: { min: 0, max: 1 },
  repeatPenalty: { min: 0.5, max: 2 },
  presencePenalty: { min: -2, max: 2 },
  frequencyPenalty: { min: -2, max: 2 },
};

/** Keeps the sampler settings that are numbers in range. Anything else (blank, text, out of range) is left out, which means "not sent". */
export function cleanSampler(raw: unknown): Sampler {
  const out: Sampler = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [key, range] of Object.entries(SAMPLER_RANGES) as [keyof Sampler, (typeof SAMPLER_RANGES)[keyof Sampler]][]) {
    const v = (raw as Record<string, unknown>)[key];
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    if (v < range.min || v > range.max || (range.above && v === range.min) || (range.whole && !Number.isInteger(v))) continue;
    out[key] = v;
  }
  return out;
}

/** The sampler settings as an OpenAI-style request carries them. Only what is set. */
export function samplerParams(s: Sampler): { top_p?: number; top_k?: number; min_p?: number; repeat_penalty?: number; presence_penalty?: number; frequency_penalty?: number } {
  return {
    ...(s.presencePenalty === undefined ? {} : { presence_penalty: s.presencePenalty }),
    ...(s.frequencyPenalty === undefined ? {} : { frequency_penalty: s.frequencyPenalty }),
    ...(s.topP === undefined ? {} : { top_p: s.topP }),
    ...(s.topK === undefined ? {} : { top_k: s.topK }),
    ...(s.minP === undefined ? {} : { min_p: s.minP }),
    ...(s.repeatPenalty === undefined ? {} : { repeat_penalty: s.repeatPenalty }),
  };
}

export const MAX_OPENINGS = 24;
const MAX_OPENING_LENGTH = 12000;

/** Openings can arrive in an imported file too. Anything that is not a passage of text is dropped, and one passage is kept once. */
export function cleanOpenings(raw: unknown): Opening[] {
  const out: Opening[] = [];
  for (const o of Array.isArray(raw) ? raw : []) {
    const text = typeof o?.text === "string" ? o.text.trim().slice(0, MAX_OPENING_LENGTH) : "";
    if (!text || out.some((seen) => seen.text === text) || out.length >= MAX_OPENINGS) continue;
    out.push({ from: typeof o.from === "string" ? o.from.replace(/\s+/g, " ").trim().slice(0, 80) : "", text });
  }
  return out;
}

/** Each pinned entry costs context every turn, so there is a ceiling: past it the oldest pins would only push each other out. */
export const MAX_PINS = 12;

function cleanPins(raw: unknown): string[] {
  return Array.isArray(raw) ? [...new Set(raw.filter((id): id is string => typeof id === "string" && id !== ""))].slice(0, MAX_PINS) : [];
}

/** Replaces the list of pinned entries. The caller checks that the ids are entries of this world. */
export function setPins(db: DB, id: string, pinned: unknown): World {
  const w = getWorld(db, id);
  db.query("UPDATE worlds SET settings = ? WHERE id = ?").run(JSON.stringify({ ...w.settings, pinned: cleanPins(pinned) }), id);
  return getWorld(db, id);
}

export function setOpenings(db: DB, id: string, openings: Opening[]): World {
  const w = getWorld(db, id);
  db.query("UPDATE worlds SET settings = ? WHERE id = ?").run(JSON.stringify({ ...w.settings, openings: cleanOpenings(openings) }), id);
  return getWorld(db, id);
}

export function createWorld(
  db: DB,
  input: { name: string; templateId: string; premise?: string; style?: string; settings?: Partial<WorldSettings> },
): World {
  if (!input.name?.trim()) throw new HttpError(400, "A world needs a name");
  getTemplate(input.templateId);
  const id = newId();
  db.query(
    "INSERT INTO worlds (id, name, template_id, premise, style, settings, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(
    id,
    input.name.trim(),
    input.templateId,
    input.premise ?? "",
    input.style ?? DEFAULT_STYLE,
    JSON.stringify(input.settings ?? {}),
    now(),
  );
  return getWorld(db, id);
}

export function getWorld(db: DB, id: string): World {
  const row = db.query<WorldRow, [string]>("SELECT * FROM worlds WHERE id = ?").get(id);
  if (!row) throw new HttpError(404, "World not found");
  return toWorld(row);
}

export function listWorlds(db: DB): World[] {
  return db.query<WorldRow, []>("SELECT * FROM worlds WHERE deleted_at IS NULL ORDER BY created_at").all().map(toWorld);
}

export function updateWorld(
  db: DB,
  id: string,
  patch: Partial<Pick<World, "name" | "premise" | "style" | "playerId">> & { settings?: Partial<WorldSettings> },
): World {
  const w = getWorld(db, id);
  // Types are changed through setCustomTypes, which checks them; a settings patch cannot carry them.
  if (patch.settings && "customTypes" in patch.settings) patch = { ...patch, settings: { ...patch.settings, customTypes: w.settings.customTypes } };
  // Openings likewise have routes of their own, so a settings form saved from an old copy cannot bring back one that was removed.
  if (patch.settings && "openings" in patch.settings) patch = { ...patch, settings: { ...patch.settings, openings: w.settings.openings } };
  // Pins too: a pin made while the settings form was open is not undone by saving the form.
  if (patch.settings && "pinned" in patch.settings) patch = { ...patch, settings: { ...patch.settings, pinned: w.settings.pinned } };
  // And the models, which playing records: a form opened before the last reply would put back the ones before it.
  if (patch.settings && "models" in patch.settings) patch = { ...patch, settings: { ...patch.settings, models: w.settings.models } };
  db.query("UPDATE worlds SET name = ?, premise = ?, style = ?, player_id = ?, settings = ? WHERE id = ?").run(
    patch.name?.trim() || w.name,
    patch.premise ?? w.premise,
    patch.style ?? w.style,
    patch.playerId === undefined ? w.playerId : patch.playerId,
    JSON.stringify({ ...w.settings, ...patch.settings }),
    id,
  );
  return getWorld(db, id);
}

/** The models a world is played with. Unchanged models write nothing. */
export function setWorldModels(db: DB, id: string, models: WorldModels): World {
  const w = getWorld(db, id);
  if (w.settings.models.chat === models.chat && w.settings.models.extract === models.extract) return w;
  db.query("UPDATE worlds SET settings = ? WHERE id = ?").run(JSON.stringify({ ...w.settings, models: { chat: models.chat, extract: models.extract } }), id);
  return getWorld(db, id);
}

export function setCustomTypes(db: DB, id: string, customTypes: WorldSettings["customTypes"]): World {
  const w = getWorld(db, id);
  db.query("UPDATE worlds SET settings = ? WHERE id = ?").run(JSON.stringify({ ...w.settings, customTypes }), id);
  return getWorld(db, id);
}

/** Days a deleted world waits in the bin before it is cleared away for good. */
export const BIN_DAYS = 30;

/**
 * Deleting a world puts it in the bin: out of every list, with everything in it untouched, for thirty days. A world
 * is hours of someone's story and one misplaced click should not be able to end it.
 */
export function deleteWorld(db: DB, id: string, at = now()): void {
  getWorld(db, id);
  db.query("UPDATE worlds SET deleted_at = COALESCE(deleted_at, ?) WHERE id = ?").run(at, id);
}

export function restoreWorld(db: DB, id: string): World {
  getWorld(db, id);
  db.query("UPDATE worlds SET deleted_at = NULL WHERE id = ?").run(id);
  return getWorld(db, id);
}

/** Removes a world for good, with its sessions, log and saves. */
export function purgeWorld(db: DB, id: string): void {
  db.query("DELETE FROM worlds WHERE id = ?").run(id);
}

export function listBin(db: DB, at = new Date()): BinnedWorld[] {
  const rows = db.query<WorldRow, []>("SELECT * FROM worlds WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC").all();
  return rows.map((r) => {
    const n = db.query<{ sessions: number; messages: number }, [string]>("SELECT COUNT(DISTINCT s.id) AS sessions, COUNT(m.id) AS messages FROM sessions s LEFT JOIN messages m ON m.session_id = s.id WHERE s.world_id = ?").get(r.id)!;
    const gone = new Date(r.deleted_at!).getTime() + BIN_DAYS * 86_400_000;
    return { world: toWorld(r), deletedAt: r.deleted_at!, sessions: n.sessions, messages: n.messages, daysLeft: Math.max(0, Math.ceil((gone - at.getTime()) / 86_400_000)) };
  });
}

/** Clears away what has been in the bin longer than it is kept. Returns how many worlds went. */
export function emptyOldBin(db: DB, at = new Date()): number {
  const before = new Date(at.getTime() - BIN_DAYS * 86_400_000).toISOString();
  const due = db.query<{ id: string }, [string]>("SELECT id FROM worlds WHERE deleted_at IS NOT NULL AND deleted_at < ?").all(before);
  for (const w of due) purgeWorld(db, w.id);
  return due.length;
}

interface SessionRow {
  id: string;
  world_id: string;
  title: string;
  corrections: string;
  summary: string;
  summary_through: string | null;
  notes: string;
  created_at: string;
}

const toSession = (r: SessionRow): Session => ({
  id: r.id,
  worldId: r.world_id,
  title: r.title,
  corrections: JSON.parse(r.corrections),
  summary: r.summary,
  summaryThrough: r.summary_through,
  notes: r.notes ?? "",
  createdAt: r.created_at,
});

export function createSession(db: DB, worldId: string, title?: string): Session {
  getWorld(db, worldId);
  const id = newId();
  const count = db.query<{ n: number }, [string]>("SELECT COUNT(*) AS n FROM sessions WHERE world_id = ?").get(worldId);
  db.query("INSERT INTO sessions (id, world_id, title, created_at) VALUES (?, ?, ?, ?)").run(
    id,
    worldId,
    title?.trim() || `Session ${(count?.n ?? 0) + 1}`,
    now(),
  );
  return getSession(db, id);
}

export function getSession(db: DB, id: string): Session {
  const row = db.query<SessionRow, [string]>("SELECT * FROM sessions WHERE id = ?").get(id);
  if (!row) throw new HttpError(404, "Session not found");
  return toSession(row);
}

export function listSessions(db: DB, worldId: string): Session[] {
  return db
    .query<SessionRow, [string]>("SELECT * FROM sessions WHERE world_id = ? ORDER BY created_at")
    .all(worldId)
    .map(toSession);
}

export function setCorrections(db: DB, sessionId: string, corrections: string[]): void {
  db.query("UPDATE sessions SET corrections = ? WHERE id = ?").run(JSON.stringify(corrections), sessionId);
}

export function setSummary(db: DB, sessionId: string, summary: string, through?: string | null): void {
  if (through === undefined) db.query("UPDATE sessions SET summary = ? WHERE id = ?").run(summary, sessionId);
  else db.query("UPDATE sessions SET summary = ?, summary_through = ? WHERE id = ?").run(summary, through, sessionId);
}

/** More than a player will write by hand, and small enough that a paste gone wrong cannot swell the database. */
export const MAX_NOTES = 20_000;

/** The player's own notes on a session. Kept beside the story and never sent to a model. */
export function setNotes(db: DB, sessionId: string, notes: string): void {
  db.query("UPDATE sessions SET notes = ? WHERE id = ?").run(notes.slice(0, MAX_NOTES), sessionId);
}

export function renameSession(db: DB, sessionId: string, title: string): void {
  if (title.trim()) db.query("UPDATE sessions SET title = ? WHERE id = ?").run(title.trim(), sessionId);
}

export function deleteSession(db: DB, id: string): void {
  db.query("DELETE FROM sessions WHERE id = ?").run(id);
}

interface MessageRow {
  id: string;
  session_id: string;
  role: "user" | "assistant";
  content: string;
  debug: string | null;
  created_at: string;
  versions: string | null;
}

const toMessage = (r: MessageRow): Message => {
  const kept = r.versions ? (JSON.parse(r.versions) as { list: MessageVersion[]; current: number }) : undefined;
  return {
    id: r.id,
    sessionId: r.session_id,
    role: r.role,
    content: r.content,
    createdAt: r.created_at,
    debug: r.debug ? JSON.parse(r.debug) : null,
    events: [],
    ...(kept && kept.list.length > 1 ? { versions: kept.list, version: kept.current } : {}),
  };
};

/** Stores every version of a reply and which one is shown. One version or none clears the column. */
export function setVersions(db: DB, id: string, list: MessageVersion[], current: number): void {
  db.query("UPDATE messages SET versions = ? WHERE id = ?").run(list.length > 1 ? JSON.stringify({ list, current }) : null, id);
}

export function addMessage(db: DB, sessionId: string, role: "user" | "assistant", content: string): Message {
  const id = newId();
  db.query("INSERT INTO messages (id, session_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)").run(
    id,
    sessionId,
    role,
    content,
    now(),
  );
  return getMessage(db, id);
}

export function getMessage(db: DB, id: string): Message {
  const row = db.query<MessageRow, [string]>("SELECT * FROM messages WHERE id = ?").get(id);
  if (!row) throw new HttpError(404, "Message not found");
  const m = toMessage(row);
  m.events = listEvents(db, { messageIds: [id] });
  return m;
}

export function updateMessage(db: DB, id: string, patch: { content?: string; debug?: TurnDebug }): void {
  if (patch.content !== undefined) db.query("UPDATE messages SET content = ? WHERE id = ?").run(patch.content, id);
  if (patch.debug !== undefined)
    db.query("UPDATE messages SET debug = ? WHERE id = ?").run(JSON.stringify(patch.debug), id);
}

export function listMessages(db: DB, sessionId: string): Message[] {
  const messages = db
    .query<MessageRow, [string]>("SELECT * FROM messages WHERE session_id = ? ORDER BY seq")
    .all(sessionId)
    .map(toMessage);
  const byId = new Map(messages.map((m) => [m.id, m]));
  for (const ev of listEvents(db, { messageIds: [...byId.keys()], limit: 100000 })) {
    byId.get(ev.messageId ?? "")?.events.push(ev);
  }
  return messages;
}

export function deleteMessage(db: DB, id: string): void {
  db.query("DELETE FROM messages WHERE id = ?").run(id);
}

export interface ProviderConfig {
  provider: string;
  baseUrl: string;
  apiKey: string;
  chatModel: string;
  extractModel: string;
  /** An embedding model for recall by meaning. Empty means recall matches words only. */
  embedModel: string;
  /** World whose state is injected into requests arriving on the proxy endpoint. */
  proxyWorldId: string;
  /** Seconds the reader may spend on one reply before the reading is given up. 0 means no limit. */
  readLimit: number;
  /** Whether the adventure builder may look things up online. */
  lookup: boolean;
  /** A model that reads images, for importing a chat from screenshots. */
  visionModel: string;
  /** Graphics memory in GB, set by hand. 0 means read it from the card. */
  gpuMemoryGb: number;
}

const DEFAULT_PROVIDER: ProviderConfig = {
  provider: "lmstudio",
  baseUrl: "http://localhost:1234/v1",
  apiKey: "",
  chatModel: "",
  extractModel: "",
  embedModel: "",
  proxyWorldId: "",
  readLimit: 120,
  lookup: false,
  visionModel: "",
  gpuMemoryGb: 0,
};

export function getProviderConfig(db: DB): ProviderConfig {
  const row = homeDb(db).query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?").get("provider");
  const cfg = { ...DEFAULT_PROVIDER, ...(row ? JSON.parse(row.value) : {}) };
  return { ...cfg, apiKey: process.env.LOOM_SCRIBE_API_KEY ?? cfg.apiKey };
}

export function setProviderConfig(db: DB, patch: Partial<ProviderConfig>): ProviderConfig {
  const row = homeDb(db).query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?").get("provider");
  const next = { ...DEFAULT_PROVIDER, ...(row ? JSON.parse(row.value) : {}), ...patch };
  homeDb(db).query("INSERT INTO settings (key, value) VALUES ('provider', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    JSON.stringify(next),
  );
  return getProviderConfig(db);
}
