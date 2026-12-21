import { describe, expect, test } from "bun:test";
import { openingFaults, restyleOpening } from "../src/server/opening.ts";
import { setOpenings } from "../src/server/store.ts";
import { sampleApp } from "./helpers.ts";

const style = "Narrate in third person, past tense. Keep each reply to two or three short paragraphs.";
const written = 'You step off the supply boat with your bag over your shoulder. Mara Venn looks you over, then turns and takes the kettle off the range. "You\'ll be the board\'s man," she says.';
const voiced = 'Tom Arden stepped off the supply boat with his bag over his shoulder. Mara Venn looked him over, then turned and took the kettle off the range. "You\'ll be the board\'s man," she said.';

describe("telling an opening in the wrong voice", () => {
  test("second person and present tense in a third-person, past-tense world", () => {
    expect(openingFaults(style, written, "Tom Arden")).toEqual({ you: true, tense: "present" });
  });
  test("an opening already in the world's voice has no faults", () => {
    expect(openingFaults(style, voiced, "Tom Arden")).toBeUndefined();
  });
  test("a second-person world wants its openings as they are", () => {
    expect(openingFaults("Narrate in second person, present tense.", written, "Tom Arden")).toBeUndefined();
  });
  test("with no player character there is nobody for you to be", () => {
    expect(openingFaults("Narrate in third person.", written, undefined)).toBeUndefined();
  });
});

describe("rewording an opening", () => {
  const ask = async (answer: string) => {
    const t = await sampleApp();
    t.provider.voiced = [answer];
    return { t, out: await restyleOpening({ provider: t.provider, model: "m", style, player: "Tom Arden", text: written }) };
  };
  test("a faithful rewording is taken", async () => {
    const { t, out } = await ask(voiced);
    expect(out).toBe(voiced);
    expect(t.provider.chatCalls.at(-1)!.messages[1]!.content).toContain('Put this passage in the third person: the "you" of the passage is Tom Arden');
    expect(t.provider.chatCalls.at(-1)!.messages[1]!.content).toContain("in the past tense");
  });
  test("one still in the wrong voice is refused", async () => expect((await ask(written.replace("step off", "climb off"))).out).toBeUndefined());
  test("one that changed what was said aloud is refused", async () => expect((await ask(voiced.replace("You'll be the board's man", "So you are the inspector"))).out).toBeUndefined());
  test("one that grew or shrank is refused", async () => {
    expect((await ask('Tom Arden arrived. "You\'ll be the board\'s man," she said.')).out).toBeUndefined();
    expect((await ask(`${voiced} The gulls wheeled over the rock and the tide pulled at the weed, and far out a bell buoy rang and rang.`)).out).toBeUndefined();
  });
  test("a comma that became a full stop inside a quotation is no change", async () => expect((await ask(voiced.replace('man," she said.', 'man." She said it flatly.'))).out).toBeDefined());
});

describe("on the first turn", () => {
  const start = async (answer: string) => {
    const t = await sampleApp();
    setOpenings(t.db, t.worldId, [{ from: "card", text: written }]);
    const fresh = (await t.json("POST", `/api/worlds/${t.worldId}/sessions`, { title: "Second" })).id;
    await t.json("POST", `/api/sessions/${fresh}/opening`, { index: 0 });
    t.provider.voiced = [answer];
    t.provider.narration = ['Mara Venn shut the door behind him. "Tea?" she said.'];
    t.provider.extraction = [{ changes: [], conflicts: [] }];
    return { t, sid: fresh as string };
  };

  test("the opening is reworded before the reply is written, and the narrator is shown the new wording", async () => {
    const { t, sid } = await start(voiced);
    const events = await t.turn(`/api/sessions/${sid}/turn`, { text: "I set my bag down." });
    expect(events.some((e: any) => e.type === "opening" && e.message.content === voiced)).toBe(true);
    const messages = (await t.json("GET", `/api/sessions/${sid}`)).messages;
    expect(messages[0].content).toBe(voiced);
    expect(messages[0].versions.map((v: any) => v.content)).toEqual([written, voiced]);
    const shown = t.provider.streamCalls[0]!.messages.map((m) => m.content).join("\n");
    expect(shown).toContain("Tom Arden stepped off the supply boat");
    expect(shown).not.toContain("You step off");
  });

  test("the player can have it back as written, and reworded again", async () => {
    const { t, sid } = await start(voiced);
    await t.turn(`/api/sessions/${sid}/turn`, { text: "I set my bag down." });
    expect((await t.json("POST", `/api/sessions/${sid}/opening/version`, { index: 0 })).messages[0].content).toBe(written);
    expect((await t.json("POST", `/api/sessions/${sid}/opening/version`, { index: 1 })).messages[0].content).toBe(voiced);
  });

  test("it is done once: a second turn, or a regenerate, does not ask again", async () => {
    const { t, sid } = await start(voiced);
    await t.turn(`/api/sessions/${sid}/turn`, { text: "I set my bag down." });
    const asked = t.provider.chatCalls.filter((c) => c.messages[0]!.content.includes("different grammatical voice")).length;
    t.provider.narration = ["She poured the tea."];
    await t.turn(`/api/sessions/${sid}/regenerate`, {});
    expect(t.provider.chatCalls.filter((c) => c.messages[0]!.content.includes("different grammatical voice")).length).toBe(asked);
    expect(asked).toBe(1);
  });

  test("a rewording that cannot be trusted leaves the opening as written, and the turn goes on", async () => {
    const { t, sid } = await start("Tom arrived.");
    await t.turn(`/api/sessions/${sid}/turn`, { text: "I set my bag down." });
    const messages = (await t.json("GET", `/api/sessions/${sid}`)).messages;
    expect(messages[0].content).toBe(written);
    expect(messages[0].versions).toBeUndefined();
    expect(messages.at(-1).role).toBe("assistant");
  });

  test("an opening already in the world's voice costs no model call", async () => {
    const t = await sampleApp();
    setOpenings(t.db, t.worldId, [{ from: "card", text: voiced }]);
    const sid = (await t.json("POST", `/api/worlds/${t.worldId}/sessions`, { title: "Second" })).id;
    await t.json("POST", `/api/sessions/${sid}/opening`, { index: 0 });
    t.provider.narration = ["She poured the tea."];
    await t.turn(`/api/sessions/${sid}/turn`, { text: "I set my bag down." });
    expect(t.provider.chatCalls.some((c) => c.messages[0]!.content.includes("different grammatical voice"))).toBe(false);
  });
});
