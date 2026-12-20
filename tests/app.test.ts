import { describe, expect, test } from "bun:test";
import { change, sampleApp, testApp } from "./helpers.ts";
import type { ChatRequest } from "../src/server/providers/types.ts";
import { createApp } from "../src/server/app.ts";
import { openDb } from "../src/server/db.ts";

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

    // The debug record of a turn: what was injected and how large, what the extractor said, what was refused, what clashed.
    const debug = messages[1].debug;
    expect(debug.sections.every((s: any) => typeof s.tokens === "number" && s.tokens > 0)).toBe(true);
    expect(debug.system).toContain("Mara Venn");
    expect(typeof debug.extraction.raw).toBe("string");
    expect(Array.isArray(debug.extraction.dropped)).toBe(true);
    expect(Array.isArray(debug.extraction.clashes)).toBe(true);
    expect(debug.regenerated.reason).toContain("grey");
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

describe("turn edge cases", () => {
  const eyes = (stated = "green") => ({
    changes: [],
    conflicts: [{ entity: "Mara Venn", field: "appearance", key: "eyes", stated, evidence: `her ${stated} eyes` }],
  });
  const reminder = 'Mara Venn: appearance (eyes) is "grey", not "green".';

  test("stopping mid-reply keeps the partial text as the reply and reads nothing from it", async () => {
    const t = await sampleApp();
    t.provider.streamDelayMs = 15;
    t.provider.narration = ["Mara set down the kettle and looked at the window for a long while before she spoke again."];
    const stop = new AbortController();
    const res = await t.send("POST", `/api/sessions/${t.sessionId}/turn`, JSON.stringify({ text: "I wait." }), { "content-type": "application/json" }, stop.signal);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let seen = "";
    while (!seen.includes('"type":"token"')) seen += decoder.decode((await reader.read()).value ?? new Uint8Array(), { stream: true });
    // Let a couple more tokens through, then stop the way a browser does: abort the request and drop the stream.
    await Bun.sleep(40);
    stop.abort();
    await reader.cancel().catch(() => {});
    await Bun.sleep(80);

    const { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages.map((m: any) => m.role)).toEqual(["user", "assistant"]);
    const partial = messages[1].content as string;
    expect(partial.length).toBeGreaterThan(0);
    expect("Mara set down the kettle and looked at the window for a long while before she spoke again.").toStartWith(partial);
    expect(partial).not.toContain("spoke again.");
    expect(t.provider.chatCalls).toHaveLength(0);
  });

  // A token that was already received (several lines in one network chunk, or a server that ignores the stop)
  // arrives after the browser has dropped the stream. The turn must still end by saving what was written.
  test("stopping mid-reply keeps the partial text even if one more token was already on its way", async () => {
    const t = await sampleApp();
    const reply = "Mara set down the kettle and looked at the window for a long while before she spoke again.";
    t.provider.chatStream = async function* (this: typeof t.provider, req: ChatRequest, signal?: AbortSignal) {
      this.streamCalls.push(req);
      let late = 0;
      for (const piece of reply.split(/(?<= )/)) {
        await Bun.sleep(15);
        if (signal?.aborted && late++ >= 1) throw new DOMException("The operation was aborted.", "AbortError");
        yield piece;
      }
    }.bind(t.provider);
    const stop = new AbortController();
    const res = await t.send("POST", `/api/sessions/${t.sessionId}/turn`, JSON.stringify({ text: "I wait." }), { "content-type": "application/json" }, stop.signal);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let seen = "";
    while (!seen.includes('"type":"token"')) seen += decoder.decode((await reader.read()).value ?? new Uint8Array(), { stream: true });
    await Bun.sleep(40);
    stop.abort();
    await reader.cancel().catch(() => {});
    await Bun.sleep(100);
    const { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages.map((m: any) => m.role)).toEqual(["user", "assistant"]);
  });

  test("a turn regenerates at most once even if the second reply clashes too", async () => {
    const t = await sampleApp();
    t.provider.narration = ["Mara turned, her green eyes narrowing.", "Mara looked up, her green eyes bright.", "A third reply that must never be asked for."];
    t.provider.extraction = [eyes(), eyes()];
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask what she saw." });
    expect(events.filter((e) => e.type === "revise")).toHaveLength(1);
    expect(events.at(-1)).toEqual({ type: "done" });
    expect(t.provider.streamCalls).toHaveLength(2);
    expect(t.provider.chatCalls).toHaveLength(2);
    expect(t.provider.narration).toEqual(["A third reply that must never be asked for."]);
    const { messages, session } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages[1].content).toBe("Mara looked up, her green eyes bright.");
    expect(session.corrections).toEqual([reminder]);
  });

  test("with regenerateOnClash off, a clashing reply is kept and the clash becomes next turn's correction", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { regenerateOnClash: false } });
    t.provider.narration = ["Mara turned, her green eyes narrowing.", "Mara poured the tea."];
    t.provider.extraction = [eyes()];
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask what she saw." });
    expect(events.some((e) => e.type === "revise")).toBe(false);
    expect(t.provider.streamCalls).toHaveLength(1);
    const { messages, session } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages[1].content).toBe("Mara turned, her green eyes narrowing.");
    expect(session.corrections).toEqual([reminder]);

    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I drink." });
    expect(t.provider.streamCalls[1]!.messages[0]!.content).toContain(reminder);
  });

  test("extraction uses the extraction model when one is set, and the chat model otherwise", async () => {
    const t = await sampleApp();
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait." });
    expect(t.provider.chatCalls[0]!.model).toBe("test-model");
    await t.json("PUT", "/api/settings", { extractModel: "small-reader" });
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait again." });
    expect(t.provider.chatCalls[1]!.model).toBe("small-reader");
    expect(t.provider.streamCalls[1]!.model).toBe("test-model");
    expect((events.find((e) => e.type === "changes") as any).debug.extraction.model).toBe("small-reader");
  });

  test("with extraction off, no extraction call is made", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { extraction: "off" } });
    t.provider.extraction = [{ changes: [change({ entity: "Mara Venn", field: "mood", value: "amused", evidence: "Mara" })] }];
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I tell a joke." });
    expect(events.at(-1)).toEqual({ type: "done" });
    expect(t.provider.chatCalls).toHaveLength(0);
    expect((events.find((e) => e.type === "changes") as any).events).toEqual([]);
  });

  test("malformed extractor output records nothing, reports an error, and the turn still finishes", async () => {
    const t = await sampleApp();
    t.provider.narration = ["Mara laughed."];
    t.provider.extraction = ["I could not find any changes, sorry."];
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I tell a joke." });
    expect(events.at(-1)).toEqual({ type: "done" });
    const changes = events.find((e) => e.type === "changes") as any;
    expect(changes.events).toEqual([]);
    expect(changes.debug.extraction.error).toContain("did not return JSON");
    expect(changes.debug.extraction.raw).toBe("I could not find any changes, sorry.");
    const { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages[1].events).toEqual([]);
    expect(messages[1].debug.extraction.error).toContain("did not return JSON");
    expect(await t.json("GET", `/api/worlds/${t.worldId}/events?limit=500`)).toSatisfy((log: any[]) => log.every((e) => e.source === "seed"));
  });

  test("a fact recorded early is still in the system prompt after that exchange is trimmed from the history", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { contextLength: 3000, replyReserve: 200, summarize: "off" } });
    t.provider.narration = ["Mara shrugged into a long yellow oilskin."];
    t.provider.extraction = [{ changes: [change({ entity: "Mara Venn", field: "outfit", value: "long yellow oilskin", evidence: "a long yellow oilskin" })] }];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask her to come down to the landing." });

    const long = (n: number) => `Reply ${n}. ${"The tide ran on past the rock and nobody spoke. ".repeat(14)}`;
    let dropped = 0;
    for (let n = 1; dropped < 2 && n <= 15; n++) {
      t.provider.narration = [long(n)];
      const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: `Turn ${n}: I wait.` });
      dropped = (events.find((e) => e.type === "changes") as any).debug.historyDropped;
    }
    expect(dropped).toBeGreaterThanOrEqual(2);
    const [system, ...sent] = t.provider.streamCalls.at(-1)!.messages;
    expect(sent.some((m) => m.content.includes("yellow oilskin") || m.content.includes("come down to the landing"))).toBe(false);
    expect(system!.content).toContain("outfit: long yellow oilskin");
  });
});

describe("review queue", () => {
  test("a status change is held for review; accepting applies it and rejecting leaves the record alone", async () => {
    const t = await sampleApp();
    const mara = async () => (await t.json("GET", `/api/worlds/${t.worldId}`)).entities.find((e: any) => e.name === "Mara Venn").data;
    t.provider.narration = ["Mara crumpled to the floor, unconscious.", "Mara lay very still, as if dead."];
    t.provider.extraction = [
      { changes: [change({ entity: "Mara Venn", field: "status", value: "unconscious", evidence: "crumpled to the floor, unconscious" })] },
      { changes: [change({ entity: "Mara Venn", field: "status", value: "dead", evidence: "lay very still, as if dead" })] },
    ];
    const first = (await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I watch her." })).find((e) => e.type === "changes") as any;
    expect(first.events).toHaveLength(1);
    expect(first.events[0]).toMatchObject({ status: "pending", risk: "high" });
    expect((await mara()).status).toBe("alive");
    const view = await t.json("GET", `/api/worlds/${t.worldId}`);
    expect(view.pending.map((e: any) => e.id)).toEqual([first.events[0].id]);

    const accepted = await t.json("POST", `/api/events/${first.events[0].id}/accept`);
    expect(accepted.event.status).toBe("applied");
    expect((await mara()).status).toBe("unconscious");

    const second = (await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I check her pulse." })).find((e) => e.type === "changes") as any;
    expect(second.events[0].status).toBe("pending");
    const before = await mara();
    const rejected = await t.json("POST", `/api/events/${second.events[0].id}/reject`);
    expect(rejected.event.status).toBe("rejected");
    expect(rejected.pending).toEqual([]);
    expect(await mara()).toEqual(before);
    expect(before.status).toBe("unconscious");
  });

  test("a change less certain than the world's auto-apply threshold is held for review", async () => {
    const t = await sampleApp();
    const moodChange = { changes: [change({ entity: "Mara Venn", field: "mood", value: "amused", evidence: "Mara laughed" })] };
    // A grounded quote with no stated confidence counts as 0.9: applied at the default 0.6, held at 0.95.
    t.provider.narration = ["Mara laughed.", "Mara laughed."];
    t.provider.extraction = [moodChange];
    const applied = (await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I tell a joke." })).find((e) => e.type === "changes") as any;
    expect(applied.events[0]).toMatchObject({ status: "applied", confidence: 0.9 });

    await t.json("DELETE", `/api/sessions/${t.sessionId}/last`);
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { autoApplyThreshold: 0.95 } });
    t.provider.extraction = [moodChange];
    const held = (await t.turn(`/api/sessions/${t.sessionId}/regenerate`)).find((e) => e.type === "changes") as any;
    expect(held.events[0]).toMatchObject({ status: "pending", risk: "low", confidence: 0.9 });
    expect((await t.json("GET", `/api/worlds/${t.worldId}`)).entities.find((e: any) => e.name === "Mara Venn").data.mood).toBe("wary");
  });
});

describe("proxy endpoint, the shapes real clients send", () => {
  test("content sent as parts is read as text here and passed on untouched", async () => {
    const t = await sampleApp();
    t.provider.narration = ["Mara handed Tom the brass key."];
    t.provider.extraction = [{ changes: [change({ entity: "Brass Key", entity_type: "item", field: "holder", value: "Tom Arden", evidence: "handed Tom the brass key" })] }];
    const image = { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } };
    const messages = [
      { role: "user", content: "Hello." },
      { role: "assistant", content: [{ type: "text", text: "Mara nodded." }] },
      { role: "user", content: [{ type: "text", text: "I ask Mara for the brass key." }, image] },
    ];
    const res = await t.call("POST", "/v1/chat/completions", { model: "loom-scribe", messages });
    expect(res.status).toBe(200);
    // The reply is read for changes once the client has had all of it.
    expect(await res.json()).toEqual({ choices: [{ message: { role: "assistant", content: "Mara handed Tom the brass key." } }] });
    const sent = t.provider.forwarded[0]!.body.messages;
    expect(sent[0].role).toBe("system");
    expect(sent.slice(1)).toEqual(messages);
    // The reader was given the words of the last user turn, not "[object Object]".
    await Bun.sleep(20);
    const asked = t.provider.chatCalls.at(-1)!.messages.map((m) => m.content).join("\n");
    expect(asked).toContain("I ask Mara for the brass key.");
    expect(asked).not.toContain("[object Object]");
    const key = (await t.json("GET", `/api/worlds/${t.worldId}`)).entities.find((e: any) => e.name === "Brass Key");
    expect(key.data.holder).toBe(t.id("Tom Arden"));
  });

  test("a developer message counts as a system message; tool traffic is passed on and not read as chat", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { extraction: "off" } });
    const tool = [
      { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "roll", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "c1", content: "17" },
    ];
    const res = await t.call("POST", "/v1/chat/completions", {
      messages: [{ role: "developer", content: "Be brief." }, { role: "system", content: [{ type: "text", text: "Stay in period." }] }, { role: "user", content: "I roll." }, ...tool, { role: "user", content: null }],
    });
    expect(res.status).toBe(200);
    const sent = t.provider.forwarded[0]!.body.messages;
    expect(sent.map((m: any) => m.role)).toEqual(["system", "user", "assistant", "tool", "user"]);
    expect(sent[0].content).toStartWith("Be brief.\n\nStay in period.\n\nYou are the narrator");
    expect(sent.slice(2, 4)).toEqual(tool);
  });

  test("thinking written into a proxied reply is not read as story", async () => {
    const t = await sampleApp();
    t.provider.narration = ["<think>Maybe Mara dies here? No.</think>\n\nMara poured the tea."];
    t.provider.extraction = [{}];
    await (await t.call("POST", "/v1/chat/completions", { messages: [{ role: "user", content: "I sit." }] })).text();
    await Bun.sleep(20);
    const asked = t.provider.chatCalls.at(-1)!.messages.map((m) => m.content).join("\n");
    expect(asked).toContain("Mara poured the tea.");
    expect(asked).not.toContain("Maybe Mara dies");
  });
});

describe("proxy endpoint, more", () => {
  const upstreamSse = [
    'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"Mara shrugged "}}]}\n\n',
    ": keep-alive\n\n",
    'data: {"choices":[{"delta":{"content":"into a caf\u00e9 apron."}}]}\n\n',
    "data: [DONE]\n\n",
  ];

  test("a streamed upstream reply reaches the client byte for byte", async () => {
    const t = await sampleApp();
    const bytes = new TextEncoder().encode(upstreamSse.join(""));
    t.provider.forwardResponse = () =>
      new Response(
        new ReadableStream({
          start(c) {
            // Split mid-character to make sure nothing is decoded and re-encoded on the way.
            for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7));
            c.close();
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    const res = await t.call("POST", "/v1/chat/completions", { model: "loom-scribe", stream: true, messages: [{ role: "user", content: "I wait." }] });
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    await Bun.sleep(20);
  });

  test("with two worlds and none chosen, the client's messages are forwarded untouched", async () => {
    const t = await sampleApp();
    await t.json("POST", "/api/worlds", { sample: true });
    const messages = [
      { role: "system", content: "You are a storyteller." },
      { role: "user", content: "I suggest we check the landing." },
    ];
    await t.call("POST", "/v1/chat/completions", { model: "loom-scribe", messages });
    expect(t.provider.forwarded[0]!.body.messages).toEqual(messages);
    expect(t.provider.forwarded[0]!.body.model).toBe("test-model");
  });

  test("the x-loom-world header picks a world by name, ignoring case", async () => {
    const t = await sampleApp();
    await t.json("POST", "/api/worlds", { name: "Fog Crossing", templateId: "characters-narrative", premise: "A crossing in thick fog." });
    const send = (world: string) =>
      t.call("POST", "/v1/chat/completions", { model: "loom-scribe", messages: [{ role: "user", content: "I wait." }] }, { "x-loom-world": world });
    await send("gREYWICK light");
    await send("FOG CROSSING");
    const [greywick, fog] = t.provider.forwarded.map((f) => f.body.messages[0].content as string);
    expect(greywick).toContain("Greywick Light is a lighthouse");
    expect(greywick).toContain("### Mara Venn (character)");
    expect(fog).toContain("A crossing in thick fog.");
    expect(fog).not.toContain("Mara Venn");
    await Bun.sleep(20);
  });
});

describe("bundles", () => {
  test("the same bundle can be imported twice, giving two equal copies", async () => {
    const t = await sampleApp();
    const bundle = await (await t.call("GET", `/api/worlds/${t.worldId}/export`)).json();
    const a = await t.json("POST", "/api/worlds/import", bundle);
    const b = await t.json("POST", "/api/worlds/import", bundle);
    expect(await t.json("GET", "/api/worlds")).toHaveLength(3);
    expect(new Set([t.worldId, a.world.id, b.world.id]).size).toBe(3);
    expect(a.sessions[0].id).not.toBe(b.sessions[0].id);
    const strip = (view: any) => view.entities.map(({ worldId: _w, ...e }: any) => e);
    const original = await t.json("GET", `/api/worlds/${t.worldId}`);
    expect(strip(a)).toEqual(strip(original));
    expect(strip(b)).toEqual(strip(original));
  });

  test("JSON that is not a bundle is refused with a 400 and creates no world", async () => {
    const t = await sampleApp();
    for (const body of [{ hello: "there" }, { format: "loom-scribe-world", version: 2, world: {} }, []]) {
      const res = await t.call("POST", "/api/worlds/import", body);
      expect(res.status).toBe(400);
      expect(((await res.json()) as any).error).toBe("Not a Loom Scribe world bundle");
    }
    expect(await t.json("GET", "/api/worlds")).toHaveLength(1);
  });
});

describe("the UI carried inside the program", () => {
  test("its files are served from memory, and any other path is a page of the UI", async () => {
    const { setEmbedded, embedded, typeOf } = await import("../src/embedded.ts");
    const b64 = (s: string) => Buffer.from(s).toString("base64");
    setEmbedded({ "index.html": { type: typeOf("index.html"), base64: b64("<!doctype html><title>Loom Scribe</title>") }, "assets/app.js": { type: typeOf("app.js"), base64: b64("console.log(1)") } });
    const app = createApp({ db: openDb(":memory:"), assets: embedded() });
    const get = (path: string) => app(new Request(`http://localhost:4747${path}`, { headers: { host: "localhost:4747" } }));
    const js = await get("/assets/app.js");
    expect([js.status, js.headers.get("content-type"), await js.text()]).toEqual([200, "text/javascript; charset=utf-8", "console.log(1)"]);
    for (const path of ["/", "/index.html", "/some/page", "/assets/missing.js"]) {
      const page = await get(path);
      expect([page.status, page.headers.get("content-type")]).toEqual([200, "text/html; charset=utf-8"]);
      expect(await page.text()).toContain("<title>Loom Scribe</title>");
    }
    // The API is still the API.
    expect((await get("/api/health")).status).toBe(200);
    expect(typeOf("x.unknown")).toBe("application/octet-stream");
  });
});
