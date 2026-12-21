import { describe, expect, test } from "bun:test";
import { change, sampleApp } from "./helpers.ts";

const NOTE = "I think Mara is covering for the pilot's family. Zanzibar-quartz.";

describe("the player's own notes", () => {
  test("are kept with the session and come back with it", async () => {
    const t = await sampleApp();
    expect((await t.json("GET", `/api/sessions/${t.sessionId}`)).session.notes).toBe("");
    expect((await t.json("PATCH", `/api/sessions/${t.sessionId}`, { notes: NOTE })).notes).toBe(NOTE);
    expect((await t.json("GET", `/api/sessions/${t.sessionId}`)).session.notes).toBe(NOTE);
    expect((await t.json("GET", `/api/worlds/${t.worldId}`)).sessions[0].notes).toBe(NOTE);
  });

  test("are never sent to a model: not to the narrator, the reader, or when asking for a move", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/sessions/${t.sessionId}`, { notes: NOTE });
    t.provider.narration = ['Mara looked up. "Lamp was lit," she said.'];
    t.provider.extraction = [{ changes: [change({ entity: "Mara Venn", field: "mood", value: "guarded", evidence: "Lamp was lit" })], conflicts: [] }];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about the lamp." });
    t.provider.extraction = ["1. I wait."];
    await t.json("POST", `/api/sessions/${t.sessionId}/suggest`, {});
    const everything = JSON.stringify([...t.provider.streamCalls, ...t.provider.chatCalls]);
    expect(t.provider.streamCalls.length + t.provider.chatCalls.length).toBeGreaterThan(2);
    expect(everything).not.toContain("Zanzibar-quartz");
  });

  test("are cut at twenty thousand characters, and renaming a session leaves them alone", async () => {
    const t = await sampleApp();
    expect((await t.json("PATCH", `/api/sessions/${t.sessionId}`, { notes: "x".repeat(25_000) })).notes.length).toBe(20_000);
    await t.json("PATCH", `/api/sessions/${t.sessionId}`, { notes: NOTE });
    expect((await t.json("PATCH", `/api/sessions/${t.sessionId}`, { title: "Renamed" })).notes).toBe(NOTE);
  });

  test("travel with an exported session and an exported world", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/sessions/${t.sessionId}`, { notes: NOTE });
    const one = await t.json("GET", `/api/sessions/${t.sessionId}/export`);
    expect(one.session.notes).toBe(NOTE);
    const back = await t.json("POST", `/api/worlds/${t.worldId}/sessions/import`, one);
    const sessions = (await t.json("GET", `/api/worlds/${t.worldId}`)).sessions;
    expect(sessions.at(-1).notes).toBe(NOTE);
    expect(back).toBeDefined();
    const whole = await t.json("GET", `/api/worlds/${t.worldId}/export`);
    const copy = await t.json("POST", "/api/worlds/import", whole);
    expect(copy.sessions.map((s: any) => s.notes)).toContain(NOTE);
  });
});
