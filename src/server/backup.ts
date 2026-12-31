import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { Database } from "bun:sqlite";
import { basename, dirname, join } from "node:path";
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

const privateDir = (dataDir: string) => join(dataDir, "private");
/** Beside each backup, a folder with the private worlds' sealed files as they were: still sealed. */
const privateCopy = (dataDir: string, name: string) => join(backupDir(dataDir), name.replace(/\.db$/, ".private"));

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
  // The private worlds' files go along as they are: sealed, so the copy holds nothing readable.
  const sealed = existsSync(privateDir(dataDir)) ? readdirSync(privateDir(dataDir)).filter((f) => f.endsWith(".loomw")) : [];
  rmSync(privateCopy(dataDir, name), { recursive: true, force: true });
  if (sealed.length > 0) {
    mkdirSync(privateCopy(dataDir, name), { recursive: true });
    for (const f of sealed) copyFileSync(join(privateDir(dataDir), f), join(privateCopy(dataDir, name), f));
  }
  const mine = listBackups(dataDir).filter((b) => b.kind === kind);
  for (const old of mine.slice(KEEP)) {
    rmSync(join(dir, old.name), { force: true });
    rmSync(privateCopy(dataDir, old.name), { recursive: true, force: true });
  }
  return listBackups(dataDir).find((b) => b.name === name)!;
}

/** Makes the daily copy when one is due. A database with no worlds in it is not worth a copy. */
export function backupIfDue(db: DB, dataDir: string, now = new Date()): Backup | undefined {
  const worlds = db.query<{ n: number }, []>("SELECT (SELECT COUNT(*) FROM worlds) + (SELECT COUNT(*) FROM private_worlds) AS n").get()?.n ?? 0;
  if (worlds === 0) return undefined;
  const newest = listBackups(dataDir).find((b) => b.kind === "auto");
  if (newest && now.getTime() - new Date(newest.at).getTime() < EVERY_MS) return undefined;
  return makeBackup(db, dataDir, "auto", now);
}

/**
 * Puts a backup in place of the live database. The app must not be running. What was there is first copied aside as
 * a "before-restore" backup, so a restore can itself be undone.
 */
export function restoreBackup(dataDir: string, file: string, openDb: (path: string) => DB, now = new Date()): Backup & { leftOut: number } {
  const source = existsSync(file) ? file : join(backupDir(dataDir), file);
  if (!existsSync(source)) throw new Error(`No such backup: ${file}`);
  const live = join(dataDir, "loom-scribe.db");
  // Open the candidate first: a file that is not a Loom Scribe database must not replace one that is.
  const candidate = openDb(source);
  candidate.query("SELECT COUNT(*) FROM worlds").get();
  candidate.close();
  let kept: Backup | undefined;
  // The private worlds as they are now: their stubs hold the keys to the sealed files, which a restore does not roll back.
  let shelf: { value: string } | null = null;
  let stubs: Record<string, unknown>[] = [];
  if (existsSync(live)) {
    const current = openDb(live);
    shelf = current.query<{ value: string }, []>("SELECT value FROM settings WHERE key = 'shelf'").get();
    stubs = current.query<Record<string, unknown>, []>("SELECT * FROM private_worlds").all();
    kept = makeBackup(current, dataDir, "before-restore", now);
    current.close();
  }
  for (const tail of ["-wal", "-shm"]) removeSoon(live + tail);
  copyFileSync(source, live);
  const leftOut = keepPrivateWorlds(dataDir, live, source, openDb, shelf, stubs);
  return { ...(kept ?? listBackups(dataDir)[0]!), leftOut };
}

/** Removes a file that Windows (or a virus scanner) may hold for a moment after it was closed. */
function removeSoon(path: string): void {
  for (let tries = 0; ; tries++) {
    try {
      rmSync(path, { force: true });
      return;
    } catch (err) {
      if (tries >= 40 || (err as { code?: string }).code !== "EBUSY") throw err;
      Bun.sleepSync(50);
    }
  }
}

/**
 * After a restore: the private worlds of now stay private, and a world that is private now is left out of the restored
 * copy, which may hold it from before it was made private. A world private in the backup and gone since comes back
 * from the sealed copy beside the backup, when there is one. Returns how many plain copies were left out.
 */
function keepPrivateWorlds(dataDir: string, live: string, source: string, openDb: (path: string) => DB, shelf: { value: string } | null, stubs: Record<string, unknown>[]): number {
  const db = openDb(live);
  try {
    db.exec("PRAGMA secure_delete = ON");
    let leftOut = 0;
    db.transaction(() => {
      if (shelf) db.query("INSERT INTO settings (key, value) VALUES ('shelf', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(shelf.value);
      for (const s of stubs) {
        leftOut += db.query("DELETE FROM worlds WHERE id = ?").run(s.id as string).changes;
        const cols = Object.keys(s);
        db.query(`INSERT OR REPLACE INTO private_worlds (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...(cols.map((c) => s[c]) as never[]));
      }
      // Private in the backup, gone now: back from the sealed copy if it was kept, otherwise its stub opens nothing.
      const copy = join(dirname(source), basename(source).replace(/\.db$/, ".private"));
      for (const { id } of db.query<{ id: string }, []>("SELECT id FROM private_worlds").all()) {
        if (existsSync(join(privateDir(dataDir), `${id}.loomw`))) continue;
        if (existsSync(join(copy, `${id}.loomw`))) {
          mkdirSync(privateDir(dataDir), { recursive: true });
          copyFileSync(join(copy, `${id}.loomw`), join(privateDir(dataDir), `${id}.loomw`));
        } else db.query("DELETE FROM private_worlds WHERE id = ?").run(id);
      }
    })();
    if (leftOut > 0) db.exec("VACUUM");
    return leftOut;
  } finally {
    db.close();
  }
}

/** The backups that hold this world in plain form: made before it was private. */
export function backupsHolding(dataDir: string, worldId: string): Backup[] {
  return listBackups(dataDir).filter((b) => {
    try {
      const db = new Database(join(backupDir(dataDir), b.name), { readonly: true });
      try {
        return db.query("SELECT 1 FROM worlds WHERE id = ?").get(worldId) !== null;
      } finally {
        db.close();
      }
    } catch {
      return false;
    }
  });
}

/** Deletes backups by name, with the sealed copies beside them. */
export function deleteBackups(dataDir: string, names: string[]): void {
  for (const name of names) {
    rmSync(join(backupDir(dataDir), name), { force: true });
    rmSync(privateCopy(dataDir, name), { recursive: true, force: true });
  }
}
