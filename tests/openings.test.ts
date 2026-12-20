import { describe, expect, test } from "bun:test";
import { parseCard } from "../src/server/cards.ts";
import { cleanOpenings } from "../src/server/store.ts";
import { sampleApp, testApp } from "./helpers.ts";

const card = {
  spec: "chara_card_v2",
  spec_version: "2.0",
  data: {
    name: "Old Fenn",
    description: "{{char}} is the ferryman who rows {{user}} out to the rock.",
    first_mes: "{{char}} spat over the side. \"Sit still, {{user}}.\"",
    alternate_greetings: ["The ferry was late. {{char}} did not say why.", "", "  ", "{{user}} found {{char}} asleep in the boat."],
    group_only_greetings: ["Everyone aboard."],
  },
};
const bytes = (o: object) => new TextEncoder().encode(JSON.stringify(o));

describe("a card's greetings", () => {
  test("all of them are read, with the names filled in, and the note says where they went", () => {
    const r = parseCard(bytes(card), { playerName: "Tom Arden" });
    expect(r.greeting).toBe('Old Fenn spat over the side. "Sit still, Tom Arden."');
    expect(r.greetings).toEqual([r.greeting, "The ferry was late. Old Fenn did not say why.", "Tom Arden found Old Fenn asleep in the boat."]);
    expect(r.notes).toContain("2 alternate greetings were kept as openings: an empty session offers them to start from.");
    expect(r.notes).toContain("1 group-only greeting was not imported.");
    expect(parseCard(bytes({ name: "Wren" })).greetings).toEqual([]);
  });

  test("importing the card keeps every greeting as an opening of the world, once", async () => {
    const t = await sampleApp();
    const before = (await t.json("GET", `/api/worlds/${t.worldId}`)).world.settings.openings;
    expect(before).toEqual([{ from: "Greywick Light", text: expect.stringContaining("The tide had turned") }]);
    const res = await t.json("POST", `/api/worlds/${t.worldId}/cards?session=${t.sessionId}`, card);
    expect(res.world.settings.openings.map((o: any) => [o.from, o.text.slice(0, 14)])).toEqual([
      ["Greywick Light", "The tide had t"],
      ["Old Fenn", "Old Fenn spat "],
      ["Old Fenn", "The ferry was "],
      ["Old Fenn", "Tom Arden foun"],
    ]);
    const again = await t.json("POST", `/api/worlds/${t.worldId}/cards`, card);
    expect(again.world.settings.openings).toHaveLength(4);
  });
});

describe("starting a session from an opening", () => {
  const withCard = async () => {
    const t = await sampleApp();
    await t.json("POST", `/api/worlds/${t.worldId}/cards`, card);
    const session = await t.json("POST", `/api/worlds/${t.worldId}/sessions`, { title: "Second go" });
    return { t, session };
  };

  test("an empty session takes the chosen passage as the narrator's first words, and nothing is read from it", async () => {
    const { t, session } = await withCard();
    const view = await t.json("POST", `/api/sessions/${session.id}/opening`, { index: 2 });
    expect(view.messages.map((m: any) => [m.role, m.content])).toEqual([["assistant", "The ferry was late. Old Fenn did not say why."]]);
    expect(t.provider.chatCalls).toHaveLength(0);
    // The story then goes on from it.
    t.provider.narration.push("Old Fenn shrugged.");
    await t.turn(`/api/sessions/${session.id}/turn`, { text: "I ask why." });
    const sent = t.provider.streamCalls[0]!.messages;
    expect(sent.slice(-2).map((m) => [m.role, m.content.split("\n")[0]])).toEqual([["assistant", "The ferry was late. Old Fenn did not say why."], ["user", "I ask why."]]);
  });

  test("a session that has started, or an opening that is not there, is refused", async () => {
    const { t, session } = await withCard();
    expect((await t.call("POST", `/api/sessions/${session.id}/opening`, { index: 9 })).status).toBe(400);
    expect((await t.call("POST", `/api/sessions/${session.id}/opening`, {})).status).toBe(400);
    expect((await t.call("POST", `/api/sessions/${session.id}/opening`, { index: 0 })).status).toBe(200);
    expect((await t.call("POST", `/api/sessions/${session.id}/opening`, { index: 1 })).status).toBe(409);
    expect((await t.json("GET", `/api/sessions/${session.id}`)).messages).toHaveLength(1);
  });

  test("an opening can be removed, and a saved settings form cannot bring it back or add one", async () => {
    const { t } = await withCard();
    const stale = (await t.json("GET", `/api/worlds/${t.worldId}`)).world.settings;
    const view = await t.json("DELETE", `/api/worlds/${t.worldId}/openings/1`);
    expect(view.world.settings.openings.map((o: any) => o.text.slice(0, 9))).toEqual(["The tide ", "The ferry", "Tom Arden"]);
    expect((await t.call("DELETE", `/api/worlds/${t.worldId}/openings/7`)).status).toBe(404);
    const saved = await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { ...stale, temperature: 0.5, openings: [...stale.openings, { from: "x", text: "Injected." }] } });
    expect(saved.world.settings.temperature).toBe(0.5);
    expect(saved.world.settings.openings).toHaveLength(3);
  });

  test("openings travel with an exported world, and a file's odd ones are dropped on the way in", async () => {
    const { t } = await withCard();
    const bundle = await (await t.call("GET", `/api/worlds/${t.worldId}/export`)).json();
    expect(bundle.world.settings.openings).toHaveLength(4);
    bundle.world.settings.openings.push({ from: 7, text: "  Kept, with no source.  " }, { text: 12 }, "nope", { from: "Dup", text: bundle.world.settings.openings[0].text });
    const copy = await t.json("POST", "/api/worlds/import", bundle);
    expect(copy.world.settings.openings).toHaveLength(5);
    expect(copy.world.settings.openings.at(-1)).toEqual({ from: "", text: "Kept, with no source." });
  });

  test("a blank world has none, and the list is capped", async () => {
    const t = await testApp();
    const made = await t.json("POST", "/api/worlds", { name: "Empty", templateId: "full-rpg" });
    expect(made.world.settings.openings).toEqual([]);
    expect(cleanOpenings(Array.from({ length: 40 }, (_, i) => ({ from: "a", text: `Passage ${i}` })))).toHaveLength(24);
    expect(cleanOpenings("nope")).toEqual([]);
  });
});
