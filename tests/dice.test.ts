import { describe, expect, test } from "bun:test";
import { cleanRoll, outcomeOf, rollDie, ruling } from "../src/server/dice.ts";
import { shapeReply } from "../src/server/shape.ts";
import { sampleApp } from "./helpers.ts";

describe("the die", () => {
  test("every roll is a whole number from 1 to 20, and all twenty turn up", () => {
    const seen = new Set<number>();
    for (let i = 0; i < 4000; i++) {
      const v = rollDie();
      expect(Number.isInteger(v) && v >= 1 && v <= 20).toBe(true);
      seen.add(v);
    }
    expect(seen.size).toBe(20);
  });

  test("the bands", () => {
    expect([1, 2, 7, 8, 13, 14, 19, 20].map(outcomeOf)).toEqual(["disaster", "failure", "failure", "partial", "partial", "success", "success", "triumph"]);
  });

  test("true rolls here, a number from 1 to 20 is taken as rolled, anything else is no roll", () => {
    expect(cleanRoll(17)).toEqual({ value: 17, of: 20, outcome: "success" });
    expect(cleanRoll(true)!.of).toBe(20);
    for (const bad of [0, 21, 3.5, "17", false, null, undefined, {}]) expect(cleanRoll(bad)).toBeUndefined();
  });

  test("the ruling names the number, the outcome and the player, with no verb in the present tense", () => {
    const text = ruling({ value: 3, of: 20, outcome: "failure" }, "Tom Arden");
    expect(text).toStartWith("[Dice, for what Tom Arden attempted: 3 of 20, a failure.");
    expect(text).toContain("not even in part");
    expect(text).not.toMatch(/\b(is|are|fails|succeeds|writes?|shows|must)\b/);
    expect(ruling({ value: 20, of: 20, outcome: "triumph" })).toContain("the player's character");
  });
});

describe("a rolled move", () => {
  const reply = ['Mara Venn caught his wrist before his hand closed on the log. "No," she said.', "Tom Arden's fingers stopped an inch short of the cover."].join("\n\n");

  test("the narrator is told the outcome last of all, and the reply carries the roll", async () => {
    const t = await sampleApp();
    t.provider.narration = [reply];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I snatch the log from the table.", roll: 3, direction: "Keep it short." });
    const sent = t.provider.streamCalls[0]!.messages.at(-1)!.content;
    expect(sent.trimEnd()).toEndWith("This outcome stood whatever the others wanted.]");
    expect(sent.indexOf("Dice, for what Tom Arden attempted: 3 of 20, a failure")).toBeGreaterThan(sent.indexOf("Keep it short."));
    const last = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1);
    expect(last.debug.roll).toEqual({ value: 3, of: 20, outcome: "failure" });
  });

  test("a paragraph telling how the player's move went is kept, where otherwise it would end the reply", async () => {
    const shape = { limit: 3, player: "Tom Arden", pronoun: "he" };
    expect(shapeReply(reply, shape).split("\n\n").length).toBe(1);
    expect(shapeReply(reply, { ...shape, playerActs: true }).split("\n\n").length).toBe(2);
    const t = await sampleApp();
    t.provider.narration = [reply];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I snatch the log from the table.", roll: 3 });
    expect((await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1).content).toBe(reply);
  });

  test("Regenerate tells the same outcome again and does not roll afresh", async () => {
    const t = await sampleApp();
    t.provider.narration = [reply];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I snatch the log from the table.", roll: 3 });
    t.provider.narration = ['"Hands off," Mara said, and moved the log out of reach.'];
    await t.turn(`/api/sessions/${t.sessionId}/regenerate`, {});
    expect(t.provider.streamCalls.at(-1)!.messages.at(-1)!.content).toContain("3 of 20, a failure");
    expect((await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1).debug.roll.value).toBe(3);
  });

  test("with roll: true the server rolls, and a turn without a roll says nothing of dice", async () => {
    const t = await sampleApp();
    t.provider.narration = [reply, "She shrugged."];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I snatch the log from the table.", roll: true });
    const rolled = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1).debug.roll;
    expect(rolled.value >= 1 && rolled.value <= 20).toBe(true);
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait." });
    expect(t.provider.streamCalls.at(-1)!.messages.at(-1)!.content).not.toContain("Dice");
    expect((await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1).debug.roll).toBeUndefined();
  });

  test("Continue has no move to roll for", async () => {
    const t = await sampleApp();
    t.provider.narration = [reply, "The kettle began to sing."];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait." });
    await t.turn(`/api/sessions/${t.sessionId}/continue`, { roll: 20 });
    expect(t.provider.streamCalls.at(-1)!.messages.at(-1)!.content).not.toContain("Dice");
  });
});
