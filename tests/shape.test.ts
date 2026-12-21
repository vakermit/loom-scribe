import { describe, expect, test } from "bun:test";
import { opensOnPlayer, shapeReply, styleParagraphs, tailBegun, tellsPlayersMind } from "../src/server/shape.ts";
import { change, sampleApp } from "./helpers.ts";

const tom = { limit: 3, player: "Tom Arden", pronoun: "he" };
const P = (...parts: string[]) => parts.join("\n\n");

describe("the paragraph count a style line names", () => {
  test.each([
    ["Narrate in third person, past tense. Keep each reply to two or three short paragraphs.", 3],
    ["One paragraph at a time.", 1],
    ["Write 4 to 6 long paragraphs.", 6],
    ["A single paragraph, present tense.", 1],
    ["Replies of five paragraphs or so.", 5],
    ["Third person, past tense.", undefined],
    ["Use short paragraphs.", undefined],
  ])("%s", (style, n) => expect(styleParagraphs(style as string)).toBe(n as number | undefined));
});

describe("shaping a reply", () => {
  const a = 'Mara looked up. "Never gave trouble," she said.';
  const b = "She wiped her hands on her jersey.";
  const c = '"Lamp was lit," Mara said. "That was my end of it."';
  const filler = "She went back to stirring the pot, the steam rising around her.";
  const musing = "It was clear that he would get no further with her tonight.";
  const speech = 'She set the spoon down. "Ask the sea," she said.';

  test("a reply within the count is left alone", () => {
    expect(shapeReply(P(a, b, c), tom)).toBe(P(a, b, c));
    expect(shapeReply(a, tom)).toBe(a);
  });

  test("past the count, narration goes and speech stays", () => {
    expect(shapeReply(P(a, b, c, filler), tom)).toBe(P(a, b, c));
    expect(shapeReply(P(a, b, c, filler, speech, filler), tom)).toBe(P(a, b, c, speech));
  });

  test("at twice the count the reply ends whatever is said", () => {
    const long = P(a, b, c, speech, speech, speech, speech, speech);
    expect(shapeReply(long, tom).split("\n\n").length).toBe(6);
  });

  test("closing paragraphs that sum up the mood or tell the player's mind are cut, even within the count", () => {
    expect(shapeReply(P(a, musing), tom)).toBe(a);
    expect(shapeReply(P(a, c, "Tom could sense she was hiding something."), { ...tom, limit: 5 })).toBe(P(a, c));
    expect(shapeReply(P(a, "The air hung heavy in the air between them.", "And in that moment, Mara knew the game was far from over."), tom)).toBe(a);
  });

  test("the same words in the middle of a reply, with speech after them, stay", () => {
    expect(shapeReply(P(a, musing, c), tom)).toBe(P(a, musing, c));
  });

  test("a paragraph that opens on the player ends the reply there", () => {
    expect(shapeReply(P(a, "Tom Arden walked to the window and looked out.", c), tom)).toBe(a);
    expect(shapeReply(P(a, 'He picked up the kettle. "Tea?" Mara asked.'), tom)).toBe(a);
    expect(shapeReply(P(a, "His mind raced."), tom)).toBe(a);
  });

  test("but not one that only mentions the player, or picks up what the player did, or when he could be someone else", () => {
    const picksUp = 'As he set the kettle down, Mara stepped closer. "No need for that," she said.';
    expect(shapeReply(P(a, picksUp), tom)).toBe(P(a, picksUp));
    expect(shapeReply(P(a, "He picked up the kettle."), { ...tom, pronoun: undefined })).toBe(P(a, "He picked up the kettle."));
    expect(opensOnPlayer("Tomas the pilot came in.", tom)).toBe(false);
  });

  test("the first paragraph always stays, whatever it is", () => {
    expect(shapeReply(P("Tom Arden walked over to the window.", c), tom)).toBe(P("Tom Arden walked over to the window.", c));
    expect(shapeReply(musing, tom)).toBe(musing);
  });

  test("with no count named, only the player's part and the closing musing are touched", () => {
    const free = { player: "Tom Arden", pronoun: "he" };
    expect(shapeReply(P(a, b, c, filler, filler, filler, speech), free)).toBe(P(a, b, c, filler, filler, filler, speech));
    expect(shapeReply(P(a, b, c, filler, musing), free)).toBe(P(a, b, c, filler));
  });

  test("replies set with single line breaks are shaped the same way", () => {
    expect(shapeReply([a, b, c, filler].join("\n"), tom)).toBe([a, b, c].join("\n"));
  });

  test("what a character thinks aloud is not the player's mind", () => {
    expect(tellsPlayersMind('"Tom knew all along," she said.', tom)).toBe(false);
    expect(tellsPlayersMind("Tom knew then that she was lying.", tom)).toBe(true);
    expect(tellsPlayersMind("Mara knew then that she was caught.", tom)).toBe(false);
  });
});

describe("stopping the model early", () => {
  const a = 'Mara looked up. "Never gave trouble," she said.';
  test("not while the reply is within its count", () => {
    expect(tailBegun(a, tom)).toBe(false);
    expect(tailBegun(`${a}\n\nShe wiped her hands.\n\nShe`, tom)).toBe(false);
  });
  test("once a paragraph has opened on the player", () => {
    expect(tailBegun(`${a}\n\nTom`, tom)).toBe(false);
    expect(tailBegun(`${a}\n\nTom Arden walked `, tom)).toBe(true);
    expect(tailBegun(`${a}\n\nTomas walked `, tom)).toBe(false);
  });
  test("once it has written twice the count", () => {
    const six = Array(6).fill('"Go on," she said.').join("\n\n");
    expect(tailBegun(`${six}\n\n"And`, tom)).toBe(true);
    expect(tailBegun(Array(5).fill('"Go on," she said.').join("\n\n") + '\n\n"And', tom)).toBe(false);
  });
});

describe("in a turn", () => {
  const reply = ['Mara looked up. "Never gave trouble," she said.', "She wiped her hands.", '"Lamp was lit," she said.', "It was clear that he would get no further with her tonight.", "Tom could feel the tension in the room."].join("\n\n");

  test("the reply is saved shaped, the reader sees the shaped reply, and what was cut is on record", async () => {
    const t = await sampleApp();
    t.provider.narration = [reply];
    t.provider.extraction = [{ changes: [change({ entity: "Mara Venn", field: "mood", value: "guarded", evidence: "Never gave trouble" })], conflicts: [] }];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about the lamp." });
    const last = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1);
    expect(last.content.split("\n\n").length).toBe(3);
    expect(last.content).not.toContain("It was clear");
    expect(last.debug.cut).toContain("It was clear that he would get no further");
    expect(t.provider.chatCalls[0]!.messages.at(-1)!.content).not.toContain("It was clear");
  });

  test("with the setting off the reply is kept whole", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { toThePoint: false, stopAtPlayer: false } });
    t.provider.narration = [reply];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about the lamp." });
    const last = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1);
    expect(last.content.split("\n\n").length).toBe(5);
    expect(last.debug.cut).toBeUndefined();
  });
});
