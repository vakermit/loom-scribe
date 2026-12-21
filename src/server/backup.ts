import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { DB } from "./db.ts";

/**
 * Copies of the whole database, made without being asked. One SQLite file holds every world, and a disk fault, a bad
 * migration or a mistaken delete would otherwise take all of them. A copy is made when the app starts if the newest
 * is more than a day old, and once a day while it runs. Nothing leaves the data folder.
 */
export const KEEP = 7;
export const EVERY_MS = 24 * 60 * 60 * 1000;

export interface Backup {
  name: string;
  bytes: number;
  /** When it was made, as an ISO time. */
  at: string;
  /** "auto" for the daily ones; "manual" and "before-restore" are kept apart and are never cleared away by the daily ones. */
  kind: string;
}

const NAME = /^loom-scribe-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-([a-z-]+))?\.db$/;

export const backupDir = (dataDir: string) => join(dataDir, "backups");

export function listBackups(dataDir: string): Backup[] {
  const dir = backupDir(dataDir);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((name) => {
      const m = name.match(NAME);
      if (!m) return undefined;
      return { name, bytes: statSync(join(dir, name)).size, at: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.000Z`, kind: m[7] ?? "auto" };
    })
    .filter((b): b is Backup => b !== undefined)
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/** Writes a consistent copy of the database as it is this moment, and clears away the oldest of its kind past the limit. */
export function makeBackup(db: DB, dataDir: string, kind = "auto", now = new Date()): Backup {
  const dir = backupDir(dataDir);
  mkdirSync(dir, { recursive: true });
  const stamp = now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const name = `loom-scribe-${stamp}${kind === "auto" ? "" : `-${kind}`}.db`;
  const path = join(dir, name);
  // Two in the same second: the newer one stands.
  rmSync(path, { force: true });
  // VACUUM INTO reads through SQLite itself, so the copy is whole even while the app is writing.
  db.query("VACUUM INTO ?").run(path);
  const mine = listBackups(dataDir).filter((b) => b.kind === kind);
  for (const old of mine.slice(KEEP)) rmSync(join(dir, old.name), { force: true });
  return listBackups(dataDir).find((b) => b.name === name)!;
}

/** Makes the daily copy when one is due. A database with no worlds in it is not worth a copy. */
export function backupIfDue(db: DB, dataDir: string, now = new Date()): Backup | undefined {
  const worlds = db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM worlds").get()?.n ?? 0;
  if (worlds === 0) return undefined;
  const newest = listBackups(dataDir).find((b) => b.kind === "auto");
  if (newest && now.getTime() - new Date(newest.at).getTime() < EVERY_MS) return undefined;
  return makeBackup(db, dataDir, "auto", now);
}

/**
 * Puts a backup in place of the live database. The app must not be running. What was there is first copied aside as
 * a "before-restore" backup, so a restore can itself be undone.
 */
export function restoreBackup(dataDir: string, file: string, openDb: (path: string) => DB, now = new Date()): Backup {
  const source = existsSync(file) ? file : join(backupDir(dataDir), file);
  if (!existsSync(source)) throw new Error(`No such backup: ${file}`);
  const live = join(dataDir, "loom-scribe.db");
  // Open the candidate first: a file that is not a Loom Scribe database must not replace one that is.
  const candidate = openDb(source);
  candidate.query("SELECT COUNT(*) FROM worlds").get();
  candidate.close();
  let kept: Backup | undefined;
  if (existsSync(live)) {
    const current = openDb(live);
    kept = makeBackup(current, dataDir, "before-restore", now);
    current.close();
  }
  for (const tail of ["-wal", "-shm"]) rmSync(live + tail, { force: true });
  copyFileSync(source, live);
  return kept ?? listBackups(dataDir)[0]!;
}
