import { describe, expect, test } from "bun:test";
import { assembleContext } from "../src/server/context.ts";
import { wornPhrases } from "../src/server/worn.ts";
import { sampleApp } from "./helpers.ts";

const names = ["Mara Venn", "Tom Arden"];

describe("finding the phrases a narrator keeps reusing", () => {
  test("a phrase in two of the recent replies is found; one used once is not", () => {
    const replies = ['Mara Venn took a step towards him. "No," she said.', "She wiped her hands and looked at the door.", "Mara took a step towards him again, slower now."];
    expect(wornPhrases(replies, names)).toEqual(["took a step towards him"]);
  });

  test("a three-word phrase needs three replies", () => {
    const two = ['"No," she said flatly.', '"Go," she said flatly.', "The gulls cried outside."];
    expect(wornPhrases(two, names)).toEqual([]);
    expect(wornPhrases([...two, '"Stay," she said flatly.'], names)).toEqual(["she said flatly"]);
  });

  test("what a character says is not counted, only the narrator's wording", () => {
    const replies = ['"I put the lamp out myself," she said.', '"I put the lamp out myself, Arden."', "The tide was going out."];
    expect(wornPhrases(replies, names)).toEqual([]);
  });

  test("names are left out, and so are words either side of a comma or a full stop", () => {
    const replies = ["Mara Venn glanced up at the sound.", "Mara Venn glanced up. At the sound of it she rose.", "Mara Venn glanced up, at the sound."];
    const found = wornPhrases(replies, names);
    expect(found.some((p) => p.includes("mara") || p.includes("venn"))).toBe(false);
    expect(found).not.toContain("glanced up at the sound");
  });

  test("one of a family is enough, and no more than five come back", () => {
    const line = "She took a step towards him and the room grew quiet again while the steam rose around her and the gulls cried over the water and her hand went to the key at her belt and the tide pulled at the rock below.";
    const found = wornPhrases([line, line, line], names);
    expect(found.length).toBeLessThanOrEqual(5);
    expect(found.filter((p) => p.includes("step towards")).length).toBeLessThanOrEqual(1);
  });

  test("nothing is said before three replies exist", () => {
    expect(wornPhrases(["She took a step towards him.", "She took a step towards him."], names)).toEqual([]);
  });
});

describe("asking for other words", () => {
  test("the phrases ride with the newest message, and nothing is added when there are none", async () => {
    const t = await sampleApp();
    const view = await t.json("GET", `/api/worlds/${t.worldId}`);
    const { loadEntities } = await import("../src/server/events.ts");
    const { templateOf } = await import("../src/server/templates.ts");
    const base = { world: view.world, template: templateOf(view.world), entities: loadEntities(t.db, t.worldId), history: [{ role: "user" as const, content: "I wait." }], corrections: [] };
    const withWorn = assembleContext({ ...base, worn: ["she said flatly", "took a step towards him"] });
    expect(withWorn.messages.at(-1)!.content).toContain('find other words this time: "she said flatly", "took a step towards him".');
    expect(assembleContext(base).messages.at(-1)!.content).not.toContain("find other words");
  });

  test("a turn passes them on once the narrator has repeated itself, unless the setting is off", async () => {
    const t = await sampleApp();
    const reply = (n: number) => `Mara took a step towards him, the ${["first", "second", "third", "fourth"][n]} time. "No," she said.`;
    for (let i = 0; i < 3; i++) {
      t.provider.narration = [reply(i)];
      await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: `I ask again, ${i}.` });
    }
    t.provider.narration = [reply(3)];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask once more." });
    expect(t.provider.streamCalls.at(-1)!.messages.at(-1)!.content).toContain('"took a step towards him"');
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { freshWords: false } });
    t.provider.narration = ["She shook her head."];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "And again." });
    expect(t.provider.streamCalls.at(-1)!.messages.at(-1)!.content).not.toContain("find other words");
  });
});
