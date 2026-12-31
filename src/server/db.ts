import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type DB = Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS worlds (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  template_id TEXT NOT NULL,
  premise TEXT NOT NULL DEFAULT '',
  style TEXT NOT NULL DEFAULT '',
  player_id TEXT,
  settings TEXT NOT NULL,
  created_at TEXT NOT NULL,
  -- Where a branched world came from, as JSON. NULL for a world that was not branched.
  origin TEXT,
  -- When the player deleted it. It stays in the bin, out of every list, until it is restored or cleared away.
  deleted_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  corrections TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '',
  summary_through TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  debug TEXT,
  created_at TEXT NOT NULL,
  -- Other versions of a reply, kept when it was regenerated: {"list":[{"content":…}],"current":n}. NULL when there is one.
  versions TEXT
);
CREATE INDEX IF NOT EXISTS messages_session ON messages(session_id, seq);

-- The event log is the source of truth. Rows are never updated except for status.
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  session_id TEXT,
  message_id TEXT,
  source TEXT NOT NULL,
  change TEXT NOT NULL,
  status TEXT NOT NULL,
  risk TEXT NOT NULL,
  confidence REAL,
  evidence TEXT,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_world ON events(world_id, id);

-- Characters' pictures. Kept beside the record, not in it: see portraits.ts.
CREATE TABLE IF NOT EXISTS portraits (
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  entity_id TEXT NOT NULL,
  mime TEXT NOT NULL,
  hash TEXT NOT NULL,
  image BLOB NOT NULL,
  PRIMARY KEY (world_id, entity_id)
);
CREATE INDEX IF NOT EXISTS events_message ON events(message_id);

-- Current state, derived by replaying applied events. Safe to drop and rebuild.
CREATE TABLE IF NOT EXISTS entities (
  id TEXT NOT NULL,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (world_id, id)
);
CREATE INDEX IF NOT EXISTS entities_world ON entities(world_id);

-- A checkpoint is a full copy of a world at one moment, so loading it cannot be affected by later edits.
CREATE TABLE IF NOT EXISTS checkpoints (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  auto INTEGER NOT NULL DEFAULT 0,
  messages INTEGER NOT NULL DEFAULT 0,
  bundle TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS checkpoints_world ON checkpoints(world_id, created_at);

-- Adventures being planned with the model, before they are woven into a world. See builder.ts.
CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY,
  world_id TEXT REFERENCES worlds(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Private worlds: each is kept in its own sealed file. This is all the main database knows of one: what to call it
-- while the shelf is locked, whether to list it then, and its key, sealed with the shelf key. See shelf.ts.
CREATE TABLE IF NOT EXISTS private_worlds (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  wrapped TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Vectors for recall by meaning, one per piece of narration, keyed by a hash of the text. Derived: safe to empty.
CREATE TABLE IF NOT EXISTS embeddings (
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  hash TEXT NOT NULL,
  vector BLOB NOT NULL,
  PRIMARY KEY (world_id, model, hash)
);
`;

function ensureColumn(db: DB, table: string, column: string, declaration: string): void {
  const have = db.query<{ name: string }, []>(`PRAGMA table_info(${table})`).all();
  if (!have.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${declaration}`);
}

export function openDb(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  return prepareDb(db);
}

/** Brings a database up to this version's tables and columns: one just opened, or a private world read back into memory. */
export function prepareDb(db: DB): DB {
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  // Columns added since the first release. A database made by an older version gains them here, losing nothing.
  ensureColumn(db, "messages", "versions", "TEXT");
  ensureColumn(db, "worlds", "origin", "TEXT");
  ensureColumn(db, "worlds", "deleted_at", "TEXT");
  ensureColumn(db, "sessions", "notes", "TEXT NOT NULL DEFAULT ''");
  return db;
}
