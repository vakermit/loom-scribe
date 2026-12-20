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
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  corrections TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '',
  summary_through TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  debug TEXT,
  created_at TEXT NOT NULL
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

-- Vectors for recall by meaning, one per piece of narration, keyed by a hash of the text. Derived: safe to empty.
CREATE TABLE IF NOT EXISTS embeddings (
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  hash TEXT NOT NULL,
  vector BLOB NOT NULL,
  PRIMARY KEY (world_id, model, hash)
);
`;

export function openDb(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  return db;
}
