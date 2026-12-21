import type { Session, SessionBundle, World, WorldOverview } from "../shared/types.ts";
import { saveCheckpoint } from "./checkpoints.ts";
import type { DB } from "./db.ts";
import { loadEntities, rebuild } from "./events.ts";
import { addMessage, createSession, getSession, getWorld, listMessages, listSessions, listWorlds, setNotes, updateWorld } from "./store.ts";
import { templateOf } from "./templates.ts";
import { HttpError, clip, newId, now } from "./util.ts";

/** Every world with its sessions and how much has been written in each: what the Manage pages list. */
export function overview(db: DB): WorldOverview[] {
  const counts = new Map(
    db
      .query<{ session_id: string; n: number; last: string | null }, []>("SELECT session_id, COUNT(*) AS n, MAX(created_at) AS last FROM messages GROUP BY session_id")
      .all()
      .map((r) => [r.session_id, r]),
  );
  return listWorlds(db).map((world) => ({
    world,
    sessions: listSessions(db, world.id).map((session) => ({
      session,
      messages: counts.get(session.id)?.n ?? 0,
      lastAt: counts.get(session.id)?.last ?? null,
    })),
  }));
}

/** A story that began with the narrator (the sample world's first scene, a card's greeting) keeps that passage when it starts over. */
function openingOf(db: DB, sessionId: string | undefined): string | undefined {
  const first = sessionId ? listMessages(db, sessionId)[0] : undefined;
  return first?.role === "assistant" ? first.content : undefined;
}

/**
 * Removes what the story wrote into the record during these sessions. What was set up by hand, by a card or with the
 * world stays. The rows are deleted, not marked undone: the story they came from is gone, so there is nothing to redo.
 */
function forgetStoryChanges(db: DB, worldId: string, sessionId?: string): void {
  if (sessionId) {
    db.query("DELETE FROM events WHERE world_id = ? AND message_id IN (SELECT id FROM messages WHERE session_id = ?)").run(worldId, sessionId);
  } else {
    db.query("DELETE FROM events WHERE world_id = ? AND message_id IS NOT NULL").run(worldId);
  }
}

function afterForgetting(db: DB, world: World): void {
  const entities = rebuild(db, world.id, templateOf(world));
  // A player character the story itself introduced is gone with the story.
  if (world.playerId && !entities.has(world.playerId)) updateWorld(db, world.id, { playerId: null });
}

/** Starts a world's story over: every session goes, the record returns to how it was set up, and one empty session is left. */
export function resetWorld(db: DB, worldId: string): World {
  const world = getWorld(db, worldId);
  return db.transaction(() => {
    saveCheckpoint(db, worldId, "Before resetting the world", true);
    const opening = openingOf(db, listSessions(db, worldId)[0]?.id);
    forgetStoryChanges(db, worldId);
    db.query("DELETE FROM sessions WHERE world_id = ?").run(worldId);
    afterForgetting(db, world);
    const session = createSession(db, worldId);
    if (opening) addMessage(db, session.id, "assistant", opening);
    return getWorld(db, worldId);
  })();
}

/** Empties one session and takes back what it changed in the record. Other sessions are untouched. */
export function resetSession(db: DB, sessionId: string): Session {
  const session = getSession(db, sessionId);
  const world = getWorld(db, session.worldId);
  return db.transaction(() => {
    saveCheckpoint(db, world.id, clip(`Before resetting "${session.title}"`, 80), true);
    const opening = openingOf(db, sessionId);
    forgetStoryChanges(db, world.id, sessionId);
    db.query("DELETE FROM messages WHERE session_id = ?").run(sessionId);
    db.query("UPDATE sessions SET summary = '', summary_through = NULL, corrections = '[]' WHERE id = ?").run(sessionId);
    afterForgetting(db, world);
    if (opening) addMessage(db, sessionId, "assistant", opening);
    return getSession(db, sessionId);
  })();
}

/** Deletes a session and takes back what it changed in the record. */
export function removeSession(db: DB, sessionId: string): void {
  const session = getSession(db, sessionId);
  const world = getWorld(db, session.worldId);
  db.transaction(() => {
    saveCheckpoint(db, world.id, clip(`Before deleting "${session.title}"`, 80), true);
    forgetStoryChanges(db, world.id, sessionId);
    db.query("DELETE FROM sessions WHERE id = ?").run(sessionId);
    afterForgetting(db, world);
  })();
}

/** One session's text: its messages, title and running summary. The record is not part of it. */
export function exportSession(db: DB, sessionId: string): SessionBundle {
  const session = getSession(db, sessionId);
  const world = getWorld(db, session.worldId);
  return {
    format: "loom-scribe-session",
    version: 1,
    world: { name: world.name, templateId: world.templateId },
    session: { title: session.title, summary: session.summary, summaryThrough: session.summaryThrough, createdAt: session.createdAt, ...(session.notes ? { notes: session.notes } : {}) },
    messages: listMessages(db, sessionId).map((m) => ({ id: m.id, role: m.role, content: m.content, createdAt: m.createdAt })),
  };
}

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** Text that would otherwise be read as Markdown structure is kept as plain words: a line opening with #, or a rule. */
const plain = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/^(\s*)(#{1,6}\s)/, "$1\\$2").replace(/^(\s*)(([-*_])(?:\s*\3){2,}\s*)$/, "$1\\$2"))
    .join("\n")
    .trim();

/**
 * One session as a story to read: a Markdown file with the narration as prose and the player's turns set apart as
 * quotations under their character's name. It holds the text as it stands now, with the version of each reply that
 * is showing, and nothing of the record, the prompts or the settings.
 */
export function sessionStory(db: DB, sessionId: string): { title: string; world: string; markdown: string } {
  const session = getSession(db, sessionId);
  const world = getWorld(db, session.worldId);
  const player = world.playerId ? loadEntities(db, world.id).get(world.playerId)?.name : undefined;
  const messages = listMessages(db, sessionId).filter((m) => m.content.trim());
  const first = messages[0]?.createdAt ?? session.createdAt;
  const last = messages.at(-1)?.createdAt ?? session.createdAt;
  const days = DAY.format(new Date(first)) === DAY.format(new Date(last)) ? DAY.format(new Date(first)) : `${DAY.format(new Date(first))} to ${DAY.format(new Date(last))}`;
  const parts: string[] = [`# ${plain(session.title) || "Untitled"}`, `*${plain(world.name)}* \u00b7 ${days}`, "---"];
  for (const m of messages) {
    if (m.role === "user") {
      const lines = plain(m.content).split("\n");
      // The name goes on the first line of the turn; the rest follows inside the same quotation.
      parts.push(lines.map((line, i) => `> ${i === 0 ? `**${player ?? "You"}:** ` : ""}${line}`.trimEnd()).join("\n"));
    } else parts.push(plain(m.content));
  }
  if (messages.length === 0) parts.push("*Nothing has been written in this session yet.*");
  return { title: session.title, world: world.name, markdown: `${parts.join("\n\n")}\n` };
}

/**
 * Adds an exported session to a world as a new session. Only the text comes across: what that story changed in its own
 * world's record is not replayed here, since the two records need not hold the same characters or places.
 */
export function importSession(db: DB, worldId: string, bundle: SessionBundle): Session {
  if (bundle?.format !== "loom-scribe-session" || bundle.version !== 1 || !bundle.session || !Array.isArray(bundle.messages)) {
    throw new HttpError(400, "Not a Loom Scribe session file");
  }
  for (const m of bundle.messages) {
    if ((m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") throw new HttpError(400, "This session file has a message that cannot be read");
  }
  getWorld(db, worldId);
  return db.transaction(() => {
    const id = newId();
    const ids = new Map(bundle.messages.map((m) => [m.id, newId()]));
    db.query("INSERT INTO sessions (id, world_id, title, corrections, summary, summary_through, created_at) VALUES (?, ?, ?, '[]', ?, ?, ?)").run(
      id,
      worldId,
      clip(String(bundle.session.title ?? "").trim(), 80) || "Imported session",
      typeof bundle.session.summary === "string" ? bundle.session.summary : "",
      (bundle.session.summaryThrough && ids.get(bundle.session.summaryThrough)) ?? null,
      now(),
    );
    if (typeof bundle.session.notes === "string" && bundle.session.notes) setNotes(db, id, bundle.session.notes);
    for (const m of bundle.messages) {
      db.query("INSERT INTO messages (id, session_id, role, content, debug, created_at) VALUES (?, ?, ?, ?, NULL, ?)").run(
        ids.get(m.id)!,
        id,
        m.role,
        m.content,
        typeof m.createdAt === "string" ? m.createdAt : now(),
      );
    }
    return getSession(db, id);
  })();
}
