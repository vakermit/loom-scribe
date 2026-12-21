import type { Change, Template, Timeline, TimelineDay } from "../shared/types.ts";
import type { DB } from "./db.ts";
import { type EntityMap, applyChange } from "./events.ts";

/**
 * The record's changes laid out by the story's own clock: what happened on Day 1, what happened the night after.
 *
 * Nothing new is stored for this. The log already holds every change in order, and the clock's changes are among
 * them, so replaying the log gives the day and the time of day each change belongs to. Only changes that came out
 * of the story are shown (those tied to a message); setting up the world is not part of its history.
 */
interface Row {
  session_id: string | null;
  message_id: string | null;
  change: string;
  summary: string;
}

export function timeline(db: DB, worldId: string, template: Template): Timeline {
  if (!template.types.clock) return { kept: false, days: [] };
  const rows = db
    .query<Row, [string]>("SELECT session_id, message_id, change, summary FROM events WHERE world_id = ? AND status = 'applied' ORDER BY id")
    .all(worldId);
  const entities: EntityMap = new Map();
  const days: TimelineDay[] = [];
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const now = () => {
    for (const e of entities.values()) if (e.type === "clock") return { day: text(e.data.day), time: text(e.data.time_of_day) };
    return undefined;
  };

  for (let i = 0; i < rows.length; ) {
    // One exchange's changes are taken together, and placed where the clock stands once all of them are in: a reply
    // that sleeps through the night and wakes to a knock belongs to the morning.
    const first = rows[i]!;
    let j = i;
    const changes: string[] = [];
    const clockSaid: string[] = [];
    while (j < rows.length && rows[j]!.message_id === first.message_id && (first.message_id !== null || j === i)) {
      const change = JSON.parse(rows[j]!.change) as Change;
      const was = entities.get(change.entityId)?.type;
      applyChange(entities, worldId, change, template);
      if (was === "clock" || entities.get(change.entityId)?.type === "clock") clockSaid.push(rows[j]!.summary);
      else changes.push(rows[j]!.summary);
      j++;
    }
    i = j;
    const at = now();
    if (first.message_id === null || !at) continue;
    // Time passing with nothing else recorded is still something that happened.
    const shown = changes.length > 0 ? changes : clockSaid;
    if (shown.length === 0) continue;
    const dayName = at.day || "Day not recorded";
    let day = days.at(-1);
    if (!day || day.day !== dayName) days.push((day = { day: dayName, parts: [] }));
    let part = day.parts.at(-1);
    if (!part || part.time !== at.time) day.parts.push((part = { time: at.time, entries: [] }));
    part.entries.push({ sessionId: first.session_id, messageId: first.message_id, changes: shown });
  }
  return { kept: now() !== undefined, days };
}
