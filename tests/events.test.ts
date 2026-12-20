import { describe, expect, test } from "bun:test";
import { openDb } from "../src/server/db.ts";
import { type EntityMap, loadEntities, rebuild, recordEvents, retractMessageEvents, transitionEvent } from "../src/server/events.ts";
import { SAMPLE_WORLD } from "../src/server/sample.ts";
import { seedChanges } from "../src/server/seed.ts";
import { createWorld } from "../src/server/store.ts";
import { getTemplate } from "../src/server/templates.ts";

const template = getTemplate("full-rpg");

function seeded() {
  const db = openDb(":memory:");
  const world = createWorld(db, { name: "Test", templateId: template.id });
  recordEvents(db, world.id, template, seedChanges(template, SAMPLE_WORLD.entities).map((change) => ({ change, source: "seed" as const })));
  const named = (name: string) => [...loadEntities(db, world.id).values()].find((e) => e.name === name)!;
  return { db, worldId: world.id, named };
}

describe("event log", () => {
  test("seeding builds the world and resolves names to ids", () => {
    const { db, worldId, named } = seeded();
    expect(loadEntities(db, worldId).size).toBe(SAMPLE_WORLD.entities.length);
    expect(named("Mara Venn").data.location).toBe(named("Keeper's Kitchen").id);
    expect(named("Brass Key").data.holder).toBe(named("Mara Venn").id);
    expect(named("Mara Venn").data.relationships).toEqual({ [named("Tom Arden").id]: "sees him as a board man sent to find fault" });
  });

  test("an item is either held or lying somewhere, never both", () => {
    const { db, worldId, named } = seeded();
    const key = named("Brass Key");
    recordEvents(db, worldId, template, [
      { source: "user", change: { op: "set", entityId: key.id, field: "location", value: named("Lamp Room").id } },
    ]);
    expect(named("Brass Key").data.holder).toBeUndefined();
    expect(named("Brass Key").data.location).toBe(named("Lamp Room").id);
  });

  test("undo restores the earlier value and redo reapplies it", () => {
    const { db, worldId, named } = seeded();
    const [ev] = recordEvents(db, worldId, template, [
      { source: "extraction", change: { op: "set", entityId: named("Mara Venn").id, field: "mood", value: "furious" } },
    ]);
    expect(ev!.summary).toBe("Mara Venn \u00b7 mood \u2192 furious");
    expect(named("Mara Venn").data.mood).toBe("furious");
    transitionEvent(db, template, ev!.id, "undo");
    expect(named("Mara Venn").data.mood).toBe("wary");
    transitionEvent(db, template, ev!.id, "redo");
    expect(named("Mara Venn").data.mood).toBe("furious");
    expect(() => transitionEvent(db, template, ev!.id, "accept")).toThrow();
  });

  test("undoing a create also withdraws later changes to that entity", () => {
    const { db, worldId, named } = seeded();
    const [created] = recordEvents(db, worldId, template, [
      { source: "extraction", change: { op: "create", entityId: "newitem00001", type: "item", name: "Sea Chart" } },
      { source: "extraction", change: { op: "set", entityId: "newitem00001", field: "holder", value: named("Tom Arden").id } },
    ]);
    expect(named("Sea Chart").data.holder).toBe(named("Tom Arden").id);
    transitionEvent(db, template, created!.id, "undo");
    expect(named("Sea Chart")).toBeUndefined();
    transitionEvent(db, template, created!.id, "redo");
    expect(named("Sea Chart").data.holder).toBe(named("Tom Arden").id);
  });

  test("a pending change waits until it is accepted", () => {
    const { db, worldId, named } = seeded();
    const [ev] = recordEvents(db, worldId, template, [
      { source: "extraction", status: "pending", risk: "high", change: { op: "set", entityId: named("Mara Venn").id, field: "status", value: "dead" } },
    ]);
    expect(named("Mara Venn").data.status).toBe("alive");
    transitionEvent(db, template, ev!.id, "accept");
    expect(named("Mara Venn").data.status).toBe("dead");
  });

  test("retracting a message withdraws everything it changed", () => {
    const { db, worldId, named } = seeded();
    const mara = named("Mara Venn").id;
    recordEvents(db, worldId, template, [
      { source: "extraction", messageId: "m1", change: { op: "set", entityId: mara, field: "mood", value: "calm" } },
      { source: "extraction", messageId: "m1", change: { op: "set", entityId: mara, field: "outfit", value: "oilskin" } },
      { source: "extraction", messageId: "m2", change: { op: "add", entityId: named("The dark night").id, field: "developments", value: "A date was found" } },
    ]);
    retractMessageEvents(db, worldId, template, "m1");
    expect(named("Mara Venn").data.mood).toBe("wary");
    expect(named("Mara Venn").data.outfit).toBe("a man's wool jersey and sea boots");
    expect(named("The dark night").data.developments).toEqual(["A date was found"]);
  });
});

describe("replay", () => {
  const sorted = (m: EntityMap) => [...m.values()].sort((a, b) => a.id.localeCompare(b.id));

  test("rebuilding from the log gives exactly the live projection after creates, sets, undos and an accepted change", () => {
    const { db, worldId, named } = seeded();
    const mara = named("Mara Venn").id;
    const tom = named("Tom Arden").id;
    const [moodEv] = recordEvents(db, worldId, template, [
      { source: "extraction", change: { op: "set", entityId: mara, field: "mood", value: "furious" } },
      { source: "user", change: { op: "create", entityId: "pell00000001", type: "character", name: "Pell" } },
      { source: "user", change: { op: "set", entityId: "pell00000001", field: "location", value: named("Landing Stage").id } },
      { source: "user", change: { op: "set", entityId: mara, field: "appearance", key: "marks", value: "" } },
      { source: "extraction", change: { op: "set", entityId: named("Brass Key").id, field: "holder", value: tom } },
    ]);
    const [pending] = recordEvents(db, worldId, template, [
      { source: "extraction", status: "pending", risk: "high", change: { op: "set", entityId: mara, field: "status", value: "unconscious" } },
    ]);
    transitionEvent(db, template, moodEv!.id, "undo");
    // Applied while the earlier change still waits, so acceptance replays it out of arrival order.
    recordEvents(db, worldId, template, [
      { source: "extraction", change: { op: "add", entityId: named("The dark night").id, field: "developments", value: "A date was found" } },
      { source: "user", change: { op: "set", entityId: mara, field: "relationships", key: "pell00000001", value: "wary of the boy" } },
    ]);
    transitionEvent(db, template, pending!.id, "accept");
    // Incremental changes after the last full replay, so the live table is not itself a rebuild.
    recordEvents(db, worldId, template, [
      { source: "extraction", change: { op: "set", entityId: named("Brass Key").id, field: "location", value: named("Lamp Room").id } },
      { source: "user", change: { op: "delete", entityId: named("Keeper's Log").id } },
      { source: "extraction", change: { op: "set", entityId: mara, field: "mood", value: "calm" } },
    ]);

    const live = loadEntities(db, worldId);
    expect(live.get(mara)!.data.status).toBe("unconscious");
    expect(live.get(mara)!.data.mood).toBe("calm");
    expect(live.get(named("Brass Key").id)!.data).not.toHaveProperty("holder");
    expect(sorted(rebuild(db, worldId, template))).toEqual(sorted(live));
    expect(sorted(loadEntities(db, worldId))).toEqual(sorted(live));
  });

  test("after a create is undone, later events on that entity replay without error and it stays gone", () => {
    const { db, worldId, named } = seeded();
    const [created] = recordEvents(db, worldId, template, [
      { source: "extraction", change: { op: "create", entityId: "chart0000001", type: "item", name: "Sea Chart" } },
    ]);
    transitionEvent(db, template, created!.id, "undo");
    const later = recordEvents(db, worldId, template, [
      { source: "extraction", change: { op: "set", entityId: "chart0000001", field: "holder", value: named("Tom Arden").id } },
      { source: "user", change: { op: "add", entityId: "chart0000001", field: "developments", value: "x" } },
      { source: "user", change: { op: "delete", entityId: "chart0000001" } },
    ]);
    expect(later.map((e) => e.summary)).toEqual(["Change to a removed entity", "Change to a removed entity", "Change to a removed entity"]);
    expect(named("Sea Chart")).toBeUndefined();
    expect(() => rebuild(db, worldId, template)).not.toThrow();
    expect(named("Sea Chart")).toBeUndefined();
    expect(loadEntities(db, worldId).size).toBe(SAMPLE_WORLD.entities.length);
  });
});
