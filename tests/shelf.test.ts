import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/server/db.ts";
import { Shelf } from "../src/server/shelf.ts";
import { cappedKdf, folderStore, newRecoveryKey, normalizeRecoveryKey, passwordProblem, seal, unseal } from "../src/server/vault.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { gateReasons } from "../src/server/gate.ts";
import type { LmsLike } from "../src/server/models.ts";
import { change, sampleApp } from "./helpers.ts";

const PASSWORD = "lantern harbour midnight";
/** These set up and lock the shelf themselves, which the run with every world private does for every test. */
const ON_THEIR_OWN = !!process.env.LOOM_TEST_ALL_PRIVATE;

/** A sample world with a session, its shelf set up, and the unlock sent with every request. */
async function privateApp(options: Parameters<typeof sampleApp>[0] = {}) {
  const t = await sampleApp(options);
  const { recoveryKey, token } = await t.json("POST", "/api/shelf/setup", { password: PASSWORD });
  t.always["x-loom-unlock"] = token;
  return { ...t, recoveryKey: recoveryKey as string, token: token as string };
}
const mainHas = (t: { db: ReturnType<typeof openDb> }, sql: string, arg: string) => t.db.query(sql).get(arg) !== null;

describe.skipIf(ON_THEIR_OWN)("the locks", () => {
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

describe.skipIf(ON_THEIR_OWN)("private worlds", () => {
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

describe.skipIf(ON_THEIR_OWN)("sealed files on disk", () => {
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
        await shelf.lock();
        const files = readdirSync(join(dir, "private"));
        expect(files.sort()).toEqual(["w1.loomw", "w1.loomw.bak"]);
        for (const f of files) expect(readFileSync(join(dir, "private", f)).includes(Buffer.from("CANARY-7731"))).toBe(false);
        // A new server on the same folder and database.
        const again = new Shelf(db, folderStore(join(dir, "private")), { kdf: { N: 2 ** 14, r: 8, p: 1 } });
        await again.unlock({ recoveryKey });
        const row = again.dbFor("w1").query<{ premise: string; style: string }, []>("SELECT premise, style FROM worlds").get()!;
        expect(row).toEqual({ premise: "CANARY-7731 secret premise", style: "terse" });
        await again.lock();
      })();
    } finally {
      setTimeout(() => rmSync(dir, { recursive: true, force: true }), 1000);
    }
  });
});

/** A pretend home where LM Studio logs prompts. */
function loggingHome(): string {
  const home = mkdtempSync(join(tmpdir(), "loom-logging-"));
  mkdirSync(join(home, ".lmstudio", ".internal"), { recursive: true });
  writeFileSync(join(home, ".lmstudio", ".internal", "http-server-config.json"), JSON.stringify({ logSensitiveData: true, verbose: false, logIncomingTokens: false }));
  return home;
}

describe.skipIf(ON_THEIR_OWN)("the gate in front of the model", () => {
  const lm = (logging: Partial<Record<"found" | "logSensitiveData" | "verbose" | "logIncomingTokens", boolean | null>>, link: "on" | "off" | "unknown" = "off") => ({
    provider: "lmstudio",
    baseUrl: "http://localhost:1234/v1",
    lmStudio: { logging: { found: true, logSensitiveData: false, verbose: false, logIncomingTokens: false, ...logging } as never, logs: null, link },
  });

  test("it says why: prompts logged or not known, LM Link on, a server elsewhere, Ollama's debug log", () => {
    expect(gateReasons(lm({}))).toEqual([]);
    expect(gateReasons(lm({}, "unknown"))).toEqual([]);
    expect(gateReasons(lm({ logSensitiveData: true }))).toEqual(["LM Studio writes prompts to its log files."]);
    expect(gateReasons(lm({ verbose: null }))[0]).toStartWith("Some of LM Studio's logging settings could not be read");
    expect(gateReasons(lm({ found: false }))[0]).toStartWith("LM Studio's logging settings could not be read");
    expect(gateReasons({ provider: "lmstudio", baseUrl: "http://localhost:1234/v1" })[0]).toStartWith("LM Studio's logging settings could not be read");
    expect(gateReasons(lm({}, "on"))).toEqual(["LM Link is on, so the model may run on another device."]);
    expect(gateReasons({ provider: "openai-compatible", baseUrl: "http://10.0.0.9:8080/v1" })).toEqual(["The model server is at 10.0.0.9:8080, not on this computer."]);
    expect(gateReasons({ provider: "ollama", baseUrl: "http://localhost:11434/v1", ollamaDebug: true })).toEqual(["OLLAMA_DEBUG is set, so Ollama logs what it is sent."]);
  });

  test("a private world's turn is held while LM Studio logs prompts, until allowed; a plain world is not held", async () => {
    const t = await privateApp({ home: loggingHome() });
    await t.json("POST", `/api/worlds/${t.worldId}/branch`, { name: "Plain copy" });
    await t.json("POST", `/api/worlds/${t.worldId}/private`, {});
    const held = await t.call("POST", `/api/sessions/${t.sessionId}/turn`, { text: "I wait." });
    expect(held.status).toBe(428);
    const body = await held.json();
    expect(body.gate).toBe(true);
    expect(body.error).toContain("LM Studio writes prompts to its log files.");
    expect(t.provider.chatCalls).toHaveLength(0);
    // The plain world plays on.
    const plain = (await t.json("GET", "/api/worlds")).find((w: { name: string }) => w.name === "Plain copy");
    const plainView = await t.json("GET", `/api/worlds/${plain.id}`);
    t.provider.narration = ["The gulls wheeled."];
    t.provider.extraction = [{}];
    expect((await t.turn(`/api/sessions/${plainView.sessions[0].id}/turn`, { text: "I look out." })).some((e) => e.type === "done")).toBe(true);
    // Allowed until the lock: the reason stays listed meanwhile.
    expect((await t.json("POST", "/api/privacy/allow")).allowed).toEqual(["LM Studio writes prompts to its log files."]);
    expect((await t.json("GET", "/api/shelf")).allowed).toEqual(["LM Studio writes prompts to its log files."]);
    t.provider.narration = ["Mara nodded."];
    t.provider.extraction = [{}];
    expect((await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait." })).some((e) => e.type === "done")).toBe(true);
    await t.json("POST", "/api/shelf/lock");
    t.always["x-loom-unlock"] = (await t.json("POST", "/api/shelf/unlock", { password: PASSWORD })).token;
    expect((await t.call("POST", `/api/sessions/${t.sessionId}/turn`, { text: "Again." })).status).toBe(428);
  });

  test("locking waits for a running turn, seals what it wrote, and unloads the chosen model", async () => {
    const unloaded: string[] = [];
    const lms: LmsLike = {
      onDisk: async () => [],
      loaded: async () => [{ key: "test-model", type: "llm", name: "Test", sizeBytes: 1 } as never],
      load: async () => ({ code: 0, out: "" }),
      unload: async (key) => (unloaded.push(key), true),
    };
    const t = await privateApp({ lms });
    await t.json("POST", `/api/worlds/${t.worldId}/private`, {});
    t.provider.narration = ["Mara wound the lamp's clockwork, slowly, one turn at a time."];
    t.provider.extraction = [{}];
    t.provider.streamDelayMs = 30;
    const turn = t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I watch her." });
    await Bun.sleep(50);
    const lock = t.json("POST", "/api/shelf/lock");
    const [events] = await Promise.all([turn, lock]);
    expect(events.some((e) => e.type === "done")).toBe(true);
    t.always["x-loom-unlock"] = (await t.json("POST", "/api/shelf/unlock", { password: PASSWORD })).token;
    const { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages.at(-1).content).toContain("one turn at a time");
    await Bun.sleep(20);
    expect(unloaded).toEqual(["test-model"]);
  });
});
