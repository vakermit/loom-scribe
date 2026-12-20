import { describe, expect, test } from "bun:test";
import { pieces, recall, recallBudget, terms } from "../src/server/recall.ts";
import { sampleApp } from "./helpers.ts";

const hive = "Mara spoke of her father, who kept bees in a hive painted blue behind the oil store. He lost the bees the winter the sea froze.";
const filler = (n: number) => `Mara filled the lamp and trimmed the wick for evening number ${n}. The tide came in and nothing else happened on the rock.`;

describe("recall of earlier passages", () => {
  test("content words are kept, common words dropped, and endings trimmed", () => {
    expect(terms("What colour was the hive? The keys were burned.")).toEqual(["colour", "hive", "key", "burn"]);
    expect(terms("Она сказала: ключ у смотрителя")).toContain("ключ");
  });

  test("a long reply is cut into pieces of a paragraph or two", () => {
    const para = "word ".repeat(60).trim();
    expect(pieces(`${para}\n\n${para}\n\n${para}`)).toHaveLength(3);
    expect(pieces("Short one.\n\nShort two.")).toEqual(["Short one.\n\nShort two."]);
  });

  test("a passage that shares an uncommon word with the question comes back, and filler does not", () => {
    const older = [filler(1), hive, filler(2), filler(3), filler(4), filler(5)];
    const found = recall(older, "What colour was the hive your father kept?", { maxTokens: 300 });
    expect(found.map((p) => p.text)).toEqual([hive]);
    // A word every passage has proves nothing on its own.
    expect(recall(older, "I look at the lamp.", { maxTokens: 300 })).toEqual([]);
    expect(recall(older, "Hm.", { maxTokens: 300 })).toEqual([]);
    expect(recall([], "the hive", { maxTokens: 300 })).toEqual([]);
  });

  test("passages come back in story order and within the budget", () => {
    const first = "Ilse left a green bottle under the stair for Jory.";
    const second = "The green bottle was gone from under the stair by morning, and Jory with it.";
    const older = [filler(1), first, filler(2), second, filler(3), filler(4), filler(5), filler(6), filler(7), filler(8)];
    expect(recall(older, "Who took the green bottle from the stair?", { maxTokens: 300 }).map((p) => p.text)).toEqual([first, second]);
    expect(recall(older, "Who took the green bottle from the stair?", { maxTokens: 300, max: 1 })).toHaveLength(1);
    expect(recall(older, "Who took the green bottle from the stair?", { maxTokens: 10 })).toEqual([]);
    expect(recallBudget(8192)).toBe(350);
    expect(recallBudget(2048)).toBe(123);
  });

  test("in a turn, a passage the narrator can no longer see is put back in front of it", async () => {
    const t = await sampleApp();
    // A small context, so early replies are left out; no summary and no reading, to keep the scripted model simple.
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { contextLength: 2200, summarize: "off", extraction: "off" } });
    const say = async (reply: string, text = "I wait and say nothing.") => {
      t.provider.narration.push(reply);
      await t.turn(`/api/sessions/${t.sessionId}/turn`, { text });
    };
    await say(hive, "I ask Mara about her family.");
    for (let i = 1; i <= 14; i++) await say(`${filler(i)} ${"The wind kept up and the sea was grey and loud all night long. ".repeat(4)}`);
    const before = t.provider.streamCalls.length;
    await say("Mara smiled a little.", "What colour was the hive your father kept?");
    const sent = t.provider.streamCalls[before]!.messages;
    // The reply itself is long gone from the chat that is sent…
    expect(sent.slice(1).some((m) => m.content.includes("painted blue"))).toBe(false);
    // …and is back in the system prompt, word for word.
    // …under a heading that calls it settled, after the record and before the rules.
    const system = sent[0]!.content;
    expect(system).toContain("# Already told\nThe narrator wrote the following earlier in this story. It is settled:");
    expect(system.indexOf("# Already told")).toBeGreaterThan(system.indexOf("Mara Venn"));
    expect(system.indexOf("# Already told")).toBeLessThan(system.indexOf("# How to write"));
    expect(sent[0]!.content).toContain("a hive painted blue behind the oil store");
    const { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages.at(-1).debug.recalled.map((p: any) => p.text)).toEqual([hive]);

    // With the world's setting off, nothing is brought back.
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { recall: false } });
    const again = t.provider.streamCalls.length;
    await say("Mara shrugged.", "What colour was the hive your father kept?");
    expect(t.provider.streamCalls[again]!.messages[0]!.content).not.toContain("painted blue");
  });

  test("a passage folded into the summary can still be recalled word for word", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { contextLength: 2200, extraction: "off" } });
    const say = async (reply: string, text = "I wait and say nothing.") => {
      t.provider.narration.push(reply);
      await t.turn(`/api/sessions/${t.sessionId}/turn`, { text });
    };
    await say(hive, "I ask Mara about her family.");
    for (let i = 1; i <= 14; i++) await say(`${filler(i)} ${"The wind kept up and the sea was grey and loud all night long. ".repeat(4)}`);
    const session = (await t.json("GET", `/api/sessions/${t.sessionId}`)).session;
    expect(session.summary).toBeTruthy();
    const before = t.provider.streamCalls.length;
    await say("Mara smiled a little.", "What colour was the hive your father kept?");
    const system = t.provider.streamCalls[before]!.messages[0]!.content;
    expect(system).toContain("# The story so far");
    expect(system).toContain("a hive painted blue behind the oil store");
  });

  test("while everything still fits, nothing is recalled", async () => {
    const t = await sampleApp();
    t.provider.narration.push(hive, "Mara smiled.");
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about her family." });
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "What colour was the hive?" });
    expect(t.provider.streamCalls[1]!.messages[0]!.content).not.toContain("Earlier in the story");
  });
});
