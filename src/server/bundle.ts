import type { World, WorldBundle } from "../shared/types.ts";
import type { DB } from "./db.ts";
import { listEvents, rebuild } from "./events.ts";
import { createWorld, getWorld, listMessages, listSessions, updateWorld } from "./store.ts";
import { getTemplate } from "./templates.ts";
import { HttpError, newId } from "./util.ts";

export function exportWorld(db: DB, worldId: string): WorldBundle {
  const sessions = listSessions(db, worldId);
  return {
    format: "loom-scribe-world",
    version: 1,
    world: getWorld(db, worldId),
    events: listEvents(db, { worldId, limit: 1_000_000 }),
    sessions,
    messages: sessions.flatMap((s) => listMessages(db, s.id).map(({ events: _events, ...m }) => m)),
  };
}

/** Loads a bundle as a new world. Ids of sessions and messages are reissued so the same bundle can be imported twice. */
export function importWorld(db: DB, bundle: WorldBundle): World {
  if (bundle?.format !== "loom-scribe-world" || bundle.version !== 1 || !bundle.world) {
    throw new HttpError(400, "Not a Loom Scribe world bundle");
  }
  const template = getTemplate(bundle.world.templateId);
  return db.transaction(() => {
    const world = createWorld(db, {
      name: bundle.world.name,
      templateId: template.id,
      premise: bundle.world.premise,
      style: bundle.world.style,
      settings: bundle.world.settings,
    });
    const sessionIds = new Map<string, string>();
    const messageIds = new Map<string, string>();
    for (const s of bundle.sessions ?? []) {
      sessionIds.set(s.id, newId());
      db.query("INSERT INTO sessions (id, world_id, title, corrections, created_at) VALUES (?, ?, ?, ?, ?)").run(
        sessionIds.get(s.id)!,
        world.id,
        s.title,
        JSON.stringify(s.corrections ?? []),
        s.createdAt,
      );
    }
    for (const m of bundle.messages ?? []) {
      const sessionId = sessionIds.get(m.sessionId);
      if (!sessionId) continue;
      messageIds.set(m.id, newId());
      db.query("INSERT INTO messages (id, session_id, role, content, debug, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
        messageIds.get(m.id)!,
        sessionId,
        m.role,
        m.content,
        m.debug ? JSON.stringify(m.debug) : null,
        m.createdAt,
      );
    }
    for (const e of bundle.events ?? []) {
      db.query(
        `INSERT INTO events (world_id, session_id, message_id, source, change, status, risk, confidence, evidence, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        world.id,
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
    const entities = rebuild(db, world.id, template);
    const playerId = bundle.world.playerId && entities.has(bundle.world.playerId) ? bundle.world.playerId : null;
    return updateWorld(db, world.id, { playerId });
  })();
}
