import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KEEP, backupDir, backupIfDue, listBackups, makeBackup, restoreBackup } from "../src/server/backup.ts";
import { openDb } from "../src/server/db.ts";
import { createWorld, listWorlds } from "../src/server/store.ts";

const scratch = () => mkdtempSync(join(tmpdir(), "loom-backup-"));
const at = (day: number, hour = 12) => new Date(Date.UTC(2026, 0, day, hour, 0, 0));

describe("automatic backups", () => {
  test("an empty database is not copied, one with a world is, and not again within the day", () => {
    const dir = scratch();
    const db = openDb(join(dir, "loom-scribe.db"));
    expect(backupIfDue(db, dir, at(1))).toBeUndefined();
    createWorld(db, { name: "Greywick", templateId: "characters-narrative" });
    const first = backupIfDue(db, dir, at(1));
    expect(first?.name).toBe("loom-scribe-20260101-120000.db");
    expect(first!.bytes).toBeGreaterThan(1000);
    expect(backupIfDue(db, dir, at(1, 20))).toBeUndefined();
    expect(backupIfDue(db, dir, at(2, 13))?.name).toBe("loom-scribe-20260102-130000.db");
    db.close();
  });

  test("the copy opens and holds the worlds as they were", () => {
    const dir = scratch();
    const db = openDb(join(dir, "loom-scribe.db"));
    createWorld(db, { name: "Greywick", templateId: "characters-narrative" });
    const made = makeBackup(db, dir, "auto", at(1));
    createWorld(db, { name: "Later", templateId: "characters-narrative" });
    const copy = openDb(join(backupDir(dir), made.name));
    expect(listWorlds(copy).map((w) => w.name)).toEqual(["Greywick"]);
    copy.close();
    db.close();
  });

  test("only the newest seven daily copies are kept, and ones made by hand are left alone", () => {
    const dir = scratch();
    const db = openDb(join(dir, "loom-scribe.db"));
    createWorld(db, { name: "Greywick", templateId: "characters-narrative" });
    makeBackup(db, dir, "manual", at(1, 6));
    for (let day = 1; day <= 10; day++) backupIfDue(db, dir, at(day));
    const all = listBackups(dir);
    expect(all.filter((b) => b.kind === "auto").length).toBe(KEEP);
    expect(all.filter((b) => b.kind === "auto").at(-1)!.name).toBe("loom-scribe-20260104-120000.db");
    expect(all.filter((b) => b.kind === "manual").length).toBe(1);
    expect(all[0]!.at > all[1]!.at).toBe(true);
    db.close();
  });

  test("files that are not backups are not listed or touched", () => {
    const dir = scratch();
    const db = openDb(join(dir, "loom-scribe.db"));
    createWorld(db, { name: "Greywick", templateId: "characters-narrative" });
    makeBackup(db, dir, "auto", at(1));
    writeFileSync(join(backupDir(dir), "notes.txt"), "mine");
    expect(listBackups(dir).length).toBe(1);
    expect(readdirSync(backupDir(dir))).toContain("notes.txt");
    db.close();
  });
});

describe("restoring a backup", () => {
  test("puts the old state back and keeps what was there as a backup of its own", () => {
    const dir = scratch();
    let db = openDb(join(dir, "loom-scribe.db"));
    createWorld(db, { name: "Greywick", templateId: "characters-narrative" });
    const made = makeBackup(db, dir, "auto", at(1));
    createWorld(db, { name: "Later", templateId: "characters-narrative" });
    db.close();

    const kept = restoreBackup(dir, made.name, openDb, at(2));
    expect(kept.kind).toBe("before-restore");
    db = openDb(join(dir, "loom-scribe.db"));
    expect(listWorlds(db).map((w) => w.name)).toEqual(["Greywick"]);
    db.close();
    const before = openDb(join(backupDir(dir), kept.name));
    expect(listWorlds(before).map((w) => w.name).sort()).toEqual(["Greywick", "Later"]);
    before.close();
  });

  test("a file that is not a database, or is missing, replaces nothing", () => {
    const dir = scratch();
    const db = openDb(join(dir, "loom-scribe.db"));
    createWorld(db, { name: "Greywick", templateId: "characters-narrative" });
    db.close();
    writeFileSync(join(dir, "junk.db"), "this is not a database");
    expect(() => restoreBackup(dir, join(dir, "junk.db"), openDb)).toThrow();
    expect(() => restoreBackup(dir, "nothing-here.db", openDb)).toThrow(/No such backup/);
    const again = openDb(join(dir, "loom-scribe.db"));
    expect(listWorlds(again).map((w) => w.name)).toEqual(["Greywick"]);
    again.close();
  });
});

describe("backups over the API", () => {
  test("a server with a data folder copies at start, lists the copies and makes one on request", async () => {
    const { createApp } = await import("../src/server/app.ts");
    const dir = scratch();
    const db = openDb(join(dir, "loom-scribe.db"));
    createWorld(db, { name: "Greywick", templateId: "characters-narrative" });
    const app = createApp({ db, dataDir: dir });
    const call = async (method: string) => (await app(new Request("http://localhost:4747/api/backups", { method, headers: { host: "localhost:4747" } }))).json() as Promise<any>;
    const first = await call("GET");
    expect(first.backups.map((b: any) => b.kind)).toEqual(["auto"]);
    expect(first.keep).toBe(KEEP);
    const after = await call("POST");
    expect(after.backups.map((b: any) => b.kind).sort()).toEqual(["auto", "manual"]);
    db.close();
  });

  test("a server without one has none and says so", async () => {
    const { createApp } = await import("../src/server/app.ts");
    const app = createApp({ db: openDb(":memory:") });
    const get = await app(new Request("http://localhost:4747/api/backups", { headers: { host: "localhost:4747" } }));
    expect(((await get.json()) as any).backups).toEqual([]);
    const post = await app(new Request("http://localhost:4747/api/backups", { method: "POST", headers: { host: "localhost:4747" } }));
    expect(post.status).toBe(400);
  });
});
