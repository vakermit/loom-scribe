import { describe, expect, test } from "bun:test";
import { change, sampleApp } from "./helpers.ts";

const takes = "Mara Venn unhooked the brass key and put it in his hand.";
const handover = { changes: [change({ entity: "Brass Key", entity_type: "item", field: "holder", value: "Tom Arden", evidence: "put it in his hand" })] };
const climbs = { changes: [change({ entity: "Tom Arden", field: "location", value: "Lamp Room", evidence: "climbed to the lamp room" })] };

const play = async () => {
  const t = await sampleApp();
  const messages = async () => (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages as any[];
  const entity = async (name: string) => (await t.json("GET", `/api/worlds/${t.worldId}`)).entities.find((e: any) => e.name === name).data;
  const say = async (text: string, reply: string, script: object = {}) => {
    t.provider.narration.push(reply);
    t.provider.extraction.push(script);
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text });
  };
  const edit = (id: string, content: unknown) => t.json("PATCH", `/api/messages/${id}`, { content });
  return { t, messages, entity, say, edit };
};

describe("editing a message where it stands", () => {
  test("the player's own line just changes, and nothing is read", async () => {
    const { t, messages, say, edit } = await play();
    await say("I ask for the kee.", takes, handover);
    const [mine, reply] = await messages();
    const calls = t.provider.chatCalls.length;
    const view = await edit(mine.id, "  I ask for the key.  ");
    expect(view.messages[0].content).toBe("I ask for the key.");
    expect(view.messages[1].content).toBe(reply.content);
    expect(view.messages[1].events).toHaveLength(1);
    expect(t.provider.chatCalls.length).toBe(calls);
  });

  test("the newest reply is read again: what it changed is set aside and the new reading takes its place", async () => {
    const { t, messages, entity, say, edit } = await play();
    await say("I ask for the key.", takes, handover);
    expect((await entity("Brass Key")).holder).toBe(t.id("Tom Arden"));
    const reply = (await messages()).at(-1);

    t.provider.extraction.push({});
    const view = await edit(reply.id, "Mara Venn kept her hand on the key and shook her head.");
    const edited = view.messages.at(-1);
    expect(edited.content).toBe("Mara Venn kept her hand on the key and shook her head.");
    expect(edited.events.map((e: any) => e.status)).toEqual(["rejected"]);
    expect((await entity("Brass Key")).holder).toBe(t.id("Mara Venn"));
    // The reader was shown the new wording and the player's line before it.
    const asked = t.provider.chatCalls.at(-1)!.messages.map((m) => m.content).join("\n");
    expect(asked).toContain("kept her hand on the key");
    expect(asked).toContain("I ask for the key.");
  });

  test("an older reply keeps what it changed, and anything newly read from it waits for review", async () => {
    const { t, messages, entity, say, edit } = await play();
    await say("I ask for the key.", takes, handover);
    await say("I wait.", "Mara Venn poured the tea.");
    const old = (await messages())[1];

    // A typo fixed: the handover it recorded must not be undone by that.
    t.provider.extraction.push({});
    let view = await edit(old.id, takes.replace("put it", "pressed it"));
    expect(view.messages[1].events.map((e: any) => e.status)).toEqual(["applied"]);
    expect((await entity("Brass Key")).holder).toBe(t.id("Tom Arden"));

    // A real change of what happened: read, and held back.
    t.provider.extraction.push(climbs);
    view = await edit(old.id, `${takes} Tom Arden climbed to the lamp room.`);
    expect(view.messages[1].events.map((e: any) => e.status).sort()).toEqual(["applied", "pending"]);
    expect((await entity("Tom Arden")).location).toBe(t.id("Keeper's Kitchen"));
    const world = await t.json("GET", `/api/worlds/${t.worldId}`);
    expect(world.pending.map((e: any) => e.summary)).toEqual([expect.stringContaining("Lamp Room")]);
    // The reminders carried into the next turn belong to the newest reply and are left alone.
    expect((await t.json("GET", `/api/sessions/${t.sessionId}`)).session.corrections).toEqual([]);
  });

  test("the version on show is the one that changes", async () => {
    const { t, messages, edit } = await play();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { extraction: "off" } });
    t.provider.narration.push("First wording.", "Second wording.");
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask." });
    await t.turn(`/api/sessions/${t.sessionId}/regenerate`, {});
    const reply = (await messages()).at(-1);
    const view = await edit(reply.id, "Second wording, mended.");
    expect(view.messages.at(-1).versions).toEqual([{ content: "First wording." }, { content: "Second wording, mended." }]);
    expect(view.messages.at(-1).version).toBe(1);
  });

  test("an empty message, an unknown one and an unchanged one", async () => {
    const { t, messages, say } = await play();
    await say("I ask for the key.", takes, handover);
    const reply = (await messages()).at(-1);
    expect((await t.call("PATCH", `/api/messages/${reply.id}`, { content: "   " })).status).toBe(400);
    expect((await t.call("PATCH", `/api/messages/${reply.id}`, {})).status).toBe(400);
    expect((await t.call("PATCH", "/api/messages/nope", { content: "x" })).status).toBe(404);
    const calls = t.provider.chatCalls.length;
    expect((await t.call("PATCH", `/api/messages/${reply.id}`, { content: `${takes}\n` })).status).toBe(200);
    expect(t.provider.chatCalls.length).toBe(calls);
    expect((await messages()).at(-1).events.map((e: any) => e.status)).toEqual(["applied"]);
  });
});
