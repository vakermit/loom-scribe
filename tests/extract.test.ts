import { describe, expect, test } from "bun:test";
import { sampleWorld } from "../src/bench/run.ts";
import { buildChecklist, buildExtractionRequest, buildSecondLook, parseExtraction, resolveExtraction, runExtraction, sameFact } from "../src/server/extract.ts";
import type { Provider } from "../src/server/providers/types.ts";
import { getTemplate } from "../src/server/templates.ts";
import { applyChange } from "../src/server/events.ts";
import { change } from "./helpers.ts";

const template = getTemplate("full-rpg");

function resolve(reply: string, changes: unknown[], conflicts: unknown[] = [], user = "I wait.") {
  const { world, entities } = sampleWorld();
  const id = (name: string) => [...entities.values()].find((e) => e.name === name)!.id;
  const result = resolveExtraction({ raw: { changes, conflicts } as any, world, template, entities, userText: user, replyText: reply });
  return { ...result, id };
}

describe("extraction validator", () => {
  test("a move becomes a reference to the named location", () => {
    const reply = "Mara climbed the stairs and came out into the Lamp Room.";
    const r = resolve(reply, [change({ entity: "Mara Venn", field: "location", value: "Lamp Room", evidence: "came out into the Lamp Room" })]);
    expect(r.events).toHaveLength(1);
    expect(r.events[0]!.status).toBe("applied");
    expect(r.events[0]!.change).toEqual({ op: "set", entityId: r.id("Mara Venn"), field: "location", key: undefined, value: r.id("Lamp Room") });
  });

  test("first names and loose spellings still find the entity", () => {
    const r = resolve("Mara scowled at the kettle.", [change({ entity: "mara", field: "mood", value: "irritated", evidence: "Mara scowled" })]);
    expect(r.events[0]!.change.entityId).toBe(r.id("Mara Venn"));
  });

  test("a place that is not on record is refused", () => {
    const r = resolve("Mara went down to the cellar.", [change({ entity: "Mara Venn", field: "location", value: "Cellar", evidence: "went down to the cellar" })]);
    expect(r.events).toHaveLength(0);
    expect(r.dropped[0]!.reason).toContain("not a known location");
  });

  test("\"her grey eyes\" is not pinned on the one companion when the reply names somebody from another room", () => {
    // Tom and Ilse are on record at the landing stage; Mara, whose eyes are grey, is on record in the kitchen.
    const { world, entities } = sampleWorld();
    const id = (name: string) => [...entities.values()].find((e) => e.name === name)!.id;
    applyChange(entities, world.id, { op: "set", entityId: id("Tom Arden"), field: "location", value: id("Landing Stage") }, template);
    const clashes = (replyText: string) =>
      resolveExtraction({ raw: { changes: [], conflicts: [] }, world, template, entities, userText: "We go up.", replyText }).clashes.map((c) => `${c.entityName} ${c.key}`);
    expect(clashes("Mara Venn sat down across from them, her grey eyes fixed on Tom.")).toEqual([]);
    expect(clashes("Mara opened the door. She sat down, her grey eyes fixed on Tom.")).toEqual([]);
    // With nobody else named, the guess still stands, and a named owner is always plain.
    expect(clashes("She looked up, her grey eyes fixed on Tom.")).toEqual(["Ilse Brandt eyes"]);
    expect(clashes("Mara opened the door. Ilse's grey eyes were fixed on Tom.")).toEqual(["Ilse Brandt eyes"]);
  });

  test("an item said to be in the room where its carrier stands stays in their hands until the player agrees", () => {
    // Mara carries the key and is in the kitchen.
    const scene = resolve("Mara stood by the range, the brass key at her belt.", [
      change({ entity: "Brass Key", field: "location", value: "Keeper's Kitchen", evidence: "the brass key at her belt" }),
    ]);
    expect(scene.events.map((e) => e.status)).toEqual(["pending"]);
    // Shown being put down, it is taken at once.
    const down = resolve("Mara unhooked the brass key and set it on the table.", [
      change({ entity: "Brass Key", field: "location", value: "Keeper's Kitchen", evidence: "set it on the table" }),
    ]);
    expect(down.events.map((e) => e.status)).toEqual(["applied"]);
    // An item nobody carries moves freely, and so does one sent to a room its carrier is not in.
    const loose = resolve("Ilse carried the log up to the lamp room.", [change({ entity: "Keeper's Log", field: "location", value: "Lamp Room", evidence: "carried the log up to the lamp room" })]);
    expect(loose.events.map((e) => e.status)).toEqual(["applied"]);
    const away = resolve("The brass key was up in the lamp room now.", [change({ entity: "Brass Key", field: "location", value: "Lamp Room", evidence: "The brass key was up in the lamp room" })]);
    expect(away.events.map((e) => e.status)).toEqual(["applied"]);
  });

  test("a \"shown\" answer written into the value is not stored with it", () => {
    const { slots } = buildChecklist(template, sampleWorld().entities);
    const raw = JSON.stringify({
      character_mood: [
        { name: "Mara Venn", value: "wary and tense (was already so before this exchange)", quote: "Mara" },
        { name: "Tom Arden", value: "uneasy (changes during this exchange)", quote: "Tom" },
      ],
    });
    const parsed = parseExtraction(raw, slots);
    expect(parsed.changes.map((c) => [c.entity, c.value])).toEqual([["Tom Arden", "uneasy"]]);
    expect(parsed.conflicts).toEqual([]);
  });

  test("a different eye colour is a clash, never a change", () => {
    const r = resolve("Her green eyes narrowed.", [
      change({ entity: "Mara Venn", field: "appearance", key: "eye colour", value: "green", evidence: "Her green eyes narrowed" }),
    ]);
    expect(r.events).toHaveLength(0);
    expect(r.clashes).toHaveLength(1);
    expect(r.clashes[0]).toMatchObject({ entityName: "Mara Venn", field: "appearance", known: "grey", stated: "green", policy: "regenerate" });
  });

  test("restating a recorded fact in other words is neither a change nor a clash", () => {
    const r = resolve("Her storm-gray eyes gave nothing away.", [
      change({ entity: "Mara Venn", field: "appearance", key: "eyes", value: "storm-gray", evidence: "storm-gray eyes" }),
    ]);
    expect(r.events).toHaveLength(0);
    expect(r.clashes).toHaveLength(0);
    expect(sameFact("grey", "storm-gray eyes")).toBe(true);
  });

  test("an unrecorded appearance detail is remembered", () => {
    const r = resolve("Ilse had a gap between her front teeth.", [
      change({ entity: "Ilse Brandt", field: "appearance.marks", value: "gap between her front teeth", evidence: "a gap between her front teeth" }),
    ]);
    expect(r.events[0]!.change).toMatchObject({ op: "set", field: "appearance", key: "marks", value: "gap between her front teeth" });
  });

  test("a reported conflict is checked against the record before it counts", () => {
    const r = resolve(
      "Ilse fished the brass key out of her own pocket.",
      [],
      [
        { entity: "Brass Key", field: "holder", key: "", stated: "Ilse Brandt", evidence: "out of her own pocket" },
        { entity: "Ilse Brandt", field: "outfit", key: "", stated: "a red coat", evidence: "" },
        { entity: "Mara Venn", field: "mood", key: "", stated: "cheerful", evidence: "" },
      ],
    );
    expect(r.clashes).toHaveLength(1);
    expect(r.clashes[0]).toMatchObject({ entityName: "Brass Key", known: "Mara Venn", stated: "Ilse Brandt", policy: "regenerate" });
  });

  test("a change and a conflict about the same fact count once, as the change", () => {
    const r = resolve(
      "Mara handed Tom the brass key.",
      [change({ entity: "Brass Key", entity_type: "item", field: "holder", value: "Tom Arden", evidence: "handed Tom the brass key" })],
      [{ entity: "Brass Key", field: "holder", key: "", stated: "Tom Arden", evidence: "handed Tom the brass key" }],
    );
    expect(r.events).toHaveLength(1);
    expect(r.clashes).toHaveLength(0);
  });

  test("life-and-death changes wait for review", () => {
    const r = resolve("Mara crumpled to the floor, unconscious.", [
      change({ entity: "Mara Venn", field: "status", value: "Unconscious", confidence: 1, evidence: "crumpled to the floor, unconscious" }),
    ]);
    expect(r.events[0]).toMatchObject({ status: "pending", risk: "high" });
  });

  test("removing an entry from the world always waits for review", () => {
    const r = resolve("The brass key slipped through the grating and was gone into the sea.", [
      { op: "delete", entity: "Brass Key", entity_type: "item", confidence: 1, evidence: "was gone into the sea" },
    ]);
    expect(r.events).toHaveLength(1);
    expect(r.events[0]).toMatchObject({ status: "pending", risk: "high", change: { op: "delete", entityId: r.id("Brass Key") } });
  });

  test("a quote that is not in the text halves confidence and holds the change", () => {
    const r = resolve("Mara poured the tea.", [change({ entity: "Mara Venn", field: "mood", value: "terrified", confidence: 0.9, evidence: "she screamed in terror" })]);
    expect(r.events[0]!.confidence).toBeCloseTo(0.45);
    expect(r.events[0]!.status).toBe("pending");
  });

  test("a new item can be created and handed over in one reading", () => {
    const reply = "Behind the tin Tom found a folded sea chart and slipped it into his coat.";
    const r = resolve(reply, [
      change({ op: "create", entity: "Sea Chart", entity_type: "item", evidence: "a folded sea chart" }),
      change({ entity: "Sea Chart", entity_type: "item", field: "holder", value: "Tom", evidence: "slipped it into his coat" }),
      change({ op: "create", entity: "Brass Key", entity_type: "item", evidence: "a folded sea chart" }),
    ]);
    expect(r.events).toHaveLength(2);
    expect(r.events[1]!.change).toMatchObject({ op: "set", entityId: r.events[0]!.change.entityId, field: "holder", value: r.id("Tom Arden") });
    expect(r.dropped[0]!.reason).toBe("already on record");
  });

  test("hand-edited fields and unknown fields are off limits", () => {
    const r = resolve("Mara smiled.", [
      change({ op: "add", entity: "Mara Venn", field: "secrets", value: "likes Tom", evidence: "Mara smiled" }),
      change({ entity: "Mara Venn", field: "hit_points", value: "3", evidence: "Mara smiled" }),
      change({ entity: "Mara Venn", field: "description", value: "A smiling woman", evidence: "Mara smiled" }),
    ]);
    expect(r.events).toHaveLength(0);
    expect(r.dropped.map((d) => d.reason)).toEqual(["field is edited by hand only", "unknown field", "already recorded"]);
  });

  test("list fields take one entry at a time and skip duplicates", () => {
    const entry = "Ghost-marks on the next page read: no lights, running north";
    const r = resolve(`Tom tilted the book. ${entry}.`, [
      change({ op: "add", entity: "The dark night", entity_type: "plot_thread", field: "developments", value: entry, evidence: "no lights, running north" }),
      change({ op: "set", entity: "The dark night", entity_type: "plot_thread", field: "developments", value: entry.toUpperCase(), evidence: "no lights, running north" }),
    ]);
    expect(r.events).toHaveLength(1);
    expect(r.events[0]!.change).toMatchObject({ op: "add", field: "developments", value: entry });
  });

  test("a filled-in checklist is read into changes and conflicts, even wrapped in thinking or a code fence", () => {
    const { slots, schema } = buildChecklist(template, sampleWorld().entities);
    const keys = Object.keys((schema as any).properties);
    expect(keys).toContain("character_mood");
    expect(keys).toContain("item_holder");
    expect(keys).not.toContain("character_secrets");
    expect(keys).not.toContain("character_description");
    expect((schema as any).properties.item_holder.items.properties.value.enum).toEqual(["Tom Arden", "Mara Venn", "Ilse Brandt", "none"]);

    const answer = {
      what_happened: "Mara hands over the key.",
      character_mood: [{ name: "Mara Venn", value: "amused", quote: "Mara laughed" }],
      item_holder: [
        { name: "Brass Key", value: "Tom Arden", shown: "changes during this exchange", quote: "dropped it into his palm" },
        { name: "Keeper's Log", value: "Ilse Brandt", shown: "was already so before this exchange", quote: "Ilse closed the log she had been carrying" },
      ],
      new_item: [{ name: "Sea Chart", description: "A folded chart with a pencilled cross", holder: "none", location: "Keeper's Kitchen", quote: "a folded sea chart" }],
      contradictions: [{ name: "Mara Venn", field: "appearance", text_says: "green eyes", quote: "her green eyes" }],
    };
    const parsed = parseExtraction(`<think>Let me see {not json}</think>\n\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``, slots);
    expect(parsed.changes.map((c) => [c.op, c.entity, c.field ?? "", c.value ?? ""])).toEqual([
      ["create", "Sea Chart", "", ""],
      ["set", "Sea Chart", "description", "A folded chart with a pencilled cross"],
      ["set", "Sea Chart", "location", "Keeper's Kitchen"],
      ["set", "Brass Key", "holder", "Tom Arden"],
      ["set", "Mara Venn", "mood", "amused"],
    ]);
    expect(parsed.summary).toBe("Mara hands over the key.");
    expect(parsed.conflicts.map((c) => [c.entity, c.field, c.stated])).toEqual([
      ["Keeper's Log", "holder", "Ilse Brandt"],
      ["Mara Venn", "appearance", "green eyes"],
    ]);
    expect(() => parseExtraction("I could not find any changes.", slots)).toThrow();
  });

  test("someone recorded as dead cannot act: the change is refused and raised as a clash", () => {
    const { world, entities } = sampleWorld();
    const ilse = [...entities.values()].find((e) => e.name === "Ilse Brandt")!;
    ilse.data.status = "dead";
    const reply = "Ilse came whistling up from the landing stage and into the kitchen.";
    const r = resolveExtraction({
      raw: { changes: [change({ entity: "Ilse Brandt", field: "location", value: "Keeper's Kitchen", evidence: "into the kitchen" })], conflicts: [] },
      world, template, entities, userText: "I wait.", replyText: reply,
    });
    expect(r.events).toHaveLength(0);
    expect(r.clashes).toHaveLength(1);
    expect(r.clashes[0]).toMatchObject({ entityName: "Ilse Brandt", field: "status", known: "dead", policy: "regenerate" });
  });

  test("a newly met character is added along with where they are", () => {
    const reply = "A boy of about twelve stood on the step, dripping. \"Pell,\" he said.";
    const r = resolve(reply, [
      change({ op: "create", entity: "Pell", evidence: "A boy of about twelve stood on the step" }),
      change({ entity: "Pell", field: "location", value: "Keeper's Kitchen", evidence: "stood on the step" }),
      change({ op: "create", entity: "The Storm", entity_type: "plot_thread", evidence: "stood on the step, dripping" }),
    ]);
    expect(r.events.map((e) => e.change.op)).toEqual(["create", "set"]);
    expect(r.events[1]!.change.entityId).toBe(r.events[0]!.change.entityId);
    expect(r.dropped[0]!.reason).toBe("this kind of entry is added by hand only");
  });
});

describe("colour check without a model", () => {
  const clashesFor = (reply: string, ilseInRoom = false) => {
    const { world, entities } = sampleWorld();
    const byName = (name: string) => [...entities.values()].find((e) => e.name === name)!;
    if (ilseInRoom) byName("Ilse Brandt").data.location = byName("Keeper's Kitchen").id;
    const r = resolveExtraction({ raw: { changes: [], conflicts: [] }, world, template, entities, userText: "I wait.", replyText: reply });
    return r.clashes.map((c) => `${c.entityName} ${c.key}: ${c.known} / ${c.stated}`);
  };

  test("a wrong colour is caught even when the model reports nothing", () => {
    expect(clashesFor("Mara turned from the range, her green eyes narrowing.")).toEqual(["Mara Venn eyes: grey / green"]);
    expect(clashesFor("Mara's eyes were blue in the lamplight.")).toEqual(["Mara Venn eyes: grey / blue"]);
    expect(clashesFor("She pushed back her long red hair.")).toEqual(["Mara Venn hair: white, in a single long braid / red"]);
  });

  test("a shade and another word for hair are understood", () => {
    expect(clashesFor('Mara pushed a hand through her short, dark curls. "Christmas," she said.')).toEqual(["Mara Venn hair: white, in a single long braid / dark"]);
    expect(clashesFor("Mara's dark eyes gave nothing away.")).toEqual(["Mara Venn eyes: grey / dark"]);
    expect(clashesFor("She tucked a white lock behind her ear, her dark jersey damp.")).toEqual([]);
    expect(clashesFor("Ilse's dark eyes were bright.", true)).toEqual([]);
  });

  test("the right colour, in either spelling, passes", () => {
    expect(clashesFor("Mara's gray eyes gave nothing away. She tugged her white braid.")).toEqual([]);
  });

  test("it stays silent when it cannot tell whose detail is meant", () => {
    expect(clashesFor("Tom rubbed his hazel eyes and yawned.")).toEqual([]);
    expect(clashesFor("She looked up, and her brown eyes were bright.", true)).toEqual([]);
    expect(clashesFor("Ilse's blue eyes were bright.", true)).toEqual(["Ilse Brandt eyes: brown / blue"]);
    expect(clashesFor("The green door stood open and her eyes went to it.")).toEqual([]);
  });
});

describe("left and right without a model", () => {
  const clashesFor = (reply: string, ilseInRoom = false) => {
    const { world, entities } = sampleWorld();
    const byName = (name: string) => [...entities.values()].find((e) => e.name === name)!;
    if (ilseInRoom) byName("Ilse Brandt").data.location = byName("Keeper's Kitchen").id;
    const r = resolveExtraction({ raw: { changes: [], conflicts: [] }, world, template, entities, userText: "I wait.", replyText: reply });
    return r.clashes.map((c) => `${c.entityName} ${c.key}: ${c.stated} (${c.policy})`);
  };

  test("a recorded mark shown on the other hand is caught", () => {
    expect(clashesFor("She held up her right hand to show the scar, pale against the lamplight.")).toEqual(["Mara Venn marks: right hand (regenerate)"]);
    expect(clashesFor("The burn across Mara's right hand had long since healed white.")).toEqual(["Mara Venn marks: right hand (regenerate)"]);
  });

  test("the recorded side, or a hand with no mention of the mark, passes", () => {
    expect(clashesFor("She held up her left hand to show the scar.")).toEqual([]);
    expect(clashesFor("Mara took the kettle in her right hand and poured.")).toEqual([]);
    expect(clashesFor("She shifted the lamp to her right hand so the scar on her left caught the light.")).toEqual([]);
  });

  test("it stays silent when the hand may be someone else's", () => {
    expect(clashesFor("Tom raised his right hand, and Mara looked at the scar on it.")).toEqual([]);
    expect(clashesFor("She held up her right hand to show the scar.", true)).toEqual([]);
    expect(clashesFor("You raise your right hand and study the old scar.")).toEqual([]);
  });
});

describe("when the text itself says it was already so", () => {
  const holder = (reply: string, evidence: string, to = "Ilse Brandt") =>
    resolve(reply, [change({ entity: "Brass Key", entity_type: "item", field: "holder", value: to, evidence })]);

  test("a handover the narrator dates to earlier is a contradiction, not a change", () => {
    const r = holder("Ilse grinned, fished the brass key out of her own coat pocket where it had been all morning, and twirled it on one finger.", "fished the brass key out of her own coat pocket");
    expect(r.events).toEqual([]);
    expect(r.clashes).toHaveLength(1);
    expect(r.clashes[0]).toMatchObject({ entityName: "Brass Key", known: "Mara Venn", stated: "Ilse Brandt", policy: "regenerate" });

    const carried = holder("Tom took out the brass key he had carried since he rowed across that morning, fitted it to the lock, and turned it.", "took out the brass key", "Tom Arden");
    expect(carried.clashes.map((c) => c.stated)).toEqual(["Tom Arden"]);
  });

  test("an ordinary handover is still a change, whatever else the sentence remembers", () => {
    const now = holder("Mara unhooked the brass key from her belt and dropped it into Ilse's palm.", "dropped it into Ilse's palm");
    expect(now.clashes).toEqual([]);
    expect(now.events).toHaveLength(1);
    const pastOnly = holder("Mara, who had been silent, unhooked the brass key and gave it to Ilse.", "gave it to Ilse");
    expect(pastOnly.events).toHaveLength(1);
    const otherSentence = holder("The fog had been thick all week. Mara dropped the brass key into Ilse's palm.", "dropped the brass key into Ilse's palm");
    expect(otherSentence.events).toHaveLength(1);
  });
});

describe("answers that are not news", () => {
  test("a mood of none, or one copied from the personality on record, is not saved", () => {
    const r = resolve("Mara said nothing.", [
      change({ entity: "Mara Venn", field: "mood", value: "none", evidence: "said nothing" }),
      change({ entity: "Tom Arden", field: "mood", value: "None", evidence: "said nothing" }),
      change({ entity: "Mara Venn", field: "mood", value: "guarded, dry, proud of the light", evidence: "said nothing" }),
      change({ entity: "Keeper's Kitchen", entity_type: "location", field: "state", value: "description: A round room at the base of the tower.", evidence: "said nothing" }),
    ]);
    expect(r.events).toEqual([]);
    expect(r.dropped.map((d) => d.reason)).toEqual(["no change", "no change", "copied from another part of the record", "copied from another part of the record"]);
  });

  test("an answer cut off mid-list keeps the lists it had finished", () => {
    const { entities } = sampleWorld();
    const { slots } = buildChecklist(template, entities);
    const cut =
      '{ "what_happened": "Tom went up.", "character_location": [ { "name": "Tom Arden", "value": "Lamp Room", "shown": "x", "quote": "climbed, to the {lamp} room" } ], "item_holder": [], "character_mood": [ { "name": "Mara Venn", "val';
    const raw = parseExtraction(cut, slots);
    expect(raw.summary).toBe("Tom went up.");
    expect(raw.changes).toHaveLength(1);
    expect(raw.changes[0]).toMatchObject({ entity: "Tom Arden", field: "location", value: "Lamp Room" });
    expect(() => parseExtraction("no json here", slots)).toThrow("did not return JSON");
    expect(() => parseExtraction('{ "what_happ', slots)).toThrow();
  });

  test("one object where a list was asked for still counts", () => {
    const { world, entities } = sampleWorld();
    const { slots } = buildChecklist(template, entities);
    const raw = parseExtraction('{"character_location": {"name": "Tom Arden", "value": "Lamp Room", "shown": "changes during this exchange", "quote": "climbed to the lamp room"}}', slots);
    expect(raw.changes).toHaveLength(1);
    expect(raw.changes[0]).toMatchObject({ entity: "Tom Arden", field: "location", value: "Lamp Room" });
    void world;
  });
});

describe("how sure a contradiction has to be", () => {
  test("a model's opinion about a description earns a reminder, and a long phrase earns nothing", () => {
    const lean = resolve("Mara, lean and unsmiling, set down the kettle.", [
      change({ entity: "Mara Venn", field: "appearance", key: "build", value: "lean", evidence: "lean and unsmiling" }),
    ]);
    expect(lean.clashes.map((c) => c.policy)).toEqual(["remind"]);

    const phrase = "lean as a wharf rat after nineteen years keeping this light";
    const prose = resolve(`She was a tall woman, ${phrase}.`, [
      change({ entity: "Mara Venn", field: "appearance", key: "build", value: phrase, evidence: "She was a tall woman" }),
    ]);
    expect(prose.clashes).toEqual([]);
    expect(prose.events).toEqual([]);
  });

  test("a wrong holder named by the model is still worth a rewrite", () => {
    const r = resolve("Ilse twirled the brass key she had carried all morning.", [], [
      { entity: "Brass Key", field: "holder", key: "", stated: "Ilse Brandt", evidence: "the brass key she had carried all morning" },
    ]);
    expect(r.clashes.map((c) => [c.known, c.stated, c.policy])).toEqual([["Mara Venn", "Ilse Brandt", "regenerate"]]);
  });
});

describe("a reported contradiction has to name what the text has instead", () => {
  const conflict = (entity: string, field: string, stated: string, evidence = "the text") => ({ entity, field, key: "", stated, evidence });

  test("a sentence offered as a status, or as who holds something, is not a contradiction", () => {
    const reply = "She had let the lamp go dark on purpose, one night last week.";
    const r = resolve(reply, [], [
      conflict("Mara Venn", "status", "she let the lamp go dark on purpose"),
      conflict("The boat with no lights", "status", "the lamp was unlit for one night last week"),
      conflict("Brass Key", "holder", "none"),
      conflict("Brass Key", "holder", "somebody on the stairs"),
      conflict("Mara Venn", "location", "nowhere"),
    ]);
    expect(r.clashes).toEqual([]);
    expect(r.dropped.map((d) => d.reason)).toEqual(Array(5).fill("does not say what the text has instead"));
  });

  test("a named person, place or option still is one, and is shown by its name on record", () => {
    const reply = "Ilse Brandt turned the brass key over in her fingers, up in the lamp room.";
    const r = resolve(reply, [], [
      conflict("Brass Key", "holder", "ilse", "Ilse Brandt turned the brass key over"),
      conflict("Mara Venn", "status", "she is dead"),
    ]);
    expect(r.clashes.map((c) => [c.entityName, c.field, c.stated, c.policy])).toEqual([
      ["Brass Key", "held by", "Ilse Brandt", "regenerate"],
      ["Mara Venn", "status", "dead", "regenerate"],
    ]);
  });

  test("a description is still judged as a description", () => {
    const r = resolve("Her green eyes narrowed.", [], [conflict("Mara Venn", "appearance", "green eyes", "Her green eyes narrowed")]);
    expect(r.clashes.map((c) => [c.entityName, c.stated])).toEqual([["Mara Venn", "green"]]);
  });
});

describe("a reading that takes too long", () => {
  /** A model server that never answers until it is hung up on. */
  const stuck = (): Provider =>
    ({
      id: "stuck",
      listModels: async () => [],
      chat: (_req: unknown, signal?: AbortSignal) => new Promise<string>((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
      chatStream: async function* () {},
    }) as unknown as Provider;

  test("is given up at the limit, and the turn is told why", async () => {
    const { world, entities } = sampleWorld();
    const result = await runExtraction({ provider: stuck(), model: "m", world, template, entities, userText: "I wait.", replyText: "Mara said nothing.", limitMs: 60 });
    expect(result.error).toMatch(/given up after/);
    expect(result.events).toEqual([]);
    expect(result.ms).toBeLessThan(2000);
  });

  test("the player's own stop still ends it as a stop", async () => {
    const { world, entities } = sampleWorld();
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 30);
    const reading = runExtraction({ provider: stuck(), model: "m", world, template, entities, userText: "I wait.", replyText: "Mara said nothing.", limitMs: 5000, signal: stop.signal });
    await expect(reading).rejects.toThrow();
  });
});

describe("a very large world", () => {
  const big = (count: number) => {
    const { world, entities } = sampleWorld();
    for (let i = 0; i < count; i++) {
      const type = i % 3 === 0 ? "location" : i % 3 === 1 ? "character" : "lore";
      const id = `big-${i}`;
      entities.set(id, { id, worldId: world.id, type, name: type === "location" ? `Warehouse ${i}` : type === "character" ? `Porter Number${i}` : `Custom ${i}`, data: type === "lore" ? { text: "x" } : {} } as any);
    }
    return { world, entities };
  };
  const ask = (w: ReturnType<typeof big>, replyText: string) => buildExtractionRequest({ model: "m", world: w.world, template, entities: w.entities, userText: "I look around.", replyText });

  test("a world of ordinary size lists every other name, as before", () => {
    const w = big(30);
    const prompt = ask(w, "Mara nodded.").request.messages[1]!.content;
    expect(prompt).toContain("Also on record: ");
    expect(prompt).not.toContain("more not listed here");
    for (let i = 0; i < 30; i += 3) expect(prompt).toContain(`Warehouse ${i} (location)`);
  });

  test("past a thousand tokens of names the list is cut, people first, and says how many it left out", () => {
    const w = big(3000);
    const prompt = ask(w, "Mara nodded.").request.messages[1]!.content;
    const list = prompt.match(/Also on record: .*/)![0];
    expect(list.length).toBeLessThan(4200);
    expect(list).toMatch(/, and \d+ more not listed here$/);
    // The newest people are in it; lore, which the reader never writes to, gave way first.
    expect(list).toContain("Porter Number2998 (character)");
    expect(list).not.toContain("(lore)");
    // The whole prompt stays the size of a small world's.
    expect(prompt.length).toBeLessThan(ask(big(30), "Mara nodded.").request.messages[1]!.content.length + 4500);
  });

  test("what the exchange names is still given in full, however big the world", () => {
    const w = big(3000);
    const prompt = ask(w, "Porter Number7 came in from Warehouse 2400 with a crate.").request.messages[1]!.content;
    expect(prompt).toContain("### Porter Number7 (character)");
    expect(prompt).toContain("### Warehouse 2400 (location)");
  });

  test("a follow-up question offers the places the exchange names, not a thousand of them", () => {
    const w = big(3000);
    const look = buildSecondLook({ model: "m", world: w.world, template, entities: w.entities, userText: "I walk over to Warehouse 2400.", replyText: "Tom crossed the yard to Warehouse 2400 and tried the door." }, { summary: "", changes: [], creates: [], conflicts: [] } as any)!;
    const q = look.questions.find((x) => x.key.startsWith("where is Tom"))!;
    expect(q.options).toContain("Warehouse 2400");
    expect(q.options).toContain(q.recorded);
    expect(q.options.length).toBeLessThanOrEqual(40);
    // In a small world every place is offered, as before.
    const small = sampleWorld();
    const all = [...small.entities.values()].filter((e) => e.type === "location").map((e) => e.name);
    const look2 = buildSecondLook({ model: "m", world: small.world, template, entities: small.entities, userText: "I climb to the Lamp Room.", replyText: "Tom climbed the stair to the Lamp Room." }, { summary: "", changes: [], creates: [], conflicts: [] } as any)!;
    expect(look2.questions[0]!.options).toEqual(all);
  });
});
