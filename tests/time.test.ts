import { describe, expect, test } from "bun:test";
import { buildClockLook, parseClockLook } from "../src/server/clock.ts";
import { buildChecklist, buildExtractionRequest } from "../src/server/extract.ts";
import { sampleWorld } from "../src/bench/run.ts";
import { getTemplate } from "../src/server/templates.ts";
import { sampleApp, testApp } from "./helpers.ts";

const play = async () => {
  const t = await sampleApp();
  const clock = async () => (await t.json("GET", `/api/worlds/${t.worldId}`)).entities.find((e: any) => e.type === "clock");
  const set = (field: string, value: string) => t.json("POST", `/api/worlds/${t.worldId}/changes`, { changes: [{ op: "set", entityId: t.id("Now"), field, value }] });
  /** One turn whose reply is `reply`, with the clock question answered by `answer`. */
  const turn = async (reply: string, answer?: { time_of_day?: string; day?: string; quote?: string }) => {
    t.provider.narration.push(reply);
    if (answer) t.provider.clock.push(answer);
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait." });
    return (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1).events as any[];
  };
  const asked = () => t.provider.chatCalls.filter((c) => c.messages[0]!.content.startsWith("You keep the clock"));
  return { t, clock, set, turn, asked };
};

describe("the story's clock", () => {
  test("a new world starts at Day 1, and the sample world in the afternoon", async () => {
    const t = await testApp();
    const made = await t.json("POST", "/api/worlds", { name: "Empty", templateId: "characters-narrative" });
    expect(made.entities).toEqual([expect.objectContaining({ type: "clock", name: "Now", data: { day: "Day 1" } })]);
    const { clock } = await play();
    expect((await clock()).data).toEqual({ day: "Day 1", time_of_day: "afternoon" });
  });

  test("the narrator is always told the time", async () => {
    const { t, turn } = await play();
    await turn("Mara Venn poured the tea.");
    expect(t.provider.streamCalls[0]!.messages[0]!.content).toContain("### Now (time)\nday: Day 1\ntime of day: afternoon");
  });

  test("the reader's checklist is the same with a clock as without one", () => {
    const template = getTemplate("full-rpg");
    const ask = (clock: boolean) => {
      const { world, entities } = sampleWorld(clock);
      return buildExtractionRequest({ model: "m", world, template, entities, userText: "I wait until night.", replyText: "Night fell on the rock, and now the lamp was dark." }).request;
    };
    expect(ask(true)).toEqual(ask(false));
    expect(JSON.stringify(buildChecklist(template, sampleWorld(true).entities))).not.toContain("Now");
  });

  test("the clock is asked about only when the exchange uses a word about time", async () => {
    const { turn, asked } = await play();
    await turn("Mara Venn poured the tea.");
    expect(asked()).toHaveLength(0);
    await turn("Mara Venn poured the tea as the evening came on.");
    expect(asked()).toHaveLength(1);
    const question = asked()[0]!.messages[1]!.content;
    expect(question).toContain("RECORD\nday: Day 1\ntime of day: afternoon");
    expect(question).toContain("as the evening came on");
  });

  test("time moving on within a day changes the time of day and nothing else", async () => {
    const { clock, turn } = await play();
    const events = await turn("Evening had come on by the time the tea was drunk.", { time_of_day: "evening", day: "Day 1", quote: "Evening had come on" });
    expect(events.map((e) => [e.summary, e.status])).toEqual([[expect.stringContaining("evening"), "applied"]]);
    expect((await clock()).data).toEqual({ day: "Day 1", time_of_day: "evening" });
  });

  test("a time of day that has gone back round the clock takes a counted day with it", async () => {
    const { clock, set, turn } = await play();
    await set("time_of_day", "night");
    const events = await turn("He woke to thin sunlight. It was morning.", { time_of_day: "morning", day: "Day 1", quote: "It was morning" });
    expect(events.map((e) => e.status)).toEqual(["applied", "applied"]);
    expect((await clock()).data).toEqual({ day: "Day 2", time_of_day: "morning" });
  });

  test("a day the answer moved itself is not counted twice, and keeps the record's way of writing it", async () => {
    const { clock, set, turn } = await play();
    await set("time_of_day", "evening");
    await turn("Three days passed. On the fourth morning the boat came back.", { time_of_day: "morning", day: "day 4", quote: "Three days passed" });
    expect((await clock()).data).toEqual({ day: "Day 4", time_of_day: "morning" });
  });

  test("a day that is not a count is left for the answer or the player to move", async () => {
    const { clock, set, turn } = await play();
    await set("day", "Tuesday");
    await set("time_of_day", "night");
    await turn("It was morning.", { time_of_day: "morning", day: "Tuesday", quote: "It was morning" });
    expect((await clock()).data).toEqual({ day: "Tuesday", time_of_day: "morning" });
    await turn("Night came, and another morning after it.", { time_of_day: "morning", day: "Wednesday", quote: "another morning after it" });
    expect((await clock()).data).toEqual({ day: "Wednesday", time_of_day: "morning" });
  });

  test("an undone change to the clock puts the hour back", async () => {
    const { t, clock, turn } = await play();
    const events = await turn("Evening had come on.", { time_of_day: "evening", day: "Day 1", quote: "Evening had come on" });
    await t.json("POST", `/api/events/${events[0].id}/undo`);
    expect((await clock()).data.time_of_day).toBe("afternoon");
  });
});

describe("reading the answer about the clock", () => {
  const template = getTemplate("full-rpg");
  const { world, entities } = sampleWorld(true);
  const clock = [...entities.values()].find((e) => e.type === "clock")!;
  const options = template.types.clock!.fields.time_of_day!.options!;
  const read = (answer: object | string, reply: string, user = "I wait.") => parseClockLook(typeof answer === "string" ? answer : JSON.stringify(answer), clock, options, user, reply).map((e) => [e.change.field, e.change.value]);

  test("an answer that repeats the record changes nothing", () => {
    expect(read({ time_of_day: "afternoon", day: "Day 1", quote: "" }, "The afternoon light lay on the table.")).toEqual([]);
    expect(read({ time_of_day: "afternoon", day: "Day 1", quote: "The afternoon light" }, "The afternoon light lay on the table.")).toEqual([]);
  });

  test("a change needs words from the exchange to stand on", () => {
    const reply = "Mara Venn poured the tea and said nothing about the evening.";
    expect(read({ time_of_day: "night", day: "Day 1", quote: "" }, reply)).toEqual([]);
    expect(read({ time_of_day: "night", day: "Day 1", quote: "darkness had fallen" }, reply)).toEqual([]);
  });

  test("a time that is only spoken of does not move the clock", () => {
    const reply = '"Come back at dawn," Mara Venn said, "and I will take you up myself."';
    expect(read({ time_of_day: "dawn", day: "Day 2", quote: "Come back at dawn" }, reply)).toEqual([]);
    expect(read({ time_of_day: "dawn", day: "Day 2", quote: '"Come back at dawn," Mara Venn said' }, reply)).toEqual([]);
    // The player's own narration counts, their speech does not.
    expect(read({ time_of_day: "evening", day: "Day 1", quote: "until evening" }, "Mara Venn let him.", "I sit by the range until evening.")).toEqual([["time_of_day", "evening"]]);
    expect(read({ time_of_day: "evening", day: "Day 1", quote: "Good evening" }, "Mara Venn nodded.", '"Good evening," I say.')).toEqual([]);
  });

  test("a counted day never goes backwards, and loose wording is not a day", () => {
    const reply = "He slept, and when he woke the tide was out again.";
    const quote = "when he woke the tide was out again";
    expect(read({ time_of_day: "afternoon", day: "Day 0", quote }, reply)).toEqual([]);
    expect(read({ time_of_day: "afternoon", day: "the next day", quote }, reply)).toEqual([]);
    expect(read({ time_of_day: "morning", day: "the next day", quote }, reply)).toEqual([["time_of_day", "morning"], ["day", "Day 2"]]);
    expect(read({ time_of_day: "afternoon", day: "Day 3", quote }, reply)).toEqual([["day", "Day 3"]]);
  });

  test("a part of the day named in the quoted words is the answer", () => {
    expect(read({ time_of_day: "morning", day: "Day 1", quote: "Dawn." }, "The dark thinned. Dawn. Mara Venn had not come down.")).toEqual([["time_of_day", "dawn"], ["day", "Day 2"]]);
    expect(read({ time_of_day: "afternoon", day: "Day 1", quote: "at dusk" }, "They finished at dusk.")).toEqual([["time_of_day", "evening"]]);
    // Two parts of the day in the quote settle nothing, so the model's answer stands.
    expect(read({ time_of_day: "night", day: "Day 1", quote: "The evening went and night came" }, "The evening went and night came.")).toEqual([["time_of_day", "night"]]);
  });

  test("a length of time, or another day's morning, is not the hour", () => {
    expect(read({ time_of_day: "morning", day: "Day 1", quote: "where it had been all morning" }, "Ilse fished the key out of her pocket, where it had been all morning.")).toEqual([]);
    expect(read({ time_of_day: "night", day: "Day 1", quote: "since last night" }, "Nobody had touched the lamp since last night.")).toEqual([]);
    // "The next morning" is the story moving on.
    expect(read({ time_of_day: "morning", day: "Day 1", quote: "The next morning" }, "The next morning the boat was gone.")).toEqual([["time_of_day", "morning"], ["day", "Day 2"]]);
  });

  test("a time the list does not hold, or an answer that is not JSON, changes nothing", () => {
    expect(read({ time_of_day: "teatime", day: "Day 1", quote: "teatime" }, "It was teatime.")).toEqual([]);
    expect(read("I think it is evening.", "It was evening.")).toEqual([]);
    expect(read('<think>dusk means evening</think>{"time_of_day":"evening","day":"Day 1","quote":"It was evening"}', "It was evening.")).toEqual([["time_of_day", "evening"]]);
  });

  test("a world with no clock, or an exchange with no word about time, is asked nothing", () => {
    const base = { model: "m", world, template, userText: "I wait.", replyText: "Night fell." };
    expect(buildClockLook({ ...base, entities })).toBeDefined();
    expect(buildClockLook({ ...base, entities: sampleWorld().entities })).toBeUndefined();
    expect(buildClockLook({ ...base, entities, replyText: "Mara Venn poured the tea." })).toBeUndefined();
  });
});
