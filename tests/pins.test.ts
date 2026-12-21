import { describe, expect, test } from "bun:test";
import { change, sampleApp } from "./helpers.ts";

/** A world with one more character, who is somewhere else and whom nobody has named. */
async function withAbsent() {
  const t = await sampleApp();
  const view = await t.json("POST", `/api/worlds/${t.worldId}/changes`, {
    changes: [{ op: "create", entityId: "pin-test-1", type: "character", name: "Captain Orlo Fenn", data: { description: "Master of the supply cutter. Owes Mara forty pounds." } }],
  });
  const fenn = view.entities.find((e: any) => e.name === "Captain Orlo Fenn");
  return { t, fenn };
}

const systemOf = (t: Awaited<ReturnType<typeof sampleApp>>) => t.provider.streamCalls.at(-1)!.messages[0]!.content;

describe("pinning an entry", () => {
  test("an entry that is elsewhere and unnamed is not shown, until it is pinned", async () => {
    const { t, fenn } = await withAbsent();
    t.provider.narration = ["Mara nodded."];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I sit down." });
    expect(systemOf(t)).not.toContain("Owes Mara forty pounds");

    const view = await t.json("PUT", `/api/worlds/${t.worldId}/pins/${fenn.id}`, { pinned: true });
    expect(view.world.settings.pinned).toEqual([fenn.id]);
    t.provider.narration = ["Mara nodded again."];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait." });
    expect(systemOf(t)).toContain("Owes Mara forty pounds");
    const debug = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1).debug;
    expect(debug.sections.map((s: any) => s.title)).toContain("Pinned: Captain Orlo Fenn");

    expect((await t.json("PUT", `/api/worlds/${t.worldId}/pins/${fenn.id}`, { pinned: false })).world.settings.pinned).toEqual([]);
    t.provider.narration = ["Mara said nothing."];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait longer." });
    expect(systemOf(t)).not.toContain("Owes Mara forty pounds");
  });

  test("pinning twice is one pin, an unknown entry is refused, and there is a ceiling", async () => {
    const { t, fenn } = await withAbsent();
    await t.json("PUT", `/api/worlds/${t.worldId}/pins/${fenn.id}`, { pinned: true });
    expect((await t.json("PUT", `/api/worlds/${t.worldId}/pins/${fenn.id}`, { pinned: true })).world.settings.pinned).toEqual([fenn.id]);
    expect((await t.call("PUT", `/api/worlds/${t.worldId}/pins/no-such-entry`, { pinned: true })).status).toBe(404);
    const made = await t.json("POST", `/api/worlds/${t.worldId}/changes`, {
      changes: Array.from({ length: 12 }, (_, i) => ({ op: "create", entityId: `pin-many-${i}`, type: "item", name: `Crate ${i}`, data: {} })),
    });
    const crates = made.entities.filter((e: any) => e.name.startsWith("Crate "));
    for (const c of crates.slice(0, 11)) expect((await t.call("PUT", `/api/worlds/${t.worldId}/pins/${c.id}`, { pinned: true })).status).toBe(200);
    const over = await t.call("PUT", `/api/worlds/${t.worldId}/pins/${crates[11].id}`, { pinned: true });
    expect(over.status).toBe(400);
    expect((await over.json()).error).toContain("Unpin one first");
  });

  test("saving the settings form does not undo a pin, and an exported world keeps its pins", async () => {
    const { t, fenn } = await withAbsent();
    const before = (await t.json("GET", `/api/worlds/${t.worldId}`)).world.settings;
    await t.json("PUT", `/api/worlds/${t.worldId}/pins/${fenn.id}`, { pinned: true });
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { ...before, temperature: 0.7 } });
    expect((await t.json("GET", `/api/worlds/${t.worldId}`)).world.settings.pinned).toEqual([fenn.id]);
    const copy = await t.json("POST", "/api/worlds/import", await t.json("GET", `/api/worlds/${t.worldId}/export`));
    expect(copy.world.settings.pinned).toEqual([fenn.id]);
    expect(copy.entities.some((e: any) => e.id === fenn.id)).toBe(true);
  });

  test("a pin on an entry that was deleted costs nothing and breaks nothing", async () => {
    const { t, fenn } = await withAbsent();
    await t.json("PUT", `/api/worlds/${t.worldId}/pins/${fenn.id}`, { pinned: true });
    await t.json("POST", `/api/worlds/${t.worldId}/changes`, { changes: [{ op: "delete", entityId: fenn.id }] });
    t.provider.narration = ["Mara nodded."];
    t.provider.extraction = [{ changes: [change({ entity: "Mara Venn", field: "mood", value: "calm", evidence: "Mara nodded" })], conflicts: [] }];
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I sit down." });
    expect(events.some((e: any) => e.type === "error")).toBe(false);
    expect(systemOf(t)).not.toContain("Captain Orlo Fenn");
  });
});
