import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backupsHolding, makeBackup, restoreBackup } from "../src/server/backup.ts";
import { openDb } from "../src/server/db.ts";
import { deleteLmLogs } from "../src/server/privacy.ts";
import { Shelf } from "../src/server/shelf.ts";
import { folderStore } from "../src/server/vault.ts";
import { sampleApp } from "./helpers.ts";

const PASSWORD = "lantern harbour midnight";
/** These set up and lock the shelf themselves, which the run with every world private does for every test. */
const ON_THEIR_OWN = !!process.env.LOOM_TEST_ALL_PRIVATE;
const FAST = { kdf: { N: 2 ** 14, r: 8, p: 1 } };

async function privateApp() {
  const t = await sampleApp();
  const { token } = await t.json("POST", "/api/shelf/setup", { password: PASSWORD });
  t.always["x-loom-unlock"] = token;
  await t.json("POST", `/api/worlds/${t.worldId}/private`, {});
  return t;
}

describe.skipIf(ON_THEIR_OWN)("leaving a private world", () => {
  test("plain exports are refused; a sealed file says nothing and opens only with its password, as a new private world", async () => {
    const t = await privateApp();
    for (const path of [`/api/worlds/${t.worldId}/export`, `/api/worlds/${t.worldId}/template`, `/api/sessions/${t.sessionId}/export`]) expect((await t.call("GET", path)).status).toBe(409);
    expect((await t.call("POST", `/api/worlds/${t.worldId}/export-sealed`, { password: "short" })).status).toBe(400);
    const res = await t.call("POST", `/api/worlds/${t.worldId}/export-sealed`, { password: "a file password here" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="loom-world-\d{8}\.loomx"$/);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(Buffer.from(bytes).includes(Buffer.from("Greywick"))).toBe(false);
    expect((await t.send("POST", "/api/worlds/import-sealed", bytes, { "x-loom-file-password": "not it at all" })).status).toBe(401);
    const opened = await t.send("POST", "/api/worlds/import-sealed", bytes, { "x-loom-file-password": "a file password here" });
    expect(opened.status).toBe(200);
    const view = await opened.json();
    expect(view.world.name).toBe("Greywick Light");
    expect(view.world.id).not.toBe(t.worldId);
    expect(view.privacy).toEqual({ label: "Private world", hidden: false });
    expect(t.db.query("SELECT 1 FROM worlds WHERE id = ?").get(view.world.id)).toBeNull();
  });
});

describe.skipIf(ON_THEIR_OWN)("backups and restores", () => {
  test("backups carry the sealed files; a restore keeps private worlds private and leaves out their plain copies", async () => {
    const dir = mkdtempSync(join(tmpdir(), "loom-restore-"));
    try {
      const path = join(dir, "loom-scribe.db");
      let db = openDb(path);
      const add = (id: string, name: string) => db.query("INSERT INTO worlds (id, name, template_id, settings, created_at) VALUES (?, ?, 'full-rpg', '{}', '2026-12-31')").run(id, name);
      add("plain1", "Open Harbour");
      add("secret1", "Hidden Cove");
      add("gone1", "Lost Bay");
      const shelf = new Shelf(db, folderStore(join(dir, "private")), FAST);
      await shelf.setUpShelf(PASSWORD);
      shelf.makePrivate("gone1");
      // Before secret1 is made private; gone1 is private already, and its sealed file goes along.
      const before = makeBackup(db, dir, "manual", new Date("2026-12-30T10:00:00Z"));
      expect(readdirSync(join(dir, "backups", before.name.replace(/\.db$/, ".private")))).toEqual(["gone1.loomw"]);
      shelf.makePrivate("secret1");
      shelf.remove("gone1");
      expect(backupsHolding(dir, "secret1").map((b) => b.name)).toEqual([before.name]);
      await shelf.lock();
      db.close();
      // A closed database stays open on disk until its last statement is collected; the restore runs in a fresh process.
      Bun.gc(true);

      const kept = restoreBackup(dir, before.name, openDb, new Date("2026-12-31T10:00:00Z"));
      expect(kept.leftOut).toBe(1);
      db = openDb(path);
      expect(db.query("SELECT id FROM worlds ORDER BY id").all()).toEqual([{ id: "plain1" }]);
      expect(db.query("SELECT id FROM private_worlds ORDER BY id").all()).toEqual([{ id: "gone1" }, { id: "secret1" }]);
      expect(existsSync(join(dir, "private", "gone1.loomw"))).toBe(true);
      // Both open with the shelf as it is now.
      const again = new Shelf(db, folderStore(join(dir, "private")), FAST);
      await again.unlock({ password: PASSWORD });
      expect(again.openWorlds().map((w) => w.name).sort()).toEqual(["Hidden Cove", "Lost Bay"]);
      await again.lock();
      db.close();
    } finally {
      // Windows may hold a just-closed database file a moment longer.
      setTimeout(() => rmSync(dir, { recursive: true, force: true }), 2000).unref();
    }
  });
});

describe.skipIf(ON_THEIR_OWN)("LM Studio's old logs", () => {
  test("deleted only with LM Studio quit; the folder stays", async () => {
    const home = mkdtempSync(join(tmpdir(), "loom-logs-"));
    try {
      const logs = join(home, ".lmstudio", "server-logs", "2026-12");
      mkdirSync(logs, { recursive: true });
      writeFileSync(join(logs, "2026-12-01.1.log"), "x".repeat(100));
      const dir = join(home, ".lmstudio");
      await expect(deleteLmLogs(dir, async () => true)).rejects.toThrow("Quit LM Studio fully first");
      expect(existsSync(join(logs, "2026-12-01.1.log"))).toBe(true);
      expect(await deleteLmLogs(dir, async () => false)).toMatchObject({ bytes: 100, files: 1 });
      expect(readdirSync(join(dir, "server-logs"))).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
