/**
 * The shelf of private worlds. Each private world lives in its own sealed file, and while the shelf is unlocked it is
 * read into memory, used there, and sealed back to its file every few seconds when it has changed. The main database
 * keeps only a stub: an id, what to call the world while locked, whether to list it then, and its key, sealed with the
 * shelf key. The shelf key is sealed with a key made from the password, and again with one made from the recovery key.
 *
 * Requests about a private world run "inside" it: `scope` holds its database, and the app's database handle reads
 * through to whichever database the request is in (see `routedDb`). Settings always stay in the main database.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { Database } from "bun:sqlite";
import { randomBytes, randomInt } from "node:crypto";
import { openDb, prepareDb, type DB } from "./db.ts";
import { getWorld } from "./store.ts";
export { homeDb, MAIN, routedDb } from "./routed.ts";
import { HttpError, now } from "./util.ts";
import { cappedKdf, deriveKey, KDF, newKey, newRecoveryKey, normalizeRecoveryKey, passwordProblem, seal, unseal, type KdfParams, type SealedStore } from "./vault.ts";
import type { World } from "../shared/types.ts";

/** Tables holding a world's rows, in an order that keeps every reference pointing at a row already copied. */
const WORLD_TABLES: [string, string][] = [
  ["worlds", "id = ?"],
  ["sessions", "world_id = ?"],
  ["messages", "session_id IN (SELECT id FROM sessions WHERE world_id = ?)"],
  ["events", "world_id = ?"],
  ["portraits", "world_id = ?"],
  ["entities", "world_id = ?"],
  ["checkpoints", "world_id = ?"],
  ["drafts", "world_id = ?"],
  ["embeddings", "world_id = ?"],
];

/** Copies one world, row for row with the same ids, from one database to another. */
export function copyWorld(from: DB, to: DB, worldId: string): void {
  to.transaction(() => {
    for (const [table, where] of WORLD_TABLES) {
      for (const row of from.query<Record<string, unknown>, [string]>(`SELECT * FROM ${table} WHERE ${where}`).all(worldId)) {
        const cols = Object.keys(row);
        to.query(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...(cols.map((c) => row[c]) as never[]));
      }
    }
  })();
}

const SHELF_AAD = "loom-scribe shelf key";
const RECOVERY_AAD = "loom-scribe shelf key, recovery";
const worldKeyAad = (id: string) => `loom-scribe world key ${id}`;
const fileAad = (id: string) => `loom-scribe world file ${id}`;

export const LOCKED = "This world is private. Unlock your private worlds to open it.";

interface ShelfRecord {
  v: 1;
  kdf: KdfParams;
  salt: string;
  key: string;
  rsalt: string;
  rkey: string;
  made: string;
}

interface Stub {
  id: string;
  label: string;
  hidden: number;
  wrapped: string;
  created_at: string;
}

interface Opened {
  db: DB;
  key: Buffer;
  /** The database's change count when it was last sealed to its file. */
  saved: number;
}

export interface ShelfWorld {
  id: string;
  /** What it is called while the shelf is locked. */
  label: string;
  hidden: boolean;
  /** Its own name: only while unlocked. */
  name?: string;
}

export interface ShelfStatus {
  setUp: boolean;
  unlocked: boolean;
  idleMinutes: number;
  /** Hidden worlds are left out while the shelf is locked. */
  worlds: ShelfWorld[];
  where: string;
  /** Asked from a remote device, which cannot unlock and is let in only while the computer shares its unlock. */
  remote?: boolean;
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const unb64 = (s: string) => Buffer.from(s, "base64");
const changes = (db: DB) => db.query<{ n: number }, []>("SELECT total_changes() AS n").get()!.n;

export class Shelf {
  /** The private world the current request is in, and its database. */
  readonly scope = new AsyncLocalStorage<{ id: string; db: DB } | undefined>();
  private key: Buffer | undefined;
  private tokens = new Set<string>();
  private opened = new Map<string, Opened>();
  private failures = 0;
  private lastActive = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  /** Requests in a private world still running, such as a turn streaming its reply. */
  private leases = 0;
  /** Locking is waiting for those to finish: no new request gets in meanwhile. */
  private closing = false;
  private lockHooks: (() => void)[] = [];
  readonly idleMinutes: number;

  constructor(
    private main: DB,
    private store: SealedStore,
    private options: { idleMinutes?: number; now?: () => number; kdf?: KdfParams } = {},
  ) {
    this.idleMinutes = options.idleMinutes ?? 30;
    // What is deleted from the main database is overwritten, not just marked free.
    main.exec("PRAGMA secure_delete = ON");
  }

  private clock = () => (this.options.now ?? Date.now)();

  private record(): ShelfRecord | undefined {
    const row = this.main.query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?").get("shelf");
    return row ? (JSON.parse(row.value) as ShelfRecord) : undefined;
  }

  private saveRecord(r: ShelfRecord): void {
    this.main.query("INSERT INTO settings (key, value) VALUES ('shelf', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(r));
  }

  private stubs(): Stub[] {
    return this.main.query<Stub, []>("SELECT * FROM private_worlds ORDER BY created_at").all();
  }

  private stub(id: string): Stub | undefined {
    return this.main.query<Stub, [string]>("SELECT * FROM private_worlds WHERE id = ?").get(id) ?? undefined;
  }

  get unlocked(): boolean {
    return this.key !== undefined;
  }

  get setUp(): boolean {
    return this.record() !== undefined;
  }

  isPrivate(id: string): boolean {
    return this.stub(id) !== undefined;
  }

  hasPrivate(): boolean {
    return this.main.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM private_worlds").get()!.n > 0;
  }

  /** What the shelf holds, as a tab may see it: `mine` is whether that tab has unlocked it. */
  status(mine: boolean): ShelfStatus {
    const open = mine && this.unlocked;
    const worlds = this.stubs()
      .filter((s) => open || !s.hidden)
      .map((s) => ({ id: s.id, label: s.label, hidden: !!s.hidden, ...(open ? { name: this.worldOf(s.id)?.name } : {}) }));
    return { setUp: this.setUp, unlocked: open, idleMinutes: this.idleMinutes, worlds, where: this.store.where };
  }

  private issue(): string {
    const token = randomBytes(32).toString("hex");
    this.tokens.add(token);
    this.touch();
    return token;
  }

  /** True for a token this shelf gave out since it was last unlocked. */
  checkToken(token: string | null | undefined): boolean {
    return !!token && this.tokens.has(token) && this.inUse();
  }

  /** True while unlocked and not locking, counted as use: for a device the unlock is shared with. */
  inUse(): boolean {
    if (!this.key || this.closing) return false;
    this.touch();
    return true;
  }

  /** Counts as use, for the idle lock. */
  touch(): void {
    this.lastActive = this.clock();
  }

  private kdf(): KdfParams {
    return this.options.kdf ?? KDF;
  }

  async setUpShelf(password: string): Promise<{ recoveryKey: string; token: string }> {
    if (this.record()) throw new HttpError(409, "Private worlds already have a password. Change it instead.");
    const problem = passwordProblem(password);
    if (problem) throw new HttpError(400, problem);
    const shelfKey = newKey();
    const recoveryKey = newRecoveryKey();
    const salt = randomBytes(16);
    const rsalt = randomBytes(16);
    const kdf = this.kdf();
    const [kek, rkek] = await Promise.all([deriveKey(password, salt, kdf), deriveKey(recoveryKey, rsalt, kdf)]);
    this.saveRecord({ v: 1, kdf, salt: b64(salt), key: b64(seal(kek, shelfKey, SHELF_AAD)), rsalt: b64(rsalt), rkey: b64(seal(rkek, shelfKey, RECOVERY_AAD)), made: now() });
    this.key = shelfKey;
    return { recoveryKey, token: this.issue() };
  }

  /** Opens the shelf with the password or the recovery key, and gives a token for this browser tab. */
  async unlock(secret: { password?: string; recoveryKey?: string }): Promise<string> {
    const r = this.record();
    if (!r) throw new HttpError(404, "There are no private worlds yet.");
    // Each wrong guess already costs a fifth of a second; after a few, they cost more.
    if (this.failures >= 3) await Bun.sleep(Math.min(1000 * (this.failures - 2), 10_000));
    const kdf = cappedKdf(r.kdf);
    let shelfKey: Buffer | undefined;
    try {
      if (typeof secret.password === "string" && secret.password) shelfKey = unseal(await deriveKey(secret.password, unb64(r.salt), kdf), unb64(r.key), SHELF_AAD);
      else if (typeof secret.recoveryKey === "string" && secret.recoveryKey) shelfKey = unseal(await deriveKey(normalizeRecoveryKey(secret.recoveryKey), unb64(r.rsalt), kdf), unb64(r.rkey), RECOVERY_AAD);
    } catch {
      shelfKey = undefined;
    }
    if (!shelfKey) {
      this.failures++;
      throw new HttpError(401, secret.recoveryKey ? "That recovery key does not open your private worlds." : "That password does not open your private worlds.");
    }
    this.failures = 0;
    this.key ??= shelfKey;
    return this.issue();
  }

  /** A new password, while unlocked. The recovery key stays the same. */
  async changePassword(password: string): Promise<void> {
    const r = this.record();
    if (!r || !this.key) throw new HttpError(423, "Unlock your private worlds first.");
    const problem = passwordProblem(password);
    if (problem) throw new HttpError(400, problem);
    const salt = randomBytes(16);
    const kdf = this.kdf();
    this.saveRecord({ ...r, kdf, salt: b64(salt), key: b64(seal(await deriveKey(password, salt, kdf), this.key, SHELF_AAD)) });
  }

  /** Holds the shelf open while a request runs in a private world; call what it returns when the request is done. */
  lease(): () => void {
    this.leases++;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.leases--;
      this.touch();
    };
  }

  /** Called after each lock, for what must end with it. */
  onLock(fn: () => void): void {
    this.lockHooks.push(fn);
  }

  /**
   * Seals every open world to its file, forgets the keys, and ends every tab's unlock. A turn still running is let
   * finish first, up to `waitMs`, so that what it writes is sealed too.
   */
  async lock(waitMs = 120_000): Promise<void> {
    if (!this.key) return;
    this.closing = true;
    const until = this.clock() + waitMs;
    while (this.leases > 0 && this.clock() < until) await Bun.sleep(100);
    try {
      this.closeAll();
    } finally {
      this.closing = false;
    }
    for (const fn of this.lockHooks) {
      try {
        fn();
      } catch {
        // What a hook does is its own business; the lock has happened.
      }
    }
  }

  private closeAll(): void {
    this.saveChanged();
    for (const o of this.opened.values()) {
      o.db.close();
      o.key.fill(0);
    }
    this.opened.clear();
    this.key?.fill(0);
    this.key = undefined;
    this.tokens.clear();
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private worldKey(stub: Stub): Buffer {
    if (!this.key) throw new HttpError(423, LOCKED);
    return unseal(this.key, unb64(stub.wrapped), worldKeyAad(stub.id));
  }

  /** The private world's database, read from its sealed file the first time it is asked for. */
  dbFor(id: string): DB {
    const have = this.opened.get(id);
    if (have) return have.db;
    const stub = this.stub(id);
    if (!stub) throw new HttpError(404, "World not found");
    const key = this.worldKey(stub);
    for (const bytes of this.store.read(id)) {
      let plain: Buffer;
      try {
        plain = unseal(key, bytes, fileAad(id));
      } catch {
        // Damaged or cut short: try the version before.
        continue;
      }
      const db = prepareDb(Database.deserialize(plain));
      this.opened.set(id, { db, key, saved: changes(db) });
      this.startTimer();
      return db;
    }
    throw new HttpError(500, "This private world's file is missing or damaged, so it cannot be opened.");
  }

  private worldOf(id: string): World | undefined {
    try {
      return getWorld(this.dbFor(id), id);
    } catch {
      return undefined;
    }
  }

  /** The private worlds that can be opened now, as worlds. */
  openWorlds(): World[] {
    if (!this.key) return [];
    return this.stubs().flatMap((s) => {
      const w = this.worldOf(s.id);
      return w ? [{ ...w, private: true }] : [];
    });
  }

  /** The databases of the private worlds that can be opened now. */
  openDbs(): { id: string; db: DB }[] {
    if (!this.key) return [];
    return this.stubs().flatMap((s) => {
      try {
        return [{ id: s.id, db: this.dbFor(s.id) }];
      } catch {
        return [];
      }
    });
  }

  /** Runs `fn` inside the private world: the app's database handle reads and writes its database meanwhile. */
  within<T>(id: string, fn: () => T): T {
    return this.scope.run({ id, db: this.dbFor(id) }, fn);
  }

  /** Runs `fn` outside any private world, in the main database. */
  outside<T>(fn: () => T): T {
    return this.scope.run(undefined, fn);
  }

  /** The private world the current request is in, if it is in one. */
  current(): string | undefined {
    return this.scope.getStore()?.id;
  }

  /** What a private world is called while locked, and whether it is listed then; nothing for a world that is not private. */
  cover(id: string): { label: string; hidden: boolean } | null {
    const s = this.stub(id);
    return s ? { label: s.label, hidden: !!s.hidden } : null;
  }

  private startTimer(): void {
    this.timer ??= setInterval(() => {
      try {
        this.saveChanged();
        if (this.key && this.leases === 0 && this.idleMinutes > 0 && this.clock() - this.lastActive > this.idleMinutes * 60_000) void this.lock();
      } catch (err) {
        // Said without the story: only that sealing failed.
        console.error("[loom-scribe] could not seal a private world:", err instanceof Error ? err.message : "unknown error");
      }
    }, 3000);
    this.timer.unref?.();
  }

  private save(id: string): void {
    const o = this.opened.get(id);
    if (!o) return;
    this.store.write(id, seal(o.key, o.db.serialize(), fileAad(id)));
    o.saved = changes(o.db);
  }

  /** Seals each open world that changed since it was last sealed. */
  saveChanged(): void {
    for (const [id, o] of this.opened) if (changes(o.db) !== o.saved) this.save(id);
  }

  /**
   * Moves a world out of the main database into its own sealed file. The main database overwrites what it deletes and
   * is compacted afterwards, so the story is not left in its free pages or its write-ahead log.
   */
  makePrivate(worldId: string, cover: { label?: string; hidden?: boolean } = {}): void {
    if (!this.key) throw new HttpError(423, "Unlock your private worlds first.");
    if (this.isPrivate(worldId)) throw new HttpError(409, "That world is already private.");
    getWorld(this.main, worldId);
    this.seat(this.main, worldId, cover, () => {
      // Worlds branched from it keep where they came from, but not its name.
      this.main.query("UPDATE worlds SET origin = json_set(origin, '$.worldName', 'a private world') WHERE json_extract(origin, '$.worldId') = ?").run(worldId);
    });
    this.compactMain();
  }

  /** Moves a world made inside a private world's database, such as a branch, into a private file of its own. */
  adopt(parentId: string, childId: string): void {
    const cover = this.cover(parentId) ?? { label: "Private world", hidden: false };
    this.seat(this.dbFor(parentId), childId, cover);
  }

  /** Takes in a world built in a database of its own, such as an imported sealed file, as a private world. */
  takeIn(from: DB, worldId: string, cover: { label?: string; hidden?: boolean } = {}): void {
    this.seat(from, worldId, cover);
  }

  /** Copies a world from `from` into a new sealed file, records its stub, and deletes it from `from`. */
  private seat(from: DB, worldId: string, cover: { label?: string; hidden?: boolean }, alsoInMain?: () => void): void {
    if (!this.key) throw new HttpError(423, "Unlock your private worlds first.");
    const world = getWorld(from, worldId);
    const mem = openDb(":memory:");
    // Events are numbered; each private world counts from its own far-off start, so numbers never collide.
    mem.query("INSERT INTO sqlite_sequence (name, seq) VALUES ('events', ?)").run(randomInt(1, 2 ** 20) * 2 ** 32);
    copyWorld(from, mem, worldId);
    const key = newKey();
    this.store.write(worldId, seal(key, mem.serialize(), fileAad(worldId)));
    this.main.transaction(() => {
      this.main
        .query("INSERT INTO private_worlds (id, label, hidden, wrapped, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(worldId, cover.label?.trim() || "Private world", cover.hidden ? 1 : 0, b64(seal(this.key!, key, worldKeyAad(worldId))), world.createdAt);
      alsoInMain?.();
    })();
    from.query("DELETE FROM worlds WHERE id = ?").run(worldId);
    this.opened.set(worldId, { db: mem, key, saved: changes(mem) });
    this.startTimer();
  }

  /** Moves a private world back into the main database, and removes its sealed file. */
  makePlain(worldId: string): void {
    const db = this.dbFor(worldId);
    this.saveChanged();
    this.main.transaction(() => {
      copyWorld(db, this.main, worldId);
      this.main.query("DELETE FROM private_worlds WHERE id = ?").run(worldId);
    })();
    this.forget(worldId);
  }

  /** Deletes a private world for good: its stub and its file. There is no bin for private worlds. */
  remove(worldId: string): void {
    if (!this.key) throw new HttpError(423, "Unlock your private worlds first.");
    if (!this.isPrivate(worldId)) throw new HttpError(404, "World not found");
    this.main.query("DELETE FROM private_worlds WHERE id = ?").run(worldId);
    this.forget(worldId);
  }

  private forget(worldId: string): void {
    const o = this.opened.get(worldId);
    if (o) {
      o.db.close();
      o.key.fill(0);
      this.opened.delete(worldId);
    }
    this.store.remove(worldId);
  }

  /** What a private world is called while locked, and whether it is listed then. */
  setCover(worldId: string, cover: { label?: string; hidden?: boolean }): void {
    if (!this.isPrivate(worldId)) throw new HttpError(404, "World not found");
    if (cover.label !== undefined) this.main.query("UPDATE private_worlds SET label = ? WHERE id = ?").run(cover.label.trim() || "Private world", worldId);
    if (cover.hidden !== undefined) this.main.query("UPDATE private_worlds SET hidden = ? WHERE id = ?").run(cover.hidden ? 1 : 0, worldId);
  }

  /** Rewrites the main database without its free pages, and empties its write-ahead log. */
  private compactMain(): void {
    this.main.exec("VACUUM");
    this.main.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  }

  /** The world a row belongs to, looked for in the open private worlds: `sql` selects a column named `w`. */
  ownerIn(sql: string, arg: string | number): string | undefined {
    for (const { id, db } of this.openDbs()) {
      const row = db.query<{ w: string | null }, [string | number]>(sql).get(arg);
      if (row) return row.w ?? id;
    }
    return undefined;
  }
}
