import type { Checkpoint, World, WorldBundle } from "../shared/types.ts";
import { exportWorld, restoreWorld } from "./bundle.ts";
import type { DB } from "./db.ts";
import { getWorld } from "./store.ts";
import { clip, HttpError, newId, now } from "./util.ts";

interface Row {
  id: string;
  world_id: string;
  name: string;
  auto: number;
  messages: number;
  bundle: string;
  created_at: string;
}

const COLUMNS = "id, world_id, name, auto, messages, created_at";
const AUTO_KEPT = 5;

const toCheckpoint = (r: Omit<Row, "bundle">): Checkpoint => ({
  id: r.id,
  worldId: r.world_id,
  name: r.name,
  auto: r.auto === 1,
  messages: r.messages,
  createdAt: r.created_at,
});

export function listCheckpoints(db: DB, worldId: string): Checkpoint[] {
  return db
    .query<Omit<Row, "bundle">, [string]>(`SELECT ${COLUMNS} FROM checkpoints WHERE world_id = ? ORDER BY created_at DESC, rowid DESC`)
    .all(worldId)
    .map(toCheckpoint);
}

/** Saves the whole world as it stands: record, sessions and messages. */
export function saveCheckpoint(db: DB, worldId: string, name: string, auto = false): Checkpoint {
  const bundle = exportWorld(db, worldId);
  const id = newId();
  db.query("INSERT INTO checkpoints (id, world_id, name, auto, messages, bundle, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    id,
    worldId,
    clip(name.trim(), 80) || `Checkpoint ${now().slice(0, 16).replace("T", " ")}`,
    auto ? 1 : 0,
    bundle.messages.length,
    JSON.stringify(bundle),
    now(),
  );
  if (auto) {
    // Automatic saves are a safety net, not an archive: only the newest few are kept.
    db.query(
      `DELETE FROM checkpoints WHERE world_id = ? AND auto = 1 AND id NOT IN
       (SELECT id FROM checkpoints WHERE world_id = ? AND auto = 1 ORDER BY created_at DESC, rowid DESC LIMIT ${AUTO_KEPT})`,
    ).run(worldId, worldId);
  }
  return toCheckpoint(db.query<Omit<Row, "bundle">, [string]>(`SELECT ${COLUMNS} FROM checkpoints WHERE id = ?`).get(id)!);
}

/** Returns the world to a checkpoint. The state being left is saved first, so a load can always be taken back. */
export function loadCheckpoint(db: DB, id: string): World {
  const row = db.query<Row, [string]>("SELECT * FROM checkpoints WHERE id = ?").get(id);
  if (!row) throw new HttpError(404, "Checkpoint not found");
  getWorld(db, row.world_id);
  return db.transaction(() => {
    saveCheckpoint(db, row.world_id, `Before loading "${row.name}"`, true);
    return restoreWorld(db, row.world_id, JSON.parse(row.bundle) as WorldBundle);
  })();
}

export function deleteCheckpoint(db: DB, id: string): string {
  const row = db.query<{ world_id: string }, [string]>("SELECT world_id FROM checkpoints WHERE id = ?").get(id);
  if (!row) throw new HttpError(404, "Checkpoint not found");
  db.query("DELETE FROM checkpoints WHERE id = ?").run(id);
  return row.world_id;
}
