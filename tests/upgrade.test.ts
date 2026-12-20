import { describe, expect, test } from "bun:test";
import { draftChanges, passagesAbout } from "../src/server/upgrade.ts";
import { sampleApp } from "./helpers.ts";

/** The sample world as an older version would have left it: no pronouns, wants or example lines, one secret in a block. */
async function oldWorld() {
  const t = await sampleApp();
  const mara = t.id("Mara Venn");
  const block = "She put the lamp out herself on Tuesday night so that her nephew's boat could land unseen, and she tore the page out of the log afterwards and burned it in the kitchen range before dawn.";
  await t.json("POST", `/api/worlds/${t.worldId}/changes`, {
    changes: [
      ...t.view.entities.filter((e: any) => e.type === "character").flatMap((e: any) => ["pronouns", "wants", "voice"].map((field) => ({ op: "set", entityId: e.id, field, value: field === "voice" ? [] : "" }))),
      { op: "set", entityId: mara, field: "secrets", value: [block] },
    ],
  });
  return { ...t, mara };
}

describe("filling in what an older world lacks", () => {
  test("a fresh sample world has nothing to fill in", async () => {
    const t = await sampleApp();
    expect((await t.json("GET", `/api/worlds/${t.worldId}/upgrade`)).gaps).toEqual([]);
  });

  test("gaps are listed per character, and the player's own character only ever needs pronouns", async () => {
    const t = await oldWorld();
    const { gaps } = await t.json("GET", `/api/worlds/${t.worldId}/upgrade`);
    const of = (name: string) => gaps.find((g: any) => g.name === name)?.missing;
    expect(of("Tom Arden")).toEqual(["pronouns"]);
    expect(of("Mara Venn")).toEqual(["pronouns", "wants", "voice", "secrets"]);
  });

  test("drafts wait in Review, are not asked for twice, and take effect only once accepted", async () => {
    const t = await oldWorld();
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I sit." });
    const { gaps } = await t.json("GET", `/api/worlds/${t.worldId}/upgrade`);
    t.provider.extraction = gaps.map((g: any) =>
      g.name === "Mara Venn"
        ? JSON.stringify({ pronouns: "she", wants: "To keep the light in her own hands, against what the truth would cost her.", voice: ['"Board man."', "The lamp is my business.", ""], secrets: ["The lamp did not fail.", "She put it out herself for a boat."] })
        : g.name === "Tom Arden"
          ? '<think>He is a man.</think>{"pronouns": "he"}'
          : "not json at all",
    );
    const before = t.provider.chatCalls.length;
    const result = await t.json("POST", `/api/worlds/${t.worldId}/upgrade`, {});
    expect(result.drafted).toBe(5);
    expect(result.failed.length).toBe(gaps.length - 2);
    expect(result.pending.every((e: any) => e.source === "draft" && e.status === "pending")).toBe(true);
    // The model saw the sheet and what the story has said of her, and was asked only for what is missing.
    const asked = t.provider.chatCalls[before + gaps.findIndex((g: any) => g.name === "Mara Venn")]!.messages[1]!.content;
    expect(asked).toContain("Mara Venn (character)");
    expect(asked).toContain('"secrets"');
    const tomAsked = t.provider.chatCalls[before + gaps.findIndex((g: any) => g.name === "Tom Arden")]!.messages[1]!.content;
    expect(tomAsked).not.toContain('"wants"');

    // Nothing is applied yet.
    const mara = () => result.entities.find((e: any) => e.id === t.mara);
    expect(mara().data.wants).toBeUndefined();
    // What is already waiting is not listed as a gap again.
    const left = (await t.json("GET", `/api/worlds/${t.worldId}/upgrade`)).gaps;
    expect(left.find((g: any) => g.name === "Mara Venn")).toBeUndefined();
    expect(left.find((g: any) => g.name === "Tom Arden")).toBeUndefined();

    const voice = result.pending.find((e: any) => e.change.field === "voice");
    expect(voice.change.value).toEqual(["Board man.", "The lamp is my business."]);
    const accepted = await t.json("POST", `/api/events/${voice.id}/accept`);
    expect(accepted.entities.find((e: any) => e.id === t.mara).data.voice).toEqual(["Board man.", "The lamp is my business."]);
    // A rejected draft opens the gap again.
    const wants = result.pending.find((e: any) => e.change.field === "wants");
    await t.json("POST", `/api/events/${wants.id}/reject`);
    expect((await t.json("GET", `/api/worlds/${t.worldId}/upgrade`)).gaps.find((g: any) => g.name === "Mara Venn").missing).toEqual(["wants"]);
  });

  test("answers of the wrong shape are dropped field by field", () => {
    const gap = { entityId: "e1", name: "X", missing: ["pronouns", "wants", "voice", "secrets"] as const };
    const out = draftChanges({ ...gap, missing: [...gap.missing] }, { pronouns: "it", wants: "no", voice: ["one line only"], secrets: "a string" });
    expect(out).toEqual([]);
    // A secret that came back as a confession in the character's own voice is not offered.
    expect(draftChanges({ entityId: "e1", name: "X", missing: ["secrets"] }, { secrets: ["The lamp did not fail.", "I put it out myself."] })).toEqual([]);
  });

  test("passages about a character are the newest paragraphs that name them, within a size", () => {
    const replies = ["Ilse laughed.\n\nMara said nothing.", "The sea rose.", "Mara Venn turned.\n\nTom waited."];
    expect(passagesAbout("Mara Venn", replies)).toEqual(["Mara Venn turned.", "Mara said nothing."]);
    expect(passagesAbout("Mara Venn", replies, 1)).toEqual([]);
  });
});
