import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/server/db.ts";
import { Shelf } from "../src/server/shelf.ts";
import { cappedKdf, folderStore, newRecoveryKey, normalizeRecoveryKey, passwordProblem, seal, unseal } from "../src/server/vault.ts";
import { change, sampleApp } from "./helpers.ts";

const PASSWORD = "lantern harbour midnight";

/** A sample world with a session, its shelf set up, and the unlock sent with every request. */
async function privateApp() {
  const t = await sampleApp();
  const { recoveryKey, token } = await t.json("POST", "/api/shelf/setup", { password: PASSWORD });
  t.always["x-loom-unlock"] = token;
  return { ...t, recoveryKey: recoveryKey as string, token: token as string };
}
const mainHas = (t: { db: ReturnType<typeof openDb> }, sql: string, arg: string) => t.db.query(sql).get(arg) !== null;

describe("the locks", () => {
  test("sealing opens only with the same key and the same label, and any changed byte is caught", () => {
    const key = new Uint8Array(32).fill(7);
    const sealed = seal(key, new TextEncoder().encode("Mara keeps the desk key"), "world a");
    expect(new TextDecoder().decode(unseal(key, sealed, "world a"))).toBe("Mara keeps the desk key");
    expect(() => unseal(new Uint8Array(32).fill(8), sealed, "world a")).toThrow();
    expect(() => unseal(key, sealed, "world b")).toThrow();
    sealed[20]! ^= 1;
    expect(() => unseal(key, sealed, "world a")).toThrow();
  });

  test("recovery keys read back however they are typed; weak passwords and wild settings are refused", () => {
    const k = newRecoveryKey();
    expect(k).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(normalizeRecoveryKey(k.toLowerCase().replace(/-/g, " "))).toBe(k);
    expect(normalizeRecoveryKey("oooo-iiii-llll-0000-1111-2222")).toBe("0000-1111-1111-0000-1111-2222");
    expect(passwordProblem("short")).toContain("10 characters");
    expect(passwordProblem("aaaaabbbbbaaaa")).toContain("repeats");
    expect(passwordProblem("password123")).toContain("first anyone would try");
    expect(passwordProblem(PASSWORD)).toBeUndefined();
    expect(() => cappedKdf({ N: 2 ** 30, r: 8, p: 1 })).toThrow();
    expect(() => cappedKdf({ N: 3000, r: 8, p: 1 })).toThrow();
    expect(cappedKdf({ N: 2 ** 17, r: 8, p: 1 })).toEqual({ N: 2 ** 17, r: 8, p: 1 });
  });
});

describe("private worlds", () => {
  test("making a world private moves every row out of the main database", async () => {
    const t = await privateApp();
    const view = await t.json("POST", `/api/worlds/${t.worldId}/private`, { label: "Evening story" });
    expect(view.world.name).toBe("Greywick Light");
    expect(view.privacy).toEqual({ label: "Evening story", hidden: false });
    for (const [table, col] of [["worlds", "id"], ["sessions", "world_id"], ["entities", "world_id"], ["events", "world_id"]])
      expect(mainHas(t, `SELECT 1 FROM ${table} WHERE ${col} = ?`, t.worldId)).toBe(false);
    expect(mainHas(t, "SELECT 1 FROM private_worlds WHERE id = ?", t.worldId)).toBe(true);
    // Listed with its own name for this tab, and still playable.
    expect((await t.json("GET", "/api/worlds")).map((w: { name: string }) => w.name)).toContain("Greywick Light");
    t.provider.narration = ["Mara set the lamp on the sill."];
    t.provider.extraction = [{}];
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait by the window." });
    expect(events.some((e) => e.type === "done")).toBe(true);
    const session = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(session.messages.at(-1).content).toContain("lamp on the sill");
  });

  test("without the unlock, or from another site or device, a private world is closed", async () => {
    const t = await privateApp();
    await t.json("POST", `/api/worlds/${t.worldId}/private`, {});
    const bare = await t.call("GET", `/api/worlds/${t.worldId}`, undefined, { "x-loom-unlock": "" });
    expect(bare.status).toBe(423);
    expect(await bare.json()).toMatchObject({ locked: true });
    expect((await t.call("GET", `/api/sessions/${t.sessionId}`, undefined, { "x-loom-unlock": "nope" })).status).toBe(423);
    expect((await t.call("GET", `/api/worlds/${t.worldId}`, undefined, { origin: "http://localhost:3000" })).status).toBe(403);
    expect((await t.call("GET", `/api/worlds/${t.worldId}`, undefined, { origin: "http://localhost:4747" })).status).toBe(200);
    // Not listed by name to a tab that has not unlocked.
    const names = (await (await t.call("GET", "/api/worlds", undefined, { "x-loom-unlock": "" })).json()).map((w: { name: string }) => w.name);
    expect(names).not.toContain("Greywick Light");
    const shelf = await (await t.call("GET", "/api/shelf", undefined, { "x-loom-unlock": "" })).json();
    expect(shelf).toMatchObject({ setUp: true, unlocked: false, worlds: [{ id: t.worldId, label: "Private world", hidden: false }] });
    expect(shelf.worlds[0].name).toBeUndefined();
    // The proxy will not send it to a model server on another program's behalf.
    expect((await t.call("POST", "/v1/chat/completions", { messages: [] }, { "x-loom-world": t.worldId })).status).toBe(423);
  });

  test("locking seals it; the password or the recovery key opens it again, a wrong one does not", async () => {
    const t = await privateApp();
    await t.json("POST", `/api/worlds/${t.worldId}/private`, { hidden: true });
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { premise: "A fog-bound harbour town." });
    await t.json("POST", "/api/shelf/lock");
    expect((await t.call("GET", `/api/worlds/${t.worldId}`)).status).toBe(423);
    // Hidden: not even its label is listed while locked.
    expect((await t.json("GET", "/api/shelf")).worlds).toEqual([]);
    expect((await t.call("POST", "/api/shelf/unlock", { password: "not the password" })).status).toBe(401);
    t.always["x-loom-unlock"] = (await t.json("POST", "/api/shelf/unlock", { password: PASSWORD })).token;
    expect((await t.json("GET", `/api/worlds/${t.worldId}`)).world.premise).toBe("A fog-bound harbour town.");
    await t.json("POST", "/api/shelf/lock");
    t.always["x-loom-unlock"] = (await t.json("POST", "/api/shelf/unlock", { recoveryKey: t.recoveryKey.toLowerCase() })).token;
    await t.json("POST", "/api/shelf/password", { password: "a brand new passphrase" });
    await t.json("POST", "/api/shelf/lock");
    expect((await t.call("POST", "/api/shelf/unlock", { password: PASSWORD })).status).toBe(401);
    t.always["x-loom-unlock"] = (await t.json("POST", "/api/shelf/unlock", { password: "a brand new passphrase" })).token;
    expect((await t.json("GET", `/api/worlds/${t.worldId}`)).world.name).toBe("Greywick Light");
  });

  test("making it plain again brings every row back; deleting a private world leaves nothing", async () => {
    const t = await privateApp();
    await t.json("POST", `/api/worlds/${t.worldId}/private`, {});
    const back = await t.json("DELETE", `/api/worlds/${t.worldId}/private`);
    expect(back.privacy).toBeNull();
    expect(mainHas(t, "SELECT 1 FROM worlds WHERE id = ?", t.worldId)).toBe(true);
    expect(mainHas(t, "SELECT 1 FROM sessions WHERE id = ?", t.sessionId)).toBe(true);
    expect(mainHas(t, "SELECT 1 FROM private_worlds WHERE id = ?", t.worldId)).toBe(false);
    await t.json("POST", `/api/worlds/${t.worldId}/private`, {});
    await t.json("DELETE", `/api/worlds/${t.worldId}`);
    expect(mainHas(t, "SELECT 1 FROM private_worlds WHERE id = ?", t.worldId)).toBe(false);
    expect((await t.json("GET", "/api/bin")).worlds).toEqual([]);
  });

  test("a branch of a private world is private too, in a file of its own", async () => {
    const t = await privateApp();
    await t.json("POST", `/api/worlds/${t.worldId}/private`, { label: "Evening story" });
    const branch = await t.json("POST", `/api/worlds/${t.worldId}/branch`, { name: "What if" });
    expect(branch.world.id).not.toBe(t.worldId);
    expect(branch.privacy).toEqual({ label: "Evening story", hidden: false });
    expect(mainHas(t, "SELECT 1 FROM worlds WHERE id = ?", branch.world.id)).toBe(false);
    // The parent's file holds only the parent.
    expect((await t.json("GET", `/api/worlds/${t.worldId}`)).world.name).toBe("Greywick Light");
    expect((await t.json("GET", "/api/worlds")).filter((w: { private?: boolean }) => w.private)).toHaveLength(2);
  });

  test("events in private worlds are numbered far apart, so an event's address finds its world", async () => {
    const t = await privateApp();
    await t.json("POST", `/api/worlds/${t.worldId}/private`, {});
    t.provider.narration = ["Mara dropped the brass key into Tom's palm."];
    t.provider.extraction = [{ changes: [change({ entity: "Brass Key", entity_type: "item", field: "holder", value: "Tom Arden", evidence: "into Tom's palm" })], conflicts: [] }];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask for the key." });
    const { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    const event = messages.at(-1).events[0];
    expect(event.id).toBeGreaterThan(2 ** 32);
    await t.json("POST", `/api/events/${event.id}/undo`);
    const view = await t.json("GET", `/api/worlds/${t.worldId}`);
    expect(view.entities.find((e: { name: string }) => e.name === "Brass Key").data.holder).not.toBe(t.id("Tom Arden"));
    // The message's address finds its world too.
    expect((await t.call("PATCH", `/api/messages/${messages.at(-1).id}`, { content: "Mara kept the key." })).status).toBeLessThan(300);
  });
});

describe("sealed files on disk", () => {
  test("a private world is written sealed, replaced whole, and read back after a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "loom-shelf-"));
    try {
      const db = openDb(":memory:");
      db.query("INSERT INTO worlds (id, name, template_id, premise, settings, created_at) VALUES ('w1', 'Canary Cove', 'fantasy', 'CANARY-7731 secret premise', '{}', '2026-12-31')").run();
      const store = folderStore(join(dir, "private"));
      const shelf = new Shelf(db, store, { kdf: { N: 2 ** 14, r: 8, p: 1 } });
      return (async () => {
        const { recoveryKey } = await shelf.setUpShelf(PASSWORD);
        shelf.makePrivate("w1");
        shelf.within("w1", () => shelf.dbFor("w1").query("UPDATE worlds SET style = 'terse' WHERE id = 'w1'").run());
        shelf.saveChanged();
        shelf.lock();
        const files = readdirSync(join(dir, "private"));
        expect(files.sort()).toEqual(["w1.loomw", "w1.loomw.bak"]);
        for (const f of files) expect(readFileSync(join(dir, "private", f)).includes(Buffer.from("CANARY-7731"))).toBe(false);
        // A new server on the same folder and database.
        const again = new Shelf(db, folderStore(join(dir, "private")), { kdf: { N: 2 ** 14, r: 8, p: 1 } });
        await again.unlock({ recoveryKey });
        const row = again.dbFor("w1").query<{ premise: string; style: string }, []>("SELECT premise, style FROM worlds").get()!;
        expect(row).toEqual({ premise: "CANARY-7731 secret premise", style: "terse" });
        again.lock();
      })();
    } finally {
      setTimeout(() => rmSync(dir, { recursive: true, force: true }), 1000);
    }
  });
});
