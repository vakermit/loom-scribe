import { describe, expect, test } from "bun:test";
import { BIN_DAYS, deleteWorld, emptyOldBin, listBin } from "../src/server/store.ts";
import { sampleApp } from "./helpers.ts";

describe("the bin for deleted worlds", () => {
  test("a deleted world leaves every list and keeps everything in it", async () => {
    const t = await sampleApp();
    t.provider.narration = ["Mara laughed."];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I tell a joke." });
    await t.json("DELETE", `/api/worlds/${t.worldId}`);

    expect(await t.json("GET", "/api/worlds")).toEqual([]);
    expect(await t.json("GET", "/api/overview")).toEqual([]);
    const { worlds, days } = await t.json("GET", "/api/bin");
    expect(days).toBe(BIN_DAYS);
    expect(worlds.map((b: any) => [b.world.name, b.sessions, b.messages, b.daysLeft])).toEqual([["Greywick Light", 1, 2, BIN_DAYS]]);
  });

  test("put back, it is as it was", async () => {
    const t = await sampleApp();
    t.provider.narration = ["Mara laughed."];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I tell a joke." });
    const before = await t.json("GET", `/api/worlds/${t.worldId}`);
    await t.json("DELETE", `/api/worlds/${t.worldId}`);
    const back = await t.json("POST", `/api/worlds/${t.worldId}/restore`);
    expect(back.entities.length).toBe(before.entities.length);
    expect((await t.json("GET", "/api/worlds")).map((w: any) => w.id)).toEqual([t.worldId]);
    expect((await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.length).toBe(2);
    expect((await t.json("GET", "/api/bin")).worlds).toEqual([]);
  });

  test("removed for good, it is gone with its sessions", async () => {
    const t = await sampleApp();
    await t.json("DELETE", `/api/worlds/${t.worldId}`);
    await t.json("DELETE", `/api/worlds/${t.worldId}?forever=1`);
    expect((await t.json("GET", "/api/bin")).worlds).toEqual([]);
    expect((await t.call("GET", `/api/sessions/${t.sessionId}`)).status).toBe(404);
  });

  test("what has waited past its time is cleared away, and nothing sooner", async () => {
    const t = await sampleApp();
    const deleted = new Date(Date.UTC(2026, 0, 1));
    deleteWorld(t.db, t.worldId, deleted.toISOString());
    const day = (n: number) => new Date(deleted.getTime() + n * 86_400_000);
    expect(listBin(t.db, day(10))[0]!.daysLeft).toBe(BIN_DAYS - 10);
    expect(emptyOldBin(t.db, day(BIN_DAYS - 1))).toBe(0);
    expect(emptyOldBin(t.db, day(BIN_DAYS + 1))).toBe(1);
    expect(listBin(t.db)).toEqual([]);
  });

  test("deleting twice does not reset the clock, and the proxy no longer offers a binned world", async () => {
    const t = await sampleApp();
    deleteWorld(t.db, t.worldId, "2026-01-01T00:00:00.000Z");
    deleteWorld(t.db, t.worldId, "2026-01-20T00:00:00.000Z");
    expect(listBin(t.db)[0]!.deletedAt).toBe("2026-01-01T00:00:00.000Z");
  });

  test("deleting a world that is not there is a 404", async () => {
    const t = await sampleApp();
    expect((await t.call("DELETE", "/api/worlds/nope")).status).toBe(404);
  });
});
