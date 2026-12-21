import { describe, expect, test } from "bun:test";
import { narratesAsYou } from "../src/server/chat.ts";
import { sampleApp } from "./helpers.ts";

describe("telling when the narrator addresses the player as you", () => {
  test.each([
    ['Mara turned from the window to face you. "Lamp\'s fine," she said. Her gaze flicked to you and away.', true],
    ["You could see the torn page on the table.", true],
    ['"You threaten me here?" she hissed. "In my own kitchen? You and your board."', false],
    ["Mara looked at Tom. \u201cYou\u2019ll be wanting tea,\u201d she said.", false],
    ["She said it the way you say a thing you have said before.", true],
    ["It was the kind of cold that got into you.", false],
    ["Mara Venn glanced up as Tom Arden set his bag down.", false],
  ])("%s", (text, want) => expect(narratesAsYou(text as string)).toBe(want as boolean));
});

describe("a reply that speaks of the player as you", () => {
  const slip = 'Mara turned to face you. "Lamp\'s not given trouble," she said, and her gaze flicked to you and away.';
  const right = 'Mara turned to face Tom Arden. "Lamp\'s not given trouble," she said.';

  test("is written once more, in the third person, and the first try is kept on record", async () => {
    const t = await sampleApp();
    t.provider.narration = [slip, right];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about the lamp." });
    const last = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1);
    expect(last.content).toBe(right);
    expect(last.debug.regenerated.reason).toContain('as "you"');
    expect(last.debug.regenerated.previous).toBe(slip);
    expect(t.provider.streamCalls[1]!.messages.at(-1)!.content).toContain(`[That reply spoke of Tom Arden as "you". The same moment again, in the third person, with Tom Arden by name and never "you".]`);
  });

  test("is kept as it came if the second try slips as well", async () => {
    const t = await sampleApp();
    t.provider.narration = [slip, slip.replace("Mara", "She")];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about the lamp." });
    const last = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1);
    expect(last.content).toBe(slip);
    expect(last.debug.regenerated).toBeUndefined();
  });

  test("is left alone in a world whose style asks for the second person", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { style: "Narrate in second person, past tense." });
    t.provider.narration = [slip];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about the lamp." });
    expect(t.provider.streamCalls.length).toBe(1);
  });
});

describe("a reply in the wrong tense and the wrong person", () => {
  test("is written once more for both, not twice", async () => {
    const t = await sampleApp();
    const both = 'Mara turns to face you. "Lamp\'s fine," she says, and looks at you. She shakes her head and takes the spoon.';
    const right = 'Mara turned to face Tom Arden. "Lamp\'s fine," she said. She shook her head and took the spoon.';
    t.provider.narration = [both, right];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about the lamp." });
    const last = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1);
    expect(last.content).toBe(right);
    expect(t.provider.streamCalls.length).toBe(2);
    expect(t.provider.streamCalls[1]!.messages.at(-1)!.content).toContain('[That reply was in the present tense and spoke of Tom Arden as "you". The same moment again, in the past tense throughout, in the third person, with Tom Arden by name and never "you".]');
    expect(last.debug.regenerated.reason).toBe('The reply was written in the present tense and the style asks for the past tense, and spoke of Tom Arden as "you" and the style asks for the third person.');
  });
});
