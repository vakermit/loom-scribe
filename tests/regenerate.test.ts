import { describe, expect, test } from "bun:test";
import { change, sampleApp } from "./helpers.ts";

describe("asking for another reply when none comes", () => {
  const moodTo = (value: string) => ({ changes: [change({ entity: "Mara Venn", field: "mood", value, evidence: "Mara" })], conflicts: [] });

  test("a model server that fails leaves the reply, its changes and its place as they were", async () => {
    const t = await sampleApp();
    const mood = async () => (await t.json("GET", `/api/worlds/${t.worldId}`)).entities.find((e: any) => e.name === "Mara Venn").data.mood;
    t.provider.narration = ["Mara laughed."];
    t.provider.extraction = [moodTo("amused")];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I tell a joke." });
    const before = await t.json("GET", `/api/sessions/${t.sessionId}`);

    t.provider.streamError = "The model server is not answering";
    const events = await t.turn(`/api/sessions/${t.sessionId}/regenerate`);
    expect(events.some((e) => e.type === "error")).toBe(true);

    const after = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(after.messages.map((m: any) => [m.id, m.content])).toEqual(before.messages.map((m: any) => [m.id, m.content]));
    expect(after.messages.at(-1).events.map((e: any) => e.status)).toEqual(["applied"]);
    expect(await mood()).toBe("amused");

    // And once the server is back, another reply can be had as usual, with the old one kept beside it.
    t.provider.streamError = undefined;
    t.provider.narration = ["Mara glared."];
    t.provider.extraction = [moodTo("annoyed")];
    await t.turn(`/api/sessions/${t.sessionId}/regenerate`);
    const last = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1);
    expect(last.versions.map((v: any) => v.content)).toEqual(["Mara laughed.", "Mara glared."]);
    expect(await mood()).toBe("annoyed");
  });

  test("a change the player had undone is still undone after a failed try", async () => {
    const t = await sampleApp();
    t.provider.narration = ["Mara laughed."];
    t.provider.extraction = [moodTo("amused")];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I tell a joke." });
    const eventId = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1).events[0].id;
    await t.json("POST", `/api/events/${eventId}/undo`);

    t.provider.streamError = "down";
    await t.turn(`/api/sessions/${t.sessionId}/regenerate`);
    const last = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1);
    expect(last.content).toBe("Mara laughed.");
    expect(last.events.map((e: any) => e.status)).toEqual(["undone"]);
  });
});
