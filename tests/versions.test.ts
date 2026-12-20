import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/server/db.ts";
import { change, sampleApp } from "./helpers.ts";

const takes = "Mara Venn unhooked the brass key and put it in his hand.";
const keeps = "Mara Venn kept her hand on the key and shook her head.";
const handover = { changes: [change({ entity: "Brass Key", entity_type: "item", field: "holder", value: "Tom Arden", evidence: "put it in his hand" })] };

const play = async () => {
  const t = await sampleApp();
  const last = async () => (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1);
  const holder = async () => (await t.json("GET", `/api/worlds/${t.worldId}`)).entities.find((e: any) => e.name === "Brass Key").data.holder;
  const say = async (reply: string, script: object = {}, body: object = { text: "I ask for the key." }, path = "turn") => {
    t.provider.narration.push(reply);
    t.provider.extraction.push(script);
    await t.turn(`/api/sessions/${t.sessionId}/${path}`, body);
  };
  return { t, last, holder, say };
};

describe("versions of a reply", () => {
  test("a reply that was never regenerated has none", async () => {
    const { last, say } = await play();
    await say(takes, handover);
    const m = await last();
    expect(m.versions).toBeUndefined();
    expect(m.version).toBeUndefined();
  });

  test("regenerate keeps what was there, and the newest is the one shown", async () => {
    const { t, last, holder, say } = await play();
    await say(takes, handover);
    expect(await holder()).toBe(t.id("Tom Arden"));
    await say(keeps, {}, { direction: "She refuses." }, "regenerate");
    let m = await last();
    expect(m.content).toBe(keeps);
    expect(m.versions).toEqual([{ content: takes }, { content: keeps, direction: "She refuses." }]);
    expect(m.version).toBe(1);
    expect(await holder()).toBe(t.id("Mara Venn"));
    await say("Mara Venn laughed.", {}, {}, "regenerate");
    m = await last();
    expect(m.versions.map((v: any) => v.content)).toEqual([takes, keeps, "Mara Venn laughed."]);
    expect(m.version).toBe(2);
    // One message, not three.
    expect((await t.json("GET", `/api/sessions/${t.sessionId}`)).messages).toHaveLength(2);
  });

  test("going back to a version puts its text in place and reads it for changes again", async () => {
    const { t, last, holder, say } = await play();
    await say(takes, handover);
    await say(keeps, {}, { direction: "She refuses." }, "regenerate");
    expect(await holder()).toBe(t.id("Mara Venn"));

    t.provider.extraction.push(handover);
    const view = await t.json("POST", `/api/sessions/${t.sessionId}/version`, { index: 0 });
    const m = view.messages.at(-1);
    expect(m.content).toBe(takes);
    expect(m.version).toBe(0);
    expect(m.versions).toHaveLength(2);
    // The direction belonged to the other version.
    expect(m.debug.direction).toBeUndefined();
    expect(m.events.filter((e: any) => e.status === "applied").map((e: any) => e.summary)).toEqual([expect.stringContaining("Brass Key")]);
    // Nothing is left under the reply to "redo": what the other version changed was read from words no longer there.
    expect(m.events.some((e: any) => e.status === "undone")).toBe(false);
    expect(await holder()).toBe(t.id("Tom Arden"));

    // And forward again: the handover is withdrawn, the direction is back.
    t.provider.extraction.push({});
    await t.json("POST", `/api/sessions/${t.sessionId}/version`, { index: 1 });
    expect((await last()).content).toBe(keeps);
    expect((await last()).debug.direction).toBe("She refuses.");
    expect(await holder()).toBe(t.id("Mara Venn"));

    // Asking for the one already shown does nothing, and asks the model nothing.
    const calls = t.provider.chatCalls.length;
    await t.json("POST", `/api/sessions/${t.sessionId}/version`, { index: 1 });
    expect(t.provider.chatCalls.length).toBe(calls);
  });

  test("with extraction off the text changes and nothing is read", async () => {
    const { t, last, say } = await play();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { extraction: "off" } });
    await say(takes);
    await say(keeps, {}, {}, "regenerate");
    const calls = t.provider.chatCalls.length;
    await t.json("POST", `/api/sessions/${t.sessionId}/version`, { index: 0 });
    expect((await last()).content).toBe(takes);
    expect(t.provider.chatCalls.length).toBe(calls);
  });

  test("only the newest reply can be changed, and only to a version it has", async () => {
    const { t, say } = await play();
    await say(takes, handover);
    expect((await t.call("POST", `/api/sessions/${t.sessionId}/version`, { index: 0 })).status).toBe(400);
    await say(keeps, {}, {}, "regenerate");
    expect((await t.call("POST", `/api/sessions/${t.sessionId}/version`, { index: 1 })).status).toBe(200);
    for (const index of [2, -1, 0.5, "x"]) expect((await t.call("POST", `/api/sessions/${t.sessionId}/version`, { index })).status).toBe(400);
    await say("Mara Venn waited.", {}, { text: "I wait." });
    // The older reply keeps its versions for the record, but the story has gone on past them.
    const messages = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages;
    expect(messages.at(-3).versions).toHaveLength(2);
    expect((await t.call("POST", `/api/sessions/${t.sessionId}/version`, { index: 0 })).status).toBe(400);
  });

  test("no more than eight are kept", async () => {
    const { t, last, say } = await play();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { extraction: "off" } });
    await say("Reply number 0.");
    for (let i = 1; i <= 10; i++) await say(`Reply number ${i}.`, {}, {}, "regenerate");
    const m = await last();
    expect(m.versions.map((v: any) => v.content)).toEqual([3, 4, 5, 6, 7, 8, 9, 10].map((i) => `Reply number ${i}.`));
    expect(m.version).toBe(7);
  });

  test("a branch of the world carries the versions with it", async () => {
    const { t, say } = await play();
    await say(takes, handover);
    await say(keeps, {}, {}, "regenerate");
    const branch = await t.json("POST", `/api/worlds/${t.worldId}/branch`, { name: "Other road" });
    const copy = await t.json("GET", `/api/sessions/${branch.sessions[0].id}`);
    expect(copy.messages.at(-1).versions).toEqual([{ content: takes }, { content: keeps }]);
    expect(copy.messages.at(-1).version).toBe(1);
  });
});

describe("a database made before versions existed", () => {
  test("gains the column when it is opened, and keeps what was in it", () => {
    const dir = mkdtempSync(join(tmpdir(), "loom-old-"));
    const path = join(dir, "old.db");
    try {
      const old = new Database(path, { create: true });
      old.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, world_id TEXT NOT NULL, title TEXT NOT NULL, corrections TEXT NOT NULL DEFAULT '[]', summary TEXT NOT NULL DEFAULT '', summary_through TEXT, created_at TEXT NOT NULL);
        CREATE TABLE messages (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, debug TEXT, created_at TEXT NOT NULL);
        INSERT INTO messages (id, session_id, role, content, created_at) VALUES ('m1', 's1', 'assistant', 'An old reply.', '2026-01-01');`);
      old.close();
      const db = openDb(path);
      const row = db.query("SELECT content, versions FROM messages WHERE id = 'm1'").get() as any;
      expect(row).toEqual({ content: "An old reply.", versions: null });
      db.close();
      // Opening it a second time changes nothing.
      openDb(path).close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
