import { describe, expect, test } from "bun:test";
import { change, sampleApp } from "./helpers.ts";

const faction = {
  label: "Faction",
  always: true,
  fields: [
    { label: "Leader", kind: "text", hint: "Who gives the orders" },
    { label: "Standing with Tom", kind: "enum", options: ["allied", "neutral", "hostile"] },
    { label: "Holdings", kind: "list", track: false },
  ],
};

const setup = async (input: unknown = faction) => {
  const t = await sampleApp();
  const view = await t.json("POST", `/api/worlds/${t.worldId}/types`, input);
  return { t, view };
};

const add = async (t: Awaited<ReturnType<typeof sampleApp>>, type: string, name: string, data: Record<string, unknown> = {}) => {
  const made = await t.json("POST", `/api/worlds/${t.worldId}/changes`, { changes: [{ op: "create", entityId: "", type, name }] });
  const id = made.events[0].change.entityId as string;
  const changes = Object.entries(data).map(([field, value]) => ({ op: "set", entityId: id, field, value }));
  if (changes.length) await t.json("POST", `/api/worlds/${t.worldId}/changes`, { changes });
  return id;
};

describe("a world's own entity types", () => {
  test("a type is built from what was entered and listed after the built-in ones", async () => {
    const { view } = await setup();
    expect(Object.keys(view.template.types)).toEqual(["character", "location", "item", "plot_thread", "lore", "clock", "faction"]);
    const def = view.template.types.faction;
    expect(def).toMatchObject({ label: "Faction", plural: "Factions", custom: true, always: true, discover: false, brief: ["leader", "standing_with_tom"] });
    expect(def.fields.leader).toMatchObject({ kind: "text", label: "Leader", hint: "Who gives the orders", extract: true });
    expect(def.fields.standing_with_tom).toMatchObject({ kind: "enum", options: ["allied", "neutral", "hostile"] });
    expect(def.fields.holdings).toMatchObject({ kind: "list", extract: false });
    // Other worlds are not touched.
    const other = await (await sampleApp()).json("GET", "/api/templates");
    expect(Object.keys(other.find((x: any) => x.id === "full-rpg").types)).not.toContain("faction");
  });

  test("entries of an always-shown type are put before the narrator, and the reader keeps them up to date", async () => {
    const { t } = await setup();
    const id = await add(t, "faction", "The Revenue", { leader: "Captain Hale", standing_with_tom: "neutral", holdings: ["the cutter Lapwing"] });
    t.provider.narration = ["Mara said the Revenue men had Tom marked now."];
    t.provider.extraction = [{ changes: [change({ entity: "The Revenue", entity_type: "faction", field: "standing_with_tom", value: "hostile", evidence: "had Tom marked" })] }];
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about the lamp." });
    const system = t.provider.streamCalls[0]!.messages[0]!.content;
    expect(system).toContain("### The Revenue (faction)\nleader: Captain Hale\nstanding with tom: neutral\nholdings: the cutter Lapwing");

    // The reader's checklist has a list for the tracked fields, with the enum's own options, and none for the untracked one.
    const schema = (t.provider.chatCalls[0]!.response_format as any).json_schema.schema.properties;
    expect(schema.faction_standing_with_tom.items.properties.value.enum).toEqual(["allied", "neutral", "hostile"]);
    expect(schema.faction_leader).toBeDefined();
    expect(schema).not.toHaveProperty("faction_holdings");
    expect(schema).not.toHaveProperty("new_faction");

    const applied = (events.find((e) => e.type === "changes") as any).events;
    expect(applied.map((e: any) => [e.change.entityId, e.change.field, e.change.value, e.status])).toEqual([[id, "standing_with_tom", "hostile", "applied"]]);
    const now = (await t.json("GET", `/api/worlds/${t.worldId}`)).entities.find((e: any) => e.id === id);
    expect(now.data.standing_with_tom).toBe("hostile");
  });

  test("without the always-shown mark an entry is given only once the story names it; the reader may add new ones when allowed", async () => {
    const { t } = await setup({ label: "Ship", discover: true, fields: [{ label: "Description" }, { label: "Condition" }] });
    await add(t, "ship", "Lapwing", { description: "A revenue cutter.", condition: "sound" });
    t.provider.narration = ["Mara shrugged.", "Mara looked out at the water."];
    t.provider.extraction = [{}, { changes: [{ ...change({ entity: "Petrel", entity_type: "ship", evidence: "the Petrel" }), op: "create" }] }];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait." });
    expect(t.provider.streamCalls[0]!.messages[0]!.content).not.toContain("Lapwing");
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask whether the Lapwing was out that night, or the Petrel." });
    expect(t.provider.streamCalls[1]!.messages[0]!.content).toContain("### Lapwing (ship)\ndescription: A revenue cutter.\ncondition: sound");
    const created = (events.find((e) => e.type === "changes") as any).events.map((e: any) => [e.change.op, e.change.type, e.change.name]);
    expect(created).toEqual([["create", "ship", "Petrel"]]);
  });

  test("what cannot be a type is refused with the reason", async () => {
    const t = await sampleApp();
    const refuse = async (input: unknown, status: number, says: string) => {
      const res = await t.call("POST", `/api/worlds/${t.worldId}/types`, input);
      expect(res.status).toBe(status);
      expect(((await res.json()) as any).error).toContain(says);
    };
    await refuse({ label: "Faction", fields: [] }, 400, "at least one field");
    await refuse({ label: "  ", fields: [{ label: "A" }] }, 400, "needs a name");
    await refuse({ label: "Character", fields: [{ label: "A" }] }, 400, "built-in type");
    await refuse({ label: "Plot", fields: [{ label: "A" }] }, 400, "reserved");
    await refuse({ label: "Faction", fields: [{ label: "Name" }] }, 400, 'cannot be called "Name"');
    await refuse({ label: "Faction", fields: [{ label: "Aim" }, { label: "aim!" }] }, 400, "Two fields");
    await refuse({ label: "Faction", fields: [{ label: "Mood", kind: "enum", options: ["only"] }] }, 400, "between 2 and 12 options");
    await refuse({ label: "Faction", fields: [{ label: "Mood", kind: "map" }] }, 400, "not a kind of field");
    await refuse({ label: "Faction", fields: Array.from({ length: 13 }, (_, i) => ({ label: `F${i}` })) }, 400, "at most 12 fields");
    await t.json("POST", `/api/worlds/${t.worldId}/types`, faction);
    await refuse({ label: "faction", fields: [{ label: "A" }] }, 409, 'already has a type called "Faction"');
    for (let i = 1; i < 8; i++) await t.json("POST", `/api/worlds/${t.worldId}/types`, { label: `Kind ${i}`, fields: [{ label: "A" }] });
    await refuse({ label: "One too many", fields: [{ label: "A" }] }, 400, "at most 8 types");
    // A settings patch cannot smuggle a type in or wipe the ones there.
    const patched = await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { customTypes: {}, nudge: false } });
    expect(patched.world.settings.nudge).toBe(false);
    expect(Object.keys(patched.world.settings.customTypes)).toHaveLength(8);
  });

  test("a type can be renamed and reshaped without losing its entries, and deleted once it has none", async () => {
    const { t } = await setup();
    const id = await add(t, "faction", "The Revenue", { leader: "Captain Hale" });
    const edited = await t.json("POST", `/api/worlds/${t.worldId}/types`, {
      id: "faction",
      label: "Power",
      plural: "Powers",
      fields: [{ label: "Leader" }, { label: "Aim" }],
    });
    expect(Object.keys(edited.world.settings.customTypes)).toEqual(["faction"]);
    expect(edited.template.types.faction).toMatchObject({ label: "Power", plural: "Powers", always: false });
    expect(edited.entities.find((e: any) => e.id === id)).toMatchObject({ type: "faction", data: { leader: "Captain Hale" } });
    expect((await t.call("POST", `/api/worlds/${t.worldId}/types`, { id: "nope", label: "X", fields: [{ label: "A" }] })).status).toBe(404);

    const blocked = await t.call("DELETE", `/api/worlds/${t.worldId}/types/faction`);
    expect(blocked.status).toBe(409);
    expect(((await blocked.json()) as any).error).toBe("Delete the 1 power of this type first.");
    await t.json("POST", `/api/worlds/${t.worldId}/changes`, { changes: [{ op: "delete", entityId: id }] });
    const after = await t.json("DELETE", `/api/worlds/${t.worldId}/types/faction`);
    expect(after.template.types).not.toHaveProperty("faction");
    expect((await t.call("DELETE", `/api/worlds/${t.worldId}/types/faction`)).status).toBe(404);
    expect((await t.call("DELETE", `/api/worlds/${t.worldId}/types/character`)).status).toBe(404);
  });

  test("types travel with an exported world, a checkpoint and a branch; a broken one in a file is left out", async () => {
    const { t } = await setup();
    await add(t, "faction", "The Revenue", { leader: "Captain Hale" });
    const saved = await t.json("POST", `/api/worlds/${t.worldId}/checkpoints`, { name: "With factions" });

    const bundle = await t.json("GET", `/api/worlds/${t.worldId}/export`);
    bundle.world.settings.customTypes.broken = { label: "Character", fields: {} };
    bundle.world.settings.customTypes.junk = "not a type";
    const copy = await t.json("POST", "/api/worlds/import", bundle);
    expect(Object.keys(copy.world.settings.customTypes)).toEqual(["faction"]);
    expect(copy.entities.find((e: any) => e.name === "The Revenue")).toMatchObject({ type: "faction", data: { leader: "Captain Hale" } });

    const branch = await t.json("POST", `/api/checkpoints/${saved.id}/branch`, {});
    expect(branch.template.types.faction.label).toBe("Faction");

    // Reshape the type after the save, then load the save: the type goes back with the rest of the world.
    await t.json("POST", `/api/worlds/${t.worldId}/types`, { id: "faction", label: "Power", fields: [{ label: "Aim" }] });
    const back = await t.json("POST", `/api/checkpoints/${saved.id}/load`);
    expect(back.template.types.faction).toMatchObject({ label: "Faction" });
    expect(back.entities.find((e: any) => e.name === "The Revenue").data.leader).toBe("Captain Hale");
  });
});
