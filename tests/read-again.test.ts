import { describe, expect, test } from "bun:test";
import { addMessage } from "../src/server/store.ts";
import { change, sampleApp } from "./helpers.ts";

describe("reading the newest reply again", () => {
  const moodTo = (value: string) => ({ changes: [change({ entity: "Mara Venn", field: "mood", value, evidence: "Mara" })], conflicts: [] });
  const mood = async (t: any) => (await t.json("GET", `/api/worlds/${t.worldId}`)).entities.find((e: any) => e.name === "Mara Venn").data.mood;

  test("a reading that failed is made good, and the failure is no longer noted", async () => {
    const t = await sampleApp();
    t.provider.narration = ["Mara laughed."];
    t.provider.extraction = ["this is not JSON at all"];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I tell a joke." });
    const failed = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1);
    expect(failed.debug.extraction.error).toBeTruthy();
    expect(failed.events).toEqual([]);

    t.provider.extraction = [moodTo("amused")];
    const view = await t.json("POST", `/api/sessions/${t.sessionId}/read`);
    expect(view.messages.at(-1).debug.extraction.error).toBeUndefined();
    expect(view.messages.at(-1).events.map((e: any) => e.status)).toEqual(["applied"]);
    expect(await mood(t)).toBe("amused");
  });

  test("a reply the server never got to read is read, and gets a record of the reading", async () => {
    const t = await sampleApp();
    addMessage(t.db, t.sessionId, "user", "I tell a joke.");
    addMessage(t.db, t.sessionId, "assistant", "Mara laughed.");
    t.provider.extraction = [moodTo("amused")];
    const view = await t.json("POST", `/api/sessions/${t.sessionId}/read`);
    expect(view.messages.at(-1).debug.extraction.model).toBeTruthy();
    expect(await mood(t)).toBe("amused");
  });

  test("reading twice does not apply a change twice", async () => {
    const t = await sampleApp();
    t.provider.narration = ["Mara laughed."];
    t.provider.extraction = [moodTo("amused"), moodTo("amused")];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I tell a joke." });
    const view = await t.json("POST", `/api/sessions/${t.sessionId}/read`);
    expect(view.messages.at(-1).events.filter((e: any) => e.status === "applied").length).toBe(1);
  });

  test("there has to be a reply to read", async () => {
    const t = await sampleApp();
    addMessage(t.db, t.sessionId, "user", "I wait.");
    expect(t.json("POST", `/api/sessions/${t.sessionId}/read`)).rejects.toThrow(/not a reply/);
  });
});
