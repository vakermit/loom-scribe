import type { SearchResult, Template, World } from "../shared/types.ts";
import type { DB } from "./db.ts";
import { loadEntities } from "./events.ts";
import { HttpError } from "./util.ts";

const MAX_WORDS = 8;
export const SEARCH_LIMIT = 40;

/** What is looked for: single words, and phrases given in double quotes. Case is ignored. */
export function searchTerms(query: string): string[] {
  const terms: string[] = [];
  for (const m of query.matchAll(/"([^"]+)"|(\S+)/g)) {
    const term = (m[1] ?? m[2] ?? "").replace(/"/g, "").trim().toLowerCase();
    if (term && !terms.includes(term)) terms.push(term);
  }
  return terms.slice(0, MAX_WORDS);
}

/** The words around the first place a term appears, with every line break turned into a space. */
export function snippet(text: string, terms: string[], before = 60, after = 110): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const low = flat.toLowerCase();
  const at = Math.min(...terms.map((t) => low.indexOf(t)).filter((i) => i >= 0), flat.length);
  if (at === flat.length) return flat.slice(0, before + after) + (flat.length > before + after ? "\u2026" : "");
  let start = Math.max(0, at - before);
  // Begin on a whole word where that costs little.
  if (start > 0) {
    const space = flat.indexOf(" ", start);
    if (space >= 0 && space < at) start = space + 1;
  }
  const end = Math.min(flat.length, at + after);
  return `${start > 0 ? "\u2026" : ""}${flat.slice(start, end)}${end < flat.length ? "\u2026" : ""}`;
}

const hasAll = (text: string, terms: string[]) => {
  const low = text.toLowerCase();
  return terms.every((t) => low.includes(t));
};

/**
 * Looks through one world for text: every message of every session, the log of changes, and the record itself.
 * A match holds every term given, in any order. Newest first, up to a limit for each of the three.
 *
 * Done in memory, not with SQL's LIKE: that ignores case for plain English letters only, and names are not always
 * plain English. A world's text is small beside what a model reads in one turn.
 */
export function searchWorld(db: DB, world: World, template: Template, query: string): SearchResult {
  const terms = searchTerms(query);
  const out: SearchResult = { query: query.trim(), terms, messages: [], events: [], entries: [], more: { messages: false, events: false, entries: false } };
  if (terms.length === 0) return out;
  if (terms.every((t) => t.length < 2)) throw new HttpError(400, "Search for at least two letters.");

  const messages = db
    .query<{ id: string; session_id: string; title: string; role: string; content: string; created_at: string }, [string]>(
      `SELECT m.id, m.session_id, s.title, m.role, m.content, m.created_at FROM messages m JOIN sessions s ON s.id = m.session_id
       WHERE s.world_id = ? ORDER BY m.seq DESC`,
    )
    .all(world.id);
  for (const m of messages) {
    if (!hasAll(m.content, terms)) continue;
    if (out.messages.length >= SEARCH_LIMIT) {
      out.more.messages = true;
      break;
    }
    out.messages.push({ messageId: m.id, sessionId: m.session_id, sessionTitle: m.title, role: m.role === "user" ? "user" : "assistant", text: snippet(m.content, terms), createdAt: m.created_at });
  }

  const sessionOf = new Map(messages.map((m) => [m.id, m.session_id]));
  const events = db
    .query<{ id: number; message_id: string | null; session_id: string | null; summary: string; evidence: string | null; status: string; source: string; created_at: string }, [string]>(
      "SELECT id, message_id, session_id, summary, evidence, status, source, created_at FROM events WHERE world_id = ? ORDER BY id DESC",
    )
    .all(world.id);
  for (const e of events) {
    const text = `${e.summary}\n${e.evidence ?? ""}`;
    if (!hasAll(text, terms)) continue;
    if (out.events.length >= SEARCH_LIMIT) {
      out.more.events = true;
      break;
    }
    // A change whose message has since been deleted has nowhere to jump to.
    const messageId = e.message_id && sessionOf.has(e.message_id) ? e.message_id : undefined;
    out.events.push({
      eventId: e.id,
      summary: e.summary,
      evidence: e.evidence ? snippet(e.evidence, terms) : undefined,
      status: e.status,
      source: e.source,
      messageId,
      sessionId: messageId ? sessionOf.get(messageId) : undefined,
      createdAt: e.created_at,
    });
  }

  const entities = loadEntities(db, world.id);
  const nameOf = (id: string) => entities.get(id)?.name ?? "";
  for (const e of entities.values()) {
    const def = template.types[e.type];
    if (!def) continue;
    // Each field as a person reads it: links as names, lists and pairs as their words.
    const fields: [string, string][] = [["Name", e.name]];
    for (const [key, f] of Object.entries(def.fields)) {
      const v = e.data[key];
      if (v === undefined || typeof v === "boolean" || f.unseen) continue;
      const text =
        typeof v === "string"
          ? f.kind === "ref" ? nameOf(v) : v
          : Array.isArray(v)
            ? v.map((x) => (f.refType ? nameOf(x) : x)).join("; ")
            : Object.entries(v).map(([k, x]) => `${f.keyRefType ? nameOf(k) : k}: ${x}`).join("; ");
      if (text) fields.push([f.label, text]);
    }
    if (!hasAll(fields.map(([, text]) => text).join("\n"), terms)) continue;
    if (out.entries.length >= SEARCH_LIMIT) {
      out.more.entries = true;
      break;
    }
    const [label, text] = fields.find(([, t]) => terms.some((term) => t.toLowerCase().includes(term))) ?? fields[0]!;
    out.entries.push({ entityId: e.id, name: e.name, type: def.label, field: label, text: snippet(text, terms) });
  }
  return out;
}
