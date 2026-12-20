import { describe, expect, test } from "bun:test";
import { sampleWorld } from "../src/bench/run.ts";
import { applyChange } from "../src/server/events.ts";
import { type RawExtraction, buildSecondLook, parseSecondLook } from "../src/server/extract.ts";
import { getTemplate } from "../src/server/templates.ts";
import { change, sampleApp } from "./helpers.ts";

const template = getTemplate("full-rpg");
const HAPPENS = "changes during this exchange";
const ASSUMED = "was already so before this exchange";
const UNSAID = "the exchange does not say";
const nothing: RawExtraction = { changes: [], conflicts: [] };

/** The sample world: Tom and Mara in the kitchen, Ilse at the landing stage, Mara holding the key. */
function look(reply: string, first: RawExtraction = nothing, setup: [string, string, string][] = [], user = "I wait.") {
  const { world, entities } = sampleWorld();
  const id = (name: string) => [...entities.values()].find((e) => e.name === name)!.id;
  for (const [name, field, value] of setup) applyChange(entities, world.id, { op: "set", entityId: id(name), field, value: value ? id(value) : "" }, template);
  const built = buildSecondLook({ model: "m", world, template, entities, userText: user, replyText: reply }, first);
  return { built, keys: built?.questions.map((q) => q.key) ?? [] };
}

describe("second look: what gets asked", () => {
  test("nothing, when the reply names nobody out of place and no item", () => {
    expect(look("Mara stirred the pot and said nothing.").built).toBeUndefined();
    expect(look("The wind got up.").built).toBeUndefined();
  });

  test("where someone is, when the record has them elsewhere and the reply names them", () => {
    const { built, keys } = look('Ilse put her head round the door. "Post," she said.');
    expect(keys).toEqual(["where is Ilse Brandt"]);
    const schema = (built!.request.response_format as any).json_schema.schema;
    expect(schema.required).toEqual(["where is Ilse Brandt"]);
    expect(schema.properties["where is Ilse Brandt"].properties.value.enum).toEqual(["Landing Stage", "Keeper's Kitchen", "Lamp Room", "none"]);
    expect(schema.properties["where is Ilse Brandt"].properties.shown.enum).toEqual([HAPPENS, ASSUMED, UNSAID]);
    const prompt = built!.request.messages[1]!.content;
    expect(prompt).toContain("- Ilse Brandt is in: Landing Stage");
    expect(prompt).toContain("- Tom Arden (the player's character) is in: Keeper's Kitchen");
  });

  test("whoever the player leaves behind, once the first reading has moved the player", () => {
    const first: RawExtraction = { changes: [{ op: "set", entity: "Tom Arden", entity_type: "character", field: "location", value: "Lamp Room" }], conflicts: [] };
    const { keys, built } = look("Tom climbed to the lamp room. Mara came up behind him without a sound.", first);
    expect(keys).toEqual(["where is Mara Venn"]);
    expect(built!.request.messages[1]!.content).toContain("- Tom Arden (the player's character) is in: Lamp Room");
  });

  test("where the player is, when the exchange names another place and the first reading left the player put", () => {
    const { keys, built } = look("Ilse led the way up the steps.", nothing, [["Tom Arden", "location", "Landing Stage"]], "We both climb back up to the kitchen.");
    expect(keys[0]).toBe("where is Tom Arden");
    const prompt = built!.request.messages[1]!.content;
    expect(prompt).toContain("- Tom Arden is in: Landing Stage");
    expect(prompt).not.toContain("(the player's character)");
    // The full name of a place counts as well as its plain noun.
    expect(look("Tom thought of the lamp room above.").keys).toEqual(["where is Tom Arden"]);
  });

  test("the player is not asked about when no other place is named, or when the first reading moved them", () => {
    expect(look("The kitchen was warm. Mara said nothing.").built).toBeUndefined();
    const first: RawExtraction = { changes: [{ op: "set", entity: "Tom Arden", entity_type: "character", field: "location", value: "Lamp Room" }], conflicts: [] };
    expect(look("Tom climbed to the lamp room alone.", first).built).toBeUndefined();
  });

  test("not about a fact the first reading already reported", () => {
    const first: RawExtraction = { changes: [{ op: "set", entity: "Ilse Brandt", entity_type: "character", field: "location", value: "Keeper's Kitchen" }], conflicts: [] };
    expect(look("Ilse came in out of the rain.", first).built).toBeUndefined();
  });

  test("who holds an item the reply names, by its full name or its plain noun", () => {
    expect(look("Mara turned the brass key over in her fingers.").keys).toEqual(["who holds Brass Key"]);
    const { keys, built } = look("She slid the key across the table.");
    expect(keys).toEqual(["who holds Brass Key"]);
    const q = (built!.request.response_format as any).json_schema.schema.properties["who holds Brass Key"];
    expect(q.properties.value.enum).toEqual(["Tom Arden", "Mara Venn", "Ilse Brandt", "none"]);
    expect(built!.request.messages[1]!.content).toContain("- Brass Key is held by: Mara Venn");
  });

  test("an item named only in the player's own message is asked about too", () => {
    expect(look("Mara watched him go without a word.", nothing, [], "I take the key and climb to the lamp room.").keys).toContain("who holds Brass Key");
  });

  test("an item is skipped when the first reading said who holds it or where it lies", () => {
    for (const field of ["holder", "location"]) {
      const first: RawExtraction = { changes: [{ op: "set", entity: "Brass Key", entity_type: "item", field, value: "x" }], conflicts: [] };
      expect(look("She slid the key across the table.", first).built).toBeUndefined();
    }
  });

  test("a first-reading conflict that states nothing does not count as an answer", () => {
    const first: RawExtraction = { changes: [], conflicts: [{ entity: "Brass Key", field: "location", stated: "none", evidence: "the key" }] };
    expect(look("She slid the key across the table.", first).keys).toEqual(["who holds Brass Key"]);
  });

  test("at most four questions go out", () => {
    const { world, entities } = sampleWorld();
    for (const name of ["Lantern", "Rope", "Chart", "Whistle", "Flask"]) {
      applyChange(entities, world.id, { op: "create", entityId: `x-${name}`, type: "item", name }, template);
    }
    const reply = "On the table lay a lantern, a rope, a chart, a whistle and a flask.";
    const built = buildSecondLook({ model: "m", world, template, entities, userText: "I look.", replyText: reply }, nothing)!;
    expect(built.questions).toHaveLength(4);
  });

  test("a template without places or belongings asks nothing", () => {
    const narrative = getTemplate("characters-narrative");
    const { world, entities } = sampleWorld();
    expect(buildSecondLook({ model: "m", world, template: narrative, entities, userText: "I wait.", replyText: "Ilse took the brass key." }, nothing)).toBeUndefined();
  });
});

describe("second look: what counts as an answer", () => {
  const reply = "Mara unhooked the brass key and dropped it into Tom's palm.";
  const questions = look(reply).built!.questions;
  const read = (answer: object, text = reply, qs = questions) => parseSecondLook(JSON.stringify(answer), qs, "I ask for the key.", text);

  test("a different value with a quote from the exchange is a change", () => {
    const r = read({ "who holds Brass Key": { value: "Tom Arden", shown: HAPPENS, quote: "dropped it into Tom's palm" } });
    expect(r.conflicts).toEqual([]);
    expect(r.changes).toEqual([{ entity: "Brass Key", field: "holder", key: "", evidence: "dropped it into Tom's palm", op: "set", entity_type: "item", value: "Tom Arden" }]);
  });

  test("the player's own words can be the quote", () => {
    expect(read({ "who holds Brass Key": { value: "Tom Arden", shown: HAPPENS, quote: "I ask for the key" } }).changes).toHaveLength(1);
  });

  test("\"does not say\", the record's own value, a missing quote and an invented quote all count for nothing", () => {
    for (const a of [
      { value: "Tom Arden", shown: UNSAID, quote: "dropped it into Tom's palm" },
      { value: "Mara Venn", shown: HAPPENS, quote: "dropped it into Tom's palm" },
      { value: "Tom Arden", shown: HAPPENS, quote: "" },
      { value: "Tom Arden", shown: HAPPENS, quote: "Tom pocketed the key at once" },
      { value: "Tom Arden", shown: HAPPENS, quote: "key" },
    ]) {
      expect(read({ "who holds Brass Key": a })).toEqual({ changes: [], conflicts: [] });
    }
  });

  test("the model's own \"was already so\" is not believed: with a real quote it is a change, never a contradiction", () => {
    const r = read({ "who holds Brass Key": { value: "Tom Arden", shown: ASSUMED, quote: "dropped it into Tom's palm" } });
    expect(r.conflicts).toEqual([]);
    expect(r.changes).toHaveLength(1);
  });

  test("the reply's own wording makes it a contradiction, quote or no quote", () => {
    const wrongRoom = 'At the range beside him, where she had stood all evening, Mara stirred the pot and did not turn round.';
    const qs = look(wrongRoom, nothing, [["Mara Venn", "location", "Lamp Room"]]).built!.questions;
    expect(qs.map((q) => q.key)).toEqual(["where is Mara Venn"]);
    const r = read({ "where is Mara Venn": { value: "Keeper's Kitchen", shown: ASSUMED, quote: "" } }, wrongRoom, qs);
    expect(r.changes).toEqual([]);
    expect(r.conflicts).toEqual([{ entity: "Mara Venn", field: "location", key: "", evidence: wrongRoom, stated: "Keeper's Kitchen" }]);
  });

  test("the player's own move is taken from the follow-up", () => {
    const text = "Ilse led the way up the steps and Mara opened the door before they could knock.";
    const qs = look(text, nothing, [["Tom Arden", "location", "Landing Stage"]], "We both climb back up to the kitchen.").built!.questions;
    const r = parseSecondLook(
      JSON.stringify({ "where is Tom Arden": { value: "Keeper's Kitchen", shown: HAPPENS, quote: "We both climb back up to the kitchen" } }),
      qs,
      "We both climb back up to the kitchen.",
      text,
    );
    expect(r.changes.map((c) => [c.entity, c.field, c.value])).toEqual([["Tom Arden", "location", "Keeper's Kitchen"]]);
  });

  test("an answer that is not JSON, or leaves a question out, adds nothing", () => {
    expect(parseSecondLook("I think Tom has it.", questions, "", reply)).toEqual({ changes: [], conflicts: [] });
    expect(read({})).toEqual({ changes: [], conflicts: [] });
  });
});

describe("second look: in a turn", () => {
  test("a handover the first reading missed is recorded from the follow-up", async () => {
    const t = await sampleApp();
    t.provider.narration.push("Mara unhooked the brass key and dropped it into Tom's palm.");
    t.provider.extraction.push({});
    t.provider.secondLooks.push(JSON.stringify({ "who holds Brass Key": { value: "Tom Arden", shown: HAPPENS, quote: "dropped it into Tom's palm" } }));
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask for the key." });
    const changes = events.find((e) => e.type === "changes") as any;
    expect(changes.events.map((e: any) => [e.change.field, e.change.value, e.status])).toEqual([["holder", t.id("Tom Arden"), "applied"]]);
    expect(t.provider.chatCalls).toHaveLength(2);
    expect(changes.debug.extraction.raw).toContain("who holds Brass Key");
  });

  test("a wrong room confirmed by the reply's wording becomes a reminder to the narrator on the next turn", async () => {
    const t = await sampleApp();
    await t.json("POST", `/api/worlds/${t.worldId}/changes`, { changes: [{ op: "set", entityId: t.id("Mara Venn"), field: "location", value: t.id("Lamp Room") }] });
    t.provider.narration.push("At the range beside him, where she had stood all evening, Mara stirred the pot.", "The kitchen was empty.");
    t.provider.secondLooks.push(JSON.stringify({ "where is Mara Venn": { value: "Keeper's Kitchen", shown: ASSUMED, quote: "" } }));
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I sit at the kitchen table." });
    const changes = events.find((e) => e.type === "changes") as any;
    expect(changes.events).toEqual([]);
    expect(changes.debug.extraction.clashes.map((c: any) => [c.entityName, c.field, c.known, c.stated, c.policy])).toEqual([
      ["Mara Venn", "location", "Lamp Room", "Keeper's Kitchen", "remind"],
    ]);

    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I look for her." });
    expect(t.provider.streamCalls.at(-1)!.messages[0]!.content).toMatch(/Mara Venn[^\n]*Lamp Room/);
    const world = await t.json("GET", `/api/worlds/${t.worldId}`);
    expect(world.entities.find((e: any) => e.name === "Mara Venn").data.location).toBe(t.id("Lamp Room"));
  });

  test("when the follow-up fails, the first reading still stands", async () => {
    const t = await sampleApp();
    t.provider.narration.push("Mara turned the brass key over. She was angry now.");
    t.provider.extraction.push({ changes: [change({ entity: "Mara Venn", field: "mood", value: "angry", evidence: "She was angry now" })] });
    t.provider.secondLooks.push("sorry, no");
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait." });
    const changes = events.find((e) => e.type === "changes") as any;
    expect(changes.events.map((e: any) => e.change.field)).toEqual(["mood"]);
    expect(changes.debug.extraction.error).toBeUndefined();
  });
});
