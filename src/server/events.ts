import type {
  Change,
  Entity,
  EventSource,
  EventStatus,
  FieldDef,
  FieldValue,
  Risk,
  Template,
  WorldEvent,
} from "../shared/types.ts";
import type { DB } from "./db.ts";
import { HttpError, clip, now } from "./util.ts";

export type EntityMap = Map<string, Entity>;

export function isEmpty(v: FieldValue | undefined): boolean {
  if (v === undefined || v === "") return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.keys(v).length === 0;
  return false;
}

const asList = (v: FieldValue | undefined): string[] => (Array.isArray(v) ? v : []);
const asMap = (v: FieldValue | undefined): Record<string, string> =>
  v && typeof v === "object" && !Array.isArray(v) ? v : {};

/** The only place world state is mutated. A change aimed at a missing entity or field is a no-op, so replay survives undone creates. */
export function applyChange(entities: EntityMap, worldId: string, c: Change, template: Template): void {
  if (c.op === "create") {
    if (entities.has(c.entityId) || !c.type || !c.name || !template.types[c.type]) return;
    entities.set(c.entityId, {
      id: c.entityId,
      worldId,
      type: c.type,
      name: c.name,
      data: structuredClone(c.data ?? {}),
    });
    return;
  }
  const e = entities.get(c.entityId);
  if (!e) return;
  if (c.op === "delete") {
    entities.delete(c.entityId);
    return;
  }
  if (!c.field) return;
  if (c.field === "name") {
    if (c.op === "set" && typeof c.value === "string" && c.value.trim()) e.name = c.value.trim();
    return;
  }
  const def = template.types[e.type]?.fields[c.field];
  if (!def) return;
  const cur = e.data[c.field];

  if (c.op === "set") {
    if (def.kind === "map" && c.key !== undefined) {
      const m = { ...asMap(cur) };
      if (isEmpty(c.value)) delete m[c.key];
      else m[c.key] = String(c.value);
      e.data[c.field] = m;
    } else if (isEmpty(c.value)) {
      delete e.data[c.field];
    } else {
      e.data[c.field] = c.value as FieldValue;
      for (const other of def.clears ?? []) delete e.data[other];
    }
  } else if (c.op === "add" && def.kind === "list" && typeof c.value === "string") {
    const list = asList(cur);
    if (!list.includes(c.value)) e.data[c.field] = [...list, c.value];
  } else if (c.op === "remove") {
    if (def.kind === "map" && c.key !== undefined) {
      const m = { ...asMap(cur) };
      delete m[c.key];
      e.data[c.field] = m;
    } else if (def.kind === "list") {
      e.data[c.field] = asList(cur).filter((x) => x !== c.value);
    }
  }
  if (isEmpty(e.data[c.field])) delete e.data[c.field];
}

const nameOf = (entities: EntityMap, id: string) => entities.get(id)?.name ?? "(unknown)";

/** Turns a stored value into text a person or the model can read, resolving references to names. */
export function displayValue(def: FieldDef, value: FieldValue | undefined, entities: EntityMap): string {
  if (value === undefined || isEmpty(value)) return "";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "string") return def.kind === "ref" ? nameOf(entities, value) : value;
  if (Array.isArray(value)) return value.map((v) => (def.refType ? nameOf(entities, v) : v)).join(", ");
  return Object.entries(value)
    .map(([k, v]) => `${def.keyRefType ? nameOf(entities, k) : k}: ${v}`)
    .join("; ");
}

export function describeChange(c: Change, entities: EntityMap, template: Template): string {
  if (c.op === "create") return `New ${template.types[c.type ?? ""]?.label.toLowerCase() ?? "entity"}: ${c.name}`;
  const e = entities.get(c.entityId);
  if (!e) return "Change to a removed entity";
  if (c.op === "delete") return `Removed ${e.name}`;
  if (c.field === "name") return `${e.name} renamed to ${String(c.value)}`;
  const def = template.types[e.type]?.fields[c.field ?? ""];
  if (!def) return `${e.name} \u00b7 ${c.field}`;
  const key = c.key === undefined ? "" : ` (${def.keyRefType ? nameOf(entities, c.key) : c.key})`;
  const single = (v: FieldValue | undefined) =>
    typeof v === "string" && def.kind === "list" && def.refType ? nameOf(entities, v) : displayValue(def, v, entities);
  const label = `${e.name} \u00b7 ${def.label.toLowerCase()}${key}`;
  if (c.op === "add") return `${label} + ${clip(single(c.value), 80)}`;
  if (c.op === "remove") return `${label} \u2212 ${clip(single(c.value) || "entry", 80)}`;
  return isEmpty(c.value) ? `${label} cleared` : `${label} \u2192 ${clip(single(c.value), 80)}`;
}

interface EventRow {
  id: number;
  world_id: string;
  session_id: string | null;
  message_id: string | null;
  source: EventSource;
  change: string;
  status: EventStatus;
  risk: Risk;
  confidence: number | null;
  evidence: string | null;
  summary: string;
  created_at: string;
}

const toEvent = (r: EventRow): WorldEvent => ({
  id: r.id,
  worldId: r.world_id,
  sessionId: r.session_id,
  messageId: r.message_id,
  source: r.source,
  change: JSON.parse(r.change),
  status: r.status,
  risk: r.risk,
  confidence: r.confidence,
  evidence: r.evidence,
  summary: r.summary,
  createdAt: r.created_at,
});

export function loadEntities(db: DB, worldId: string): EntityMap {
  const rows = db
    .query<{ id: string; type: string; name: string; data: string }, [string]>(
      "SELECT id, type, name, data FROM entities WHERE world_id = ? ORDER BY rowid",
    )
    .all(worldId);
  return new Map(rows.map((r) => [r.id, { id: r.id, worldId, type: r.type, name: r.name, data: JSON.parse(r.data) }]));
}

function saveEntities(db: DB, worldId: string, entities: EntityMap): void {
  db.query("DELETE FROM entities WHERE world_id = ?").run(worldId);
  const insert = db.query("INSERT INTO entities (id, world_id, type, name, data) VALUES (?, ?, ?, ?, ?)");
  for (const e of entities.values()) insert.run(e.id, worldId, e.type, e.name, JSON.stringify(e.data));
}

export interface NewEvent {
  change: Change;
  source: EventSource;
  status?: "applied" | "pending";
  risk?: Risk;
  confidence?: number;
  evidence?: string;
  sessionId?: string;
  messageId?: string;
}

export function recordEvents(db: DB, worldId: string, template: Template, inputs: NewEvent[]): WorldEvent[] {
  if (inputs.length === 0) return [];
  const insert = db.query<EventRow, (string | number | null)[]>(
    `INSERT INTO events (world_id, session_id, message_id, source, change, status, risk, confidence, evidence, summary, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
  );
  return db.transaction(() => {
    const entities = loadEntities(db, worldId);
    const out: WorldEvent[] = [];
    for (const input of inputs) {
      const status = input.status ?? "applied";
      const summary = describeChange(input.change, entities, template);
      if (status === "applied") applyChange(entities, worldId, input.change, template);
      const row = insert.get(
        worldId,
        input.sessionId ?? null,
        input.messageId ?? null,
        input.source,
        JSON.stringify(input.change),
        status,
        input.risk ?? "low",
        input.confidence ?? null,
        input.evidence ?? null,
        summary,
        now(),
      );
      out.push(toEvent(row!));
    }
    saveEntities(db, worldId, entities);
    return out;
  })();
}

/** Recomputes current state from the log. */
export function rebuild(db: DB, worldId: string, template: Template): EntityMap {
  return db.transaction(() => {
    const rows = db
      .query<{ change: string }, [string]>(
        "SELECT change FROM events WHERE world_id = ? AND status = 'applied' ORDER BY id",
      )
      .all(worldId);
    const entities: EntityMap = new Map();
    for (const r of rows) applyChange(entities, worldId, JSON.parse(r.change), template);
    saveEntities(db, worldId, entities);
    return entities;
  })();
}

const TRANSITIONS: Record<string, { from: EventStatus; to: EventStatus }> = {
  undo: { from: "applied", to: "undone" },
  redo: { from: "undone", to: "applied" },
  accept: { from: "pending", to: "applied" },
  reject: { from: "pending", to: "rejected" },
};

export function getEvent(db: DB, id: number): WorldEvent {
  const row = db.query<EventRow, [number]>("SELECT * FROM events WHERE id = ?").get(id);
  if (!row) throw new HttpError(404, "Event not found");
  return toEvent(row);
}

export function transitionEvent(db: DB, template: Template, id: number, action: string): WorldEvent {
  const t = TRANSITIONS[action];
  if (!t) throw new HttpError(400, `Unknown action: ${action}`);
  const ev = getEvent(db, id);
  if (ev.status !== t.from) throw new HttpError(409, `Event is ${ev.status}, cannot ${action}`);
  db.query("UPDATE events SET status = ? WHERE id = ?").run(t.to, id);
  rebuild(db, ev.worldId, template);
  return { ...ev, status: t.to };
}

/** Withdraws everything a message changed, used when the message is deleted or regenerated. */
export function retractMessageEvents(db: DB, worldId: string, template: Template, messageId: string): void {
  db.query("UPDATE events SET status = 'undone' WHERE message_id = ? AND status = 'applied'").run(messageId);
  db.query("UPDATE events SET status = 'rejected' WHERE message_id = ? AND status = 'pending'").run(messageId);
  rebuild(db, worldId, template);
}

/**
 * Withdraws what a message changed because its text is being replaced. Unlike an undo, there is nothing to redo: the
 * words those changes were read from are gone, so they are set aside as rejected and stay in the log as history.
 */
export function supersedeMessageEvents(db: DB, worldId: string, template: Template, messageId: string): void {
  db.query("UPDATE events SET status = 'rejected' WHERE message_id = ? AND status IN ('applied', 'pending', 'undone')").run(messageId);
  rebuild(db, worldId, template);
}

export function listEvents(
  db: DB,
  where: { worldId?: string; messageIds?: string[]; status?: EventStatus; limit?: number },
): WorldEvent[] {
  const clauses: string[] = [];
  const params: (string | number)[] = [];
  if (where.worldId) {
    clauses.push("world_id = ?");
    params.push(where.worldId);
  }
  if (where.status) {
    clauses.push("status = ?");
    params.push(where.status);
  }
  if (where.messageIds) {
    if (where.messageIds.length === 0) return [];
    clauses.push(`message_id IN (${where.messageIds.map(() => "?").join(",")})`);
    params.push(...where.messageIds);
  }
  const sql = `SELECT * FROM events WHERE ${clauses.join(" AND ") || "1"} ORDER BY id DESC LIMIT ?`;
  return db
    .query<EventRow, (string | number)[]>(sql)
    .all(...params, where.limit ?? 500)
    .map(toEvent)
    .reverse();
}
