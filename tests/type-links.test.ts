import { describe, expect, test } from "bun:test";
import { change, sampleApp } from "./helpers.ts";

const faction = {
  label: "Faction",
  always: true,
  fields: [
    { label: "Leader", kind: "ref", refType: "character", hint: "Who gives the orders" },
    { label: "Base", kind: "ref", refType: "location", track: false },
    { label: "Allies", kind: "list", refType: "self" },
    { label: "Founding oath", kind: "text", hard: true, hint: "What every member swore" },
    { label: "Colours", kind: "enum", options: ["black", "red", "blue"], hard: true },
    { label: "Mood", kind: "text" },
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
  const changes = Object.entries(data).flatMap(([field, value]) => (Array.isArray(value) ? value.map((v) => ({ op: "add", entityId: id, field, value: v })) : [{ op: "set", entityId: id, field, value }]));
  if (changes.length) await t.json("POST", `/api/worlds/${t.worldId}/changes`, { changes });
  return id;
};

describe("links and established facts in a world's own types", () => {
  test("a link field is stored as a link to a type, to another of the world's own, or to itself", async () => {
    const { t, view } = await setup();
    const f = view.template.types.faction.fields;
    expect(f.leader).toMatchObject({ kind: "ref", refType: "character", extract: true });
    expect(f.base).toMatchObject({ kind: "ref", refType: "location", extract: false });
    expect(f.allies).toMatchObject({ kind: "list", refType: "faction" });
    expect(f.founding_oath).toMatchObject({ kind: "text", hard: true });
    expect(f.mood.hard).toBeUndefined();
    // A second type can link to the first.
    const more = await t.json("POST", `/api/worlds/${t.worldId}/types`, { label: "Ship", fields: [{ label: "Owner", kind: "ref", refType: "faction" }] });
    expect(more.template.types.ship.fields.owner).toMatchObject({ kind: "ref", refType: "faction" });
  });

  test("what a link cannot point at is refused with the reason", async () => {
    const t = await sampleApp();
    const post = (fields: unknown[]) => t.call("POST", `/api/worlds/${t.worldId}/types`, { label: "Faction", fields });
    for (const [field, message] of [
      [{ label: "Leader", kind: "ref" }, 'The field "Leader" needs a type to link to.'],
      [{ label: "Leader", kind: "ref", refType: "wizard" }, 'The field "Leader" links to a type this world does not have.'],
      [{ label: "Creed", kind: "ref", refType: "lore" }, 'The field "Creed" links to a type this world does not have.'],
      [{ label: "Hour", kind: "list", refType: "clock" }, 'The field "Hour" links to a type this world does not have.'],
    ] as const) {
      const res = await post([field]);
      expect(res.status).toBe(400);
      expect(((await res.json()) as any).error).toBe(message);
    }
  });

  test("the narrator is shown names, and the reader is offered the names a link can take", async () => {
    const { t } = await setup();
    const revenue = await add(t, "faction", "The Revenue");
    const id = await add(t, "faction", "The Brandy Men", { leader: t.id("Ilse Brandt"), base: t.id("Landing Stage"), allies: [revenue], founding_oath: "No names, ever." });
    t.provider.narration = ["Mara Venn said the brandy men answered to her now."];
    t.provider.extraction = [
      {
        changes: [
          change({ entity: "The Brandy Men", entity_type: "faction", field: "leader", value: "Mara Venn", evidence: "answered to her now" }),
          change({ entity: "The Brandy Men", entity_type: "faction", field: "leader", value: "Nobody Known", evidence: "answered to her now" }),
        ],
      },
    ];
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask who runs the brandy." });
    const system = t.provider.streamCalls[0]!.messages[0]!.content;
    expect(system).toContain("### The Brandy Men (faction)\nleader: Ilse Brandt\nbase: Landing Stage\nallies: The Revenue\nfounding oath: No names, ever.");

    const schema = (t.provider.chatCalls[0]!.response_format as any).json_schema.schema.properties;
    expect(schema.faction_leader.items.properties.value.enum).toEqual(expect.arrayContaining(["Mara Venn", "Ilse Brandt", "Tom Arden", "none"]));
    expect(schema.faction_allies.items.properties.value.enum).toEqual(expect.arrayContaining(["The Revenue", "The Brandy Men"]));
    // A link the reader may not change is not on its list. An established fact stays on it, so the reader can say what the text claims.
    expect(schema).not.toHaveProperty("faction_base");
    expect(schema).toHaveProperty("faction_founding_oath");

    // The name is stored as a link to the character; a name nobody has is dropped.
    const applied = (events.find((e) => e.type === "changes") as any).events;
    expect(applied.map((e: any) => [e.change.field, e.change.value, e.status])).toEqual([["leader", t.id("Mara Venn"), "applied"]]);
    expect(applied[0].summary).toBe("The Brandy Men · leader → Mara Venn");
    const now = (await t.json("GET", `/api/worlds/${t.worldId}`)).entities.find((e: any) => e.id === id);
    expect(now.data.leader).toBe(t.id("Mara Venn"));
  });

  test("an established fact is filled in once from the story, and the story cannot change it afterwards", async () => {
    const { t } = await setup();
    const id = await add(t, "faction", "The Brandy Men", { colours: "black" });
    // Empty: the reader may fill it.
    t.provider.narration = ["Ilse said every one of them had sworn it: no names, ever."];
    t.provider.extraction = [{ changes: [change({ entity: "The Brandy Men", entity_type: "faction", field: "founding_oath", value: "No names, ever.", evidence: "no names, ever" })] }];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask what they swore." });
    const filled = (await t.json("GET", `/api/worlds/${t.worldId}`)).entities.find((e: any) => e.id === id);
    expect(filled.data.founding_oath).toBe("No names, ever.");

    // Set: the story saying otherwise changes nothing. For a choice or a link the difference is beyond doubt, so the reply is written again.
    t.provider.narration = ["Ilse said the brandy men wore red and had sworn to tell all.", "Ilse said the brandy men wore black, as ever."];
    t.provider.extraction = [
      {
        changes: [
          change({ entity: "The Brandy Men", entity_type: "faction", field: "colours", value: "red", evidence: "wore red" }),
          change({ entity: "The Brandy Men", entity_type: "faction", field: "founding_oath", value: "Tell all.", evidence: "sworn to tell all" }),
        ],
      },
      {},
    ];
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask again." });
    expect(t.provider.streamCalls).toHaveLength(3);
    const reply = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1);
    expect(reply.content).toBe("Ilse said the brandy men wore black, as ever.");
    expect(reply.debug.regenerated.reason).toContain("black");
    expect(events.filter((e) => e.type === "changes").flatMap((e: any) => e.events)).toEqual([]);
    const after = (await t.json("GET", `/api/worlds/${t.worldId}`)).entities.find((e: any) => e.id === id);
    expect(after.data).toMatchObject({ founding_oath: "No names, ever.", colours: "black" });
  });

  test("a type that another links to cannot be deleted until the link is gone", async () => {
    const { t } = await setup();
    await t.json("POST", `/api/worlds/${t.worldId}/types`, { label: "Ship", fields: [{ label: "Owner", kind: "ref", refType: "faction" }, { label: "Tonnage", kind: "text" }] });
    const refused = await t.call("DELETE", `/api/worlds/${t.worldId}/types/faction`);
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as any).error).toBe('The type "Ship" links to this one in its field "Owner". Remove that field first.');
    await t.json("POST", `/api/worlds/${t.worldId}/types`, { id: "ship", label: "Ship", fields: [{ label: "Tonnage", kind: "text" }] });
    expect((await t.call("DELETE", `/api/worlds/${t.worldId}/types/faction`)).status).toBe(200);
  });

  test("a renamed type keeps linking to itself, and links survive an export", async () => {
    const { t } = await setup();
    const renamed = await t.json("POST", `/api/worlds/${t.worldId}/types`, { ...faction, id: "faction", label: "Guild" });
    expect(renamed.template.types.faction.fields.allies.refType).toBe("faction");
    const bundle = await (await t.call("GET", `/api/worlds/${t.worldId}/export`)).json();
    const copy = await t.json("POST", "/api/worlds/import", bundle);
    expect(copy.template.types.faction.fields).toMatchObject({ leader: { kind: "ref", refType: "character" }, allies: { kind: "list", refType: "faction" }, founding_oath: { hard: true } });

    // A file whose link points at a type that does not exist: that type is left out, as any broken type is.
    bundle.world.settings.customTypes.faction.fields.leader.refType = "wizard";
    const odd = await t.json("POST", "/api/worlds/import", bundle);
    expect(odd.template.types.faction).toBeUndefined();

    // A type whose link pointed at the one left out keeps its other fields.
    const two = await t.json("POST", `/api/worlds/${t.worldId}/types`, { label: "Ship", fields: [{ label: "Owner", kind: "ref", refType: "faction" }, { label: "Tonnage", kind: "text" }] });
    expect(Object.keys(two.template.types.ship.fields)).toEqual(["owner", "tonnage"]);
    const both = await (await t.call("GET", `/api/worlds/${t.worldId}/export`)).json();
    both.world.settings.customTypes.faction.fields.leader.refType = "wizard";
    const kept = await t.json("POST", "/api/worlds/import", both);
    expect(kept.template.types.faction).toBeUndefined();
    expect(Object.keys(kept.template.types.ship.fields)).toEqual(["tonnage"]);
    expect(kept.template.types.ship.brief).toEqual(["tonnage"]);
  });
});
