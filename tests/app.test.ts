import { describe, expect, test } from "bun:test";
import { change, sampleApp, testApp } from "./helpers.ts";

describe("turns", () => {
  test("a turn streams the reply and records what it changed", async () => {
    const t = await sampleApp();
    t.provider.narration = ["Mara unhooked the brass key from her belt and dropped it into Tom's palm."];
    t.provider.extraction = [
      { changes: [change({ entity: "Brass Key", entity_type: "item", field: "holder", value: "Tom Arden", evidence: "dropped it into Tom's palm" })], conflicts: [] },
    ];
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask for the key." });
    expect(events.map((e) => e.type).filter((x) => x !== "token")).toEqual(["user", "assistant", "status", "changes", "done"]);
    expect(events.filter((e) => e.type === "token").map((e: any) => e.text).join("")).toContain("dropped it into Tom's palm");

    const { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages).toHaveLength(2);
    expect(messages[1].events[0].summary).toBe("Brass Key \u00b7 held by \u2192 Tom Arden");
    expect(messages[1].debug.sections.length).toBeGreaterThan(3);
    const view = await t.json("GET", `/api/worlds/${t.worldId}`);
    expect(view.entities.find((e: any) => e.name === "Brass Key").data.holder).toBe(t.id("Tom Arden"));

    const extraction = t.provider.chatCalls[0]!;
    expect(extraction.messages[1]!.content).toContain("The player, as Tom Arden, wrote:\nI ask for the key.");
    expect((extraction.response_format as any).type).toBe("json_schema");
  });

  test("a reply that contradicts a hard fact is rewritten once before it is kept", async () => {
    const t = await sampleApp();
    t.provider.narration = ["Mara turned, her green eyes narrowing.", "Mara turned, her grey eyes narrowing."];
    t.provider.extraction = [
      { changes: [], conflicts: [{ entity: "Mara Venn", field: "appearance", key: "eyes", stated: "green", evidence: "her green eyes" }] },
      { changes: [], conflicts: [] },
    ];
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask what she saw." });
    expect(events.some((e) => e.type === "revise")).toBe(true);
    expect(t.provider.streamCalls).toHaveLength(2);
    expect(t.provider.streamCalls[1]!.messages[0]!.content).toContain('Mara Venn: appearance (eyes) is "grey", not "green".');

    const { messages, session } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages[1].content).toBe("Mara turned, her grey eyes narrowing.");
    expect(messages[1].debug.regenerated.previous).toContain("green eyes");
    expect(session.corrections).toEqual([]);
  });

  test("a softer slip is carried into the next turn as a reminder, then cleared", async () => {
    const t = await sampleApp();
    t.provider.narration = ["Out on the landing stage, Mara coiled a rope.", "Mara set the kettle on the range."];
    t.provider.extraction = [
      { changes: [], conflicts: [{ entity: "Mara Venn", field: "location", key: "", stated: "Landing Stage", evidence: "Out on the landing stage" }] },
    ];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait." });
    expect(t.provider.streamCalls).toHaveLength(1);
    const reminder = 'Mara Venn: location is "Keeper\'s Kitchen", not "Landing Stage".';
    expect((await t.json("GET", `/api/sessions/${t.sessionId}`)).session.corrections).toEqual([reminder]);

    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait some more." });
    expect(t.provider.streamCalls[1]!.messages[0]!.content).toContain(reminder);
    expect((await t.json("GET", `/api/sessions/${t.sessionId}`)).session.corrections).toEqual([]);
  });

  test("undo, regenerate and delete each withdraw the right changes", async () => {
    const t = await sampleApp();
    const moodTo = (value: string) => ({ changes: [change({ entity: "Mara Venn", field: "mood", value, evidence: "Mara" })], conflicts: [] });
    const mood = async () => (await t.json("GET", `/api/worlds/${t.worldId}`)).entities.find((e: any) => e.name === "Mara Venn").data.mood;

    t.provider.narration = ["Mara laughed."];
    t.provider.extraction = [moodTo("amused")];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I tell a joke." });
    expect(await mood()).toBe("amused");

    const eventId = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages[1].events[0].id;
    await t.json("POST", `/api/events/${eventId}/undo`);
    expect(await mood()).toBe("wary");
    await t.json("POST", `/api/events/${eventId}/redo`);

    t.provider.narration = ["Mara glared."];
    t.provider.extraction = [moodTo("annoyed")];
    await t.turn(`/api/sessions/${t.sessionId}/regenerate`);
    expect(await mood()).toBe("annoyed");
    const after = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(after.messages.map((m: any) => m.content)).toEqual(["I tell a joke.", "Mara glared."]);

    await t.json("DELETE", `/api/sessions/${t.sessionId}/last`);
    expect(await mood()).toBe("wary");
  });

  test("a turn without a chosen model fails with a clear message", async () => {
    const t = testApp();
    const view = await t.json("POST", "/api/worlds", { sample: true });
    const events = await t.turn(`/api/sessions/${view.sessions[0].id}/turn`, { text: "Hello" });
    expect(events).toEqual([{ type: "error", message: "Choose a chat model in Settings first" }]);
  });
});

describe("world editing", () => {
  test("hand edits go through the same log and can be undone", async () => {
    const t = await sampleApp();
    const created = await t.json("POST", `/api/worlds/${t.worldId}/changes`, {
      changes: [{ op: "create", type: "character", name: "  Pell  " }],
    });
    const pell = created.entities.find((e: any) => e.name === "Pell");
    expect(pell).toBeDefined();
    await t.json("POST", `/api/worlds/${t.worldId}/changes`, {
      changes: [
        { op: "set", entityId: pell.id, field: "appearance", key: "hair", value: "red" },
        { op: "set", entityId: pell.id, field: "location", value: t.id("Landing Stage") },
      ],
    });
    const log = await t.json("GET", `/api/worlds/${t.worldId}/events?limit=3`);
    expect(log.map((e: any) => e.summary)).toEqual(["New character: Pell", "Pell \u00b7 appearance (hair) \u2192 red", "Pell \u00b7 location \u2192 Landing Stage"]);
    expect(log.every((e: any) => e.source === "user")).toBe(true);

    const res = await t.call("POST", `/api/worlds/${t.worldId}/changes`, { changes: [{ op: "set", entityId: "nope", field: "mood", value: "x" }] });
    expect(res.status).toBe(404);
  });

  test("a world survives export and import intact", async () => {
    const t = await sampleApp();
    t.provider.narration = ["Mara laughed."];
    t.provider.extraction = [{ changes: [change({ entity: "Mara Venn", field: "mood", value: "amused", evidence: "Mara laughed" })], conflicts: [] }];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I tell a joke." });

    const bundle = await (await t.call("GET", `/api/worlds/${t.worldId}/export`)).json();
    const copy = await t.json("POST", "/api/worlds/import", bundle);
    const original = await t.json("GET", `/api/worlds/${t.worldId}`);
    expect(copy.world.id).not.toBe(t.worldId);
    expect(copy.entities).toEqual(original.entities.map((e: any) => ({ ...e, worldId: copy.world.id })));
    expect(copy.world.playerId).toBe(original.world.playerId);
    const session = await t.json("GET", `/api/sessions/${copy.sessions[0].id}`);
    expect(session.messages.map((m: any) => m.content)).toEqual(["I tell a joke.", "Mara laughed."]);
    expect(session.messages[1].events).toHaveLength(1);
  });
});

describe("safety", () => {
  test("requests from other sites and other hosts are refused", async () => {
    const t = testApp();
    expect((await t.call("GET", "/api/worlds", undefined, { origin: "https://evil.example.com" })).status).toBe(403);
    expect((await t.call("GET", "/api/worlds", undefined, { host: "rebind.example.com" })).status).toBe(403);
    expect((await t.call("GET", "/api/worlds", undefined, { origin: "http://localhost:5173" })).status).toBe(200);
  });

  test("the API key is write-only", async () => {
    const t = testApp();
    const saved = await t.json("PUT", "/api/settings", { apiKey: "test-key-value", baseUrl: "http://localhost:9999/v1" });
    expect(saved.hasApiKey).toBe(true);
    expect(JSON.stringify(await t.json("GET", "/api/settings"))).not.toContain("test-key-value");
  });
});

describe("proxy endpoint", () => {
  test("world state is added to another frontend's request and its reply is read for changes", async () => {
    const t = await sampleApp();
    t.provider.narration = ["Mara shrugged into a long yellow oilskin."];
    t.provider.extraction = [{ changes: [change({ entity: "Mara Venn", field: "outfit", value: "long yellow oilskin", evidence: "a long yellow oilskin" })], conflicts: [] }];
    const res = await t.call("POST", "/v1/chat/completions", {
      model: "loom-scribe",
      messages: [
        { role: "system", content: "You are a storyteller." },
        { role: "user", content: "I suggest we check the landing." },
      ],
    });
    expect(((await res.json()) as any).choices[0].message.content).toContain("yellow oilskin");
    const sent = t.provider.forwarded[0]!.body;
    expect(sent.model).toBe("test-model");
    expect(sent.messages[0].content).toStartWith("You are a storyteller.");
    expect(sent.messages[0].content).toContain("# World state");
    expect(sent.messages).toHaveLength(2);

    await Bun.sleep(20);
    const view = await t.json("GET", `/api/worlds/${t.worldId}`);
    expect(view.entities.find((e: any) => e.name === "Mara Venn").data.outfit).toBe("long yellow oilskin");
  });
});
