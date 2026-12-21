import type { World, WorldBundle } from "../shared/types.ts";
import type { DB } from "./db.ts";
import { listEvents, rebuild } from "./events.ts";
import { setCustomTypes, createWorld, getWorld, listMessages, listSessions, setNotes, setPins, updateWorld } from "./store.ts";
import { cleanCustomTypes, getTemplate, templateOf } from "./templates.ts";
import { exportPortraits, importPortraits } from "./portraits.ts";
import { HttpError, newId } from "./util.ts";

export function exportWorld(db: DB, worldId: string, withPortraits = false): WorldBundle {
  const sessions = listSessions(db, worldId);
  return {
    ...(withPortraits ? { portraits: exportPortraits(db, worldId) } : {}),
    format: "loom-scribe-world",
    version: 1,
    world: getWorld(db, worldId),
    events: listEvents(db, { worldId, limit: 1_000_000 }),
    sessions,
    messages: sessions.flatMap((s) => listMessages(db, s.id).map(({ events: _events, ...m }) => m)),
  };
}

function checked(bundle: WorldBundle): WorldBundle {
  if (bundle?.format !== "loom-scribe-world" || bundle.version !== 1 || !bundle.world) {
    throw new HttpError(400, "Not a Loom Scribe world bundle");
  }
  return bundle;
}

/** Writes a bundle's sessions, messages and events into a world, then rebuilds its entities. */
function writeContents(db: DB, worldId: string, bundle: WorldBundle, idFor: (old: string) => string): World {
  const sessionIds = new Map<string, string>();
  const messageIds = new Map<string, string>();
  for (const m of bundle.messages ?? []) messageIds.set(m.id, idFor(m.id));
  for (const s of bundle.sessions ?? []) {
    sessionIds.set(s.id, idFor(s.id));
    db.query("INSERT INTO sessions (id, world_id, title, corrections, summary, summary_through, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      sessionIds.get(s.id)!,
      worldId,
      s.title,
      JSON.stringify(s.corrections ?? []),
      s.summary ?? "",
      (s.summaryThrough && messageIds.get(s.summaryThrough)) ?? null,
      s.createdAt,
    );
    if (typeof s.notes === "string" && s.notes) setNotes(db, sessionIds.get(s.id)!, s.notes);
  }
  for (const m of bundle.messages ?? []) {
    const sessionId = sessionIds.get(m.sessionId);
    if (!sessionId) continue;
    db.query("INSERT INTO messages (id, session_id, role, content, debug, created_at, versions) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      messageIds.get(m.id)!,
      sessionId,
      m.role,
      m.content,
      m.debug ? JSON.stringify(m.debug) : null,
      m.createdAt,
      Array.isArray(m.versions) && m.versions.length > 1 ? JSON.stringify({ list: m.versions, current: m.version ?? m.versions.length - 1 }) : null,
    );
  }
  for (const e of bundle.events ?? []) {
    db.query(
      `INSERT INTO events (world_id, session_id, message_id, source, change, status, risk, confidence, evidence, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      worldId,
      (e.sessionId && sessionIds.get(e.sessionId)) ?? null,
      (e.messageId && messageIds.get(e.messageId)) ?? null,
      e.source,
      JSON.stringify(e.change),
      e.status,
      e.risk,
      e.confidence,
      e.evidence,
      e.summary,
      e.createdAt,
    );
  }
  const entities = rebuild(db, worldId, templateOf(getWorld(db, worldId)));
  importPortraits(db, worldId, bundle.portraits, (id) => entities.has(id));
  const playerId = bundle.world.playerId && entities.has(bundle.world.playerId) ? bundle.world.playerId : null;
  return updateWorld(db, worldId, { playerId });
}

/** Loads a bundle as a new world. Ids of sessions and messages are reissued so the same bundle can be imported twice. */
export function importWorld(db: DB, input: WorldBundle): World {
  const bundle = checked(input);
  const template = getTemplate(bundle.world.templateId);
  return db.transaction(() => {
    const world = createWorld(db, {
      name: bundle.world.name,
      templateId: template.id,
      premise: bundle.world.premise,
      style: bundle.world.style,
      settings: bundle.world.settings,
    });
    return writeContents(db, world.id, bundle, () => newId());
  })();
}

/** Puts a world back exactly as a bundle of that same world recorded it, keeping every id. */
export function restoreWorld(db: DB, worldId: string, input: WorldBundle): World {
  const bundle = checked(input);
  if (bundle.world.id !== worldId || bundle.world.templateId !== getWorld(db, worldId).templateId) {
    throw new HttpError(400, "This checkpoint belongs to a different world");
  }
  return db.transaction(() => {
    db.query("DELETE FROM sessions WHERE world_id = ?").run(worldId);
    db.query("DELETE FROM events WHERE world_id = ?").run(worldId);
    updateWorld(db, worldId, {
      name: bundle.world.name,
      premise: bundle.world.premise,
      style: bundle.world.style,
      settings: bundle.world.settings,
    });
    // The world's own types go back to what they were as well; a settings patch alone never changes them.
    setCustomTypes(db, worldId, cleanCustomTypes(bundle.world.settings?.customTypes, bundle.world.templateId));
    setPins(db, worldId, bundle.world.settings?.pinned);
    return writeContents(db, worldId, bundle, (old) => old);
  })();
}
