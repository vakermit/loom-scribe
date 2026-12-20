import { describe, expect, test } from "bun:test";
import { originLine, worldTree } from "../src/shared/tree.ts";
import { sampleApp } from "./helpers.ts";

const w = (id: string, createdAt: string, parent?: string) => ({ id, createdAt, origin: parent ? { worldId: parent, worldName: parent.toUpperCase(), from: "", messages: 0, at: createdAt } : undefined });

describe("the order of a branch tree", () => {
  test("each world is followed by the worlds branched from it, oldest first", () => {
    const worlds = [w("a", "1"), w("b", "2"), w("a1", "3", "a"), w("b1", "4", "b"), w("a2", "5", "a"), w("a1x", "6", "a1")];
    expect(worldTree(worlds).map((n) => `${"  ".repeat(n.depth)}${n.world.id}`)).toEqual(["a", "  a1", "    a1x", "  a2", "b", "  b1"]);
  });

  test("a branch whose parent is gone stands at the top, and a ring loses nobody", () => {
    expect(worldTree([w("x", "2", "gone"), w("y", "1")]).map((n) => [n.world.id, n.depth])).toEqual([["y", 0], ["x", 0]]);
    expect(worldTree([w("p", "1", "q"), w("q", "2", "p"), w("s", "3", "s")]).map((n) => n.world.id).sort()).toEqual(["p", "q", "s"]);
  });

  test("the line under a branch says where it came from", () => {
    const origin = { worldId: "a", worldName: "Greywick Light", from: "Before the storm", messages: 12, at: "2026-01-01T00:00:00.000Z" };
    expect(originLine(origin, "Greywick, renamed")).toBe('Branched from Greywick, renamed at the checkpoint "Before the storm", 12 messages in');
    expect(originLine({ ...origin, from: "", messages: 1 })).toBe("Branched from Greywick Light (since deleted) as it stood, 1 message in");
  });
});

describe("where a branch came from", () => {
  test("a branch made from the world as it stands remembers its parent", async () => {
    const t = await sampleApp();
    const branch = await t.json("POST", `/api/worlds/${t.worldId}/branch`, {});
    expect(branch.world.origin).toEqual({ worldId: t.worldId, worldName: "Greywick Light", from: "", messages: 0, at: expect.stringMatching(/^\d{4}-/) });
    expect((await t.json("GET", `/api/worlds/${t.worldId}`)).world.origin).toBeUndefined();
    // It is part of every list of worlds.
    const listed = await t.json("GET", "/api/worlds");
    expect((listed.worlds ?? listed).map((x: any) => x.origin?.worldId)).toEqual([undefined, t.worldId]);
    const overview = await t.json("GET", "/api/overview");
    expect(overview.map((o: any) => o.world.origin?.worldId)).toEqual([undefined, t.worldId]);
  });

  test("a branch made from a checkpoint names the checkpoint, and the parent as it is called now", async () => {
    const t = await sampleApp();
    const saved = await t.json("POST", `/api/worlds/${t.worldId}/checkpoints`, { name: "Before the storm" });
    t.provider.narration.push("Mara Venn poured the tea.");
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { extraction: "off" } });
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I sit down." });
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { name: "Greywick, renamed" });
    const branch = await t.json("POST", `/api/checkpoints/${saved.id}/branch`, {});
    // Nothing had been said at the checkpoint, though the world has two messages by now.
    expect(branch.world.origin).toMatchObject({ worldId: t.worldId, worldName: "Greywick, renamed", from: "Before the storm", messages: 0 });
    expect(branch.world.name).toBe("Greywick, renamed (branch: Before the storm)");
    // A branch of a branch points at the branch.
    const second = await t.json("POST", `/api/worlds/${branch.world.id}/branch`, { name: "Third" });
    expect(second.world.origin.worldId).toBe(branch.world.id);
  });

  test("a branch from a checkpoint is given the pictures the world has now", async () => {
    const t = await sampleApp();
    const saved = await t.json("POST", `/api/worlds/${t.worldId}/checkpoints`, { name: "Start" });
    await t.send("PUT", `/api/worlds/${t.worldId}/portraits/${t.id("Mara Venn")}`, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
    const branch = await t.json("POST", `/api/checkpoints/${saved.id}/branch`, {});
    expect(Object.keys(branch.portraits)).toEqual([t.id("Mara Venn")]);
  });

  test("it survives loading a checkpoint and editing settings, and is not carried by an exported file", async () => {
    const t = await sampleApp();
    const branch = await t.json("POST", `/api/worlds/${t.worldId}/branch`, {});
    const id = branch.world.id;
    const saved = await t.json("POST", `/api/worlds/${id}/checkpoints`, { name: "Here" });
    await t.json("PATCH", `/api/worlds/${id}`, { name: "Other", settings: { temperature: 1 } });
    await t.json("POST", `/api/checkpoints/${saved.id}/load`);
    expect((await t.json("GET", `/api/worlds/${id}`)).world.origin.worldId).toBe(t.worldId);
    const bundle = await (await t.call("GET", `/api/worlds/${id}/export`)).json();
    const copy = await t.json("POST", "/api/worlds/import", bundle);
    expect(copy.world.origin).toBeUndefined();
  });

  test("deleting the parent leaves the branch, which still knows the parent's name", async () => {
    const t = await sampleApp();
    const branch = await t.json("POST", `/api/worlds/${t.worldId}/branch`, {});
    await t.json("DELETE", `/api/worlds/${t.worldId}`);
    const left = await t.json("GET", `/api/worlds/${branch.world.id}`);
    expect(left.world.origin).toMatchObject({ worldId: t.worldId, worldName: "Greywick Light" });
  });
});
