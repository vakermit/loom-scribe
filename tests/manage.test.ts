import { describe, expect, test } from "bun:test";
import { SAMPLE_WORLD } from "../src/server/sample.ts";
import { change, sampleApp, testApp } from "./helpers.ts";

/** A sample world with its opening passage and one played turn that moves the key from Mara to Tom. */
async function played() {
  const t = testApp();
  await t.json("PUT", "/api/settings", { chatModel: "test-model" });
  const view = await t.json("POST", "/api/worlds", { sample: true, opening: true });
  const id = (name: string, entities = view.entities) => entities.find((e: any) => e.name === name).id as string;
  const worldId = view.world.id as string;
  const sessionId = view.sessions[0].id as string;
  t.provider.narration.push("Mara unhooked the brass key and slid it across the table to Tom Arden.");
  t.provider.extraction.push({
    changes: [change({ entity: "Brass Key", entity_type: "item", field: "holder", value: "Tom Arden", evidence: "slid it across the table to Tom Arden" })],
  });
  await t.turn(`/api/sessions/${sessionId}/turn`, { text: "I hold out my hand for the key." });
  const holder = async () => (await t.json("GET", `/api/worlds/${worldId}`)).entities.find((e: any) => e.name === "Brass Key").data.holder;
  return { ...t, worldId, sessionId, id, holder };
}

describe("the overview the Manage pages list", () => {
  test("every world with its sessions and how much is written in each", async () => {
    const t = await played();
    await t.json("POST", `/api/worlds/${t.worldId}/sessions`, {});
    await t.json("POST", "/api/worlds", { name: "Empty", templateId: "characters-narrative", premise: "" });
    const all = await t.json("GET", "/api/overview");
    expect(all.map((w: any) => [w.world.name, w.sessions.map((s: any) => s.messages)])).toEqual([
      ["Greywick Light", [3, 0]],
      ["Empty", [0]],
    ]);
    expect(all[0].sessions[0].lastAt).toBeString();
    expect(all[0].sessions[1].lastAt).toBeNull();
  });
});

describe("resetting a session", () => {
  test("empties it, keeps the opening passage and takes back what the story changed", async () => {
    const t = await played();
    expect(await t.holder()).toBe(t.id("Tom Arden"));
    await t.json("PATCH", `/api/sessions/${t.sessionId}`, { summary: "Tom got the key." });

    const after = await t.json("POST", `/api/sessions/${t.sessionId}/reset`, {});
    expect(after.messages.map((m: any) => [m.role, m.content])).toEqual([["assistant", SAMPLE_WORLD.opening]]);
    expect(after.session.summary).toBe("");
    expect(after.session.summaryThrough).toBeNull();
    expect(await t.holder()).toBe(t.id("Mara Venn"));
    // The story's changes are gone from the log, not left there to be redone.
    const log = await t.json("GET", `/api/worlds/${t.worldId}/events`);
    expect(log.every((e: any) => e.source === "seed")).toBe(true);
  });

  test("leaves what was set up by hand, and what other sessions wrote", async () => {
    const t = await played();
    await t.json("POST", `/api/worlds/${t.worldId}/changes`, {
      changes: [{ op: "set", entityId: t.id("Mara Venn"), field: "mood", value: "furious" }],
    });
    const other = await t.json("POST", `/api/worlds/${t.worldId}/sessions`, {});
    t.provider.narration.push("Ilse Brandt came up from the landing stage, shaking rain from her cap.");
    t.provider.extraction.push({
      changes: [change({ entity: "Ilse Brandt", field: "location", value: "Keeper's Kitchen", evidence: "came up from the landing stage" })],
    });
    await t.turn(`/api/sessions/${other.id}/turn`, { text: "I wait." });

    await t.json("POST", `/api/sessions/${t.sessionId}/reset`, {});
    const view = await t.json("GET", `/api/worlds/${t.worldId}`);
    const data = (name: string) => view.entities.find((e: any) => e.name === name).data;
    expect(data("Mara Venn").mood).toBe("furious");
    expect(data("Ilse Brandt").location).toBe(t.id("Keeper's Kitchen"));
    expect((await t.json("GET", `/api/sessions/${other.id}`)).messages).toHaveLength(2);
  });

  test("can be taken back from Saves", async () => {
    const t = await played();
    await t.json("POST", `/api/sessions/${t.sessionId}/reset`, {});
    const saves = await t.json("GET", `/api/worlds/${t.worldId}/checkpoints`);
    expect(saves[0]).toMatchObject({ name: 'Before resetting "Session 1"', auto: true, messages: 3 });
    await t.json("POST", `/api/checkpoints/${saves[0].id}/load`, {});
    expect((await t.json("GET", `/api/sessions/${t.sessionId}`)).messages).toHaveLength(3);
    expect(await t.holder()).toBe(t.id("Tom Arden"));
  });
});

describe("deleting a session", () => {
  test("removes it and takes back what it changed, with a save made first", async () => {
    const t = await played();
    await t.json("POST", `/api/worlds/${t.worldId}/sessions`, {});
    await t.json("DELETE", `/api/sessions/${t.sessionId}`);
    const view = await t.json("GET", `/api/worlds/${t.worldId}`);
    expect(view.sessions.map((s: any) => s.title)).toEqual(["Session 2"]);
    expect(await t.holder()).toBe(t.id("Mara Venn"));
    expect((await t.call("GET", `/api/sessions/${t.sessionId}`)).status).toBe(404);
    expect((await t.json("GET", `/api/worlds/${t.worldId}/checkpoints`))[0].name).toBe('Before deleting "Session 1"');
  });
});

describe("resetting a world", () => {
  test("clears every session, returns the record to how it was set up and leaves one session with the opening", async () => {
    const t = await played();
    await t.json("POST", `/api/worlds/${t.worldId}/sessions`, {});
    await t.json("POST", `/api/worlds/${t.worldId}/changes`, {
      changes: [{ op: "set", entityId: t.id("Mara Venn"), field: "mood", value: "furious" }],
    });

    const view = await t.json("POST", `/api/worlds/${t.worldId}/reset`, {});
    expect(view.sessions).toHaveLength(1);
    expect(view.sessions[0].title).toBe("Session 1");
    expect(view.world.playerId).toBe(t.id("Tom Arden"));
    const data = (name: string) => view.entities.find((e: any) => e.name === name).data;
    expect(data("Brass Key").holder).toBe(t.id("Mara Venn"));
    expect(data("Mara Venn").mood).toBe("furious"); // set by hand, so it is part of how the world is set up
    const { messages } = await t.json("GET", `/api/sessions/${view.sessions[0].id}`);
    expect(messages.map((m: any) => m.content)).toEqual([SAMPLE_WORLD.opening]);
    expect((await t.json("GET", `/api/worlds/${t.worldId}/checkpoints`))[0]).toMatchObject({ name: "Before resetting the world", messages: 3 });
  });

  test("a world whose story began with the player gets an empty session", async () => {
    const t = await sampleApp();
    t.provider.narration.push("Mara looked up.");
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I knock." });
    const view = await t.json("POST", `/api/worlds/${t.worldId}/reset`, {});
    expect((await t.json("GET", `/api/sessions/${view.sessions[0].id}`)).messages).toEqual([]);
  });
});

describe("moving a session's text between worlds", () => {
  test("export is a download that import turns into a new session", async () => {
    const t = await played();
    await t.json("PATCH", `/api/sessions/${t.sessionId}`, { title: "Night one: the key!", summary: "Tom got the key." });
    const res = await t.call("GET", `/api/sessions/${t.sessionId}/export`);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="greywick-light-night-one-the-key.session.loomscribe.json"');
    const bundle = (await res.json()) as any;
    expect(bundle).toMatchObject({ format: "loom-scribe-session", version: 1, world: { name: "Greywick Light" }, session: { title: "Night one: the key!" } });
    expect(bundle.messages.map((m: any) => m.role)).toEqual(["assistant", "user", "assistant"]);
    expect(JSON.stringify(bundle)).not.toContain('"debug"');

    const other = await t.json("POST", "/api/worlds", { name: "Elsewhere", templateId: "full-rpg", premise: "" });
    const session = await t.json("POST", `/api/worlds/${other.world.id}/sessions/import`, bundle);
    expect(session).toMatchObject({ worldId: other.world.id, title: "Night one: the key!", summary: "Tom got the key." });
    expect(session.id).not.toBe(t.sessionId);
    const { messages } = await t.json("GET", `/api/sessions/${session.id}`);
    expect(messages.map((m: any) => m.content)).toEqual(bundle.messages.map((m: any) => m.content));
    expect(messages.every((m: any) => !bundle.messages.some((b: any) => b.id === m.id))).toBe(true);
    // Only the text comes across: the other world's record is not written to.
    expect((await t.json("GET", `/api/worlds/${other.world.id}`)).entities.map((e: any) => e.type)).toEqual(["clock"]);
    // Importing the same file twice makes two sessions.
    await t.json("POST", `/api/worlds/${other.world.id}/sessions/import`, bundle);
    expect((await t.json("GET", `/api/worlds/${other.world.id}`)).sessions).toHaveLength(3);
  });

  test("a file that is not a session is refused", async () => {
    const t = await played();
    const world = await (await t.call("GET", `/api/worlds/${t.worldId}/export`)).json();
    for (const body of [world, {}, { format: "loom-scribe-session", version: 1, session: { title: "x" }, messages: [{ id: "a", role: "system", content: "x" }] }]) {
      const res = await t.call("POST", `/api/worlds/${t.worldId}/sessions/import`, body);
      expect(res.status).toBe(400);
    }
  });

  test("a world named in another alphabet still downloads", async () => {
    const t = await played();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { name: "Маяк" });
    const res = await t.call("GET", `/api/worlds/${t.worldId}/export`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="world.loomscribe.json"');
  });
});
