import { describe, expect, test } from "bun:test";
import { LOOP_WORDS, loopAt, pickOther, runsOf } from "../src/server/loops.ts";
import { sampleApp } from "./helpers.ts";

const before = runsOf(["Mara answered, her voice steady but with an undercurrent of fear. The key hung at her belt."]);

describe("finding a repeat as it is written", () => {
  test("six words already written are a repeat; the sixth is the one to swap", () => {
    const text = "She looked away, her voice steady but with an ";
    const found = loopAt(text, before)!;
    expect(found.run).toBe("her voice steady but with an");
    expect(found.word).toBe("an");
    expect(text.slice(0, found.cut)).toBe("She looked away, her voice steady but with");
  });

  test("five words in a row are let through", () => {
    expect(LOOP_WORDS).toBe(6);
    expect(loopAt("He saw the key hung at her ", before)).toBeUndefined();
  });

  test("a word still being written is not counted", () => {
    expect(loopAt("She looked away, her voice steady but with an", before)).toBeUndefined();
  });

  test("a run does not reach across a line break or into speech", () => {
    expect(loopAt("Her voice steady but\n\nwith an ", before)).toBeUndefined();
    expect(loopAt('"Her voice steady but" with an ', before)).toBeUndefined();
  });

  test("what a character says is left alone, however often it is said", () => {
    const said = runsOf(['"I have kept this light for nineteen years," she said.']);
    expect(loopAt('He asked again. "I have kept this light for nineteen ', said)).toBeUndefined();
    expect(loopAt("He asked again. \u201cI have kept this light for nineteen ", said)).toBeUndefined();
    // Once the line is closed, narration is checked again.
    expect(loopAt('"No," she said, her voice steady but with an ', before)?.word).toBe("an");
  });

  test("a word found as the next token arrives, not only at a full stop", () => {
    // Tokens mostly carry their space in front: "an" is finished once " under" has begun.
    expect(loopAt("She looked away, her voice steady but with an under", before)?.word).toBe("an");
  });

  test("a loop inside the reply itself is found", () => {
    const text = "The sea rolled grey against the rocks below. Then the sea rolled grey against the ";
    expect(loopAt(text, new Set())?.run).toBe("the sea rolled grey against the");
  });

  test("the model's next choice is taken unless it carries the repeat on", () => {
    const choices = [{ text: " an" }, { text: " a" }, { text: "\n\n" }, { text: ' "' }, { text: " quiet" }];
    expect(pickOther(choices, "an")).toBe(" quiet");
    expect(pickOther([{ text: " under" }, { text: " beneath" }], "undercurrent")).toBe(" beneath");
    expect(pickOther([{ text: " an" }], "an")).toBeUndefined();
    expect(pickOther([], "an")).toBeUndefined();
    // Nothing the model gives less than a 1% chance.
    expect(pickOther([{ text: " years", logprob: -0.01 }, { text: " yours", logprob: -6 }], "years")).toBeUndefined();
    expect(pickOther([{ text: " years", logprob: -0.01 }, { text: " winters", logprob: -3 }], "years")).toBe(" winters");
    // Nor one that makes another repeat.
    const seen = runsOf(["Mara Venn did not look up.", "Mara Venn did not look away."]);
    expect(pickOther([{ text: " away" }, { text: " round" }], "up", "mara venn did not look up", seen)).toBe(" round");
  });
});

describe("breaking a repeat in a turn", () => {
  const first = "Mara Venn set down the cup, her voice steady but with an undercurrent of fear.";

  async function twoTurns(second: string[], choices: { text: string; logprob: number }[][], settings?: Record<string, unknown>) {
    const t = await sampleApp();
    if (settings) await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings });
    t.provider.narration.push(first);
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I sit down." });
    t.provider.narration.push(...second);
    t.provider.nextChoices.push(...choices);
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about the lamp." });
    const reply = events.findLast((e) => e.type === "assistant") as any;
    return { t, events, reply: reply.message.content as string };
  }

  test("the word that would finish the repeat is swapped, and the reply goes on from the new one", async () => {
    const { t, events, reply } = await twoTurns(
      ["She turned to the window, her voice steady but with an undercurrent of fear.", " edge he had not heard before."],
      [[{ text: " an", logprob: -0.1 }, { text: " a", logprob: -2 }, { text: " a sharp", logprob: -2.5 }, { text: " something", logprob: -3 }]],
    );
    expect(reply).toBe("She turned to the window, her voice steady but with something edge he had not heard before.");
    // The model was asked to carry on from the reply so far, ending on the word taken.
    const asked = t.provider.streamCalls.at(-1)!.messages.at(-1)!;
    expect(asked).toEqual({ role: "assistant", content: "She turned to the window, her voice steady but with something" });
    expect(t.provider.nextCalls[0]!.messages.at(-1)!.content).toBe("She turned to the window, her voice steady but with");
    expect(events.some((e) => e.type === "restart")).toBe(true);
    const changes = events.findLast((e) => e.type === "changes") as any;
    expect(changes.debug.loops).toEqual([{ run: "her voice steady but with an", took: "something" }]);
  });

  test("with no other word on offer the reply goes on as written", async () => {
    const { t, reply, events } = await twoTurns(["She turned to the window, her voice steady but with an undercurrent of fear, and again her voice steady but with an edge."], [[]]);
    expect(reply).toBe("She turned to the window, her voice steady but with an undercurrent of fear, and again her voice steady but with an edge.");
    // Asked once, then no more in that reply, and nothing written twice.
    expect(t.provider.nextCalls).toHaveLength(1);
    expect(t.provider.streamCalls).toHaveLength(2);
    expect(events.some((e) => e.type === "restart")).toBe(false);
  });

  test("turned off, nothing is looked for", async () => {
    const { t, reply } = await twoTurns(["She turned to the window, her voice steady but with an undercurrent of fear."], [], { breakLoops: false });
    expect(reply).toContain("with an undercurrent of fear");
    expect(t.provider.nextCalls).toHaveLength(0);
  });

  test("a reply that copies nothing asks for nothing extra", async () => {
    const { t } = await twoTurns(["The lamp room door was locked, and the brass handle cold."], []);
    expect(t.provider.nextCalls).toHaveLength(0);
    expect(t.provider.streamCalls).toHaveLength(2);
  });
});
