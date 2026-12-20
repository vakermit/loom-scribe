import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { World } from "../src/shared/types.ts";
import { sampleWorld } from "../src/bench/run.ts";
import { assembleContext } from "../src/server/context.ts";
import { openDb } from "../src/server/db.ts";
import { type EntityMap, applyChange, loadEntities, recordEvents } from "../src/server/events.ts";
import { SAMPLE_WORLD } from "../src/server/sample.ts";
import { seedChanges } from "../src/server/seed.ts";
import { createWorld, getWorld, updateWorld } from "../src/server/store.ts";
import { getTemplate } from "../src/server/templates.ts";
import { estimateTokens } from "../src/server/util.ts";

const template = getTemplate("full-rpg");
type Turn = { role: "user" | "assistant"; content: string };

function assemble(history: Turn[], settings = {}, corrections: string[] = []) {
  const { world, entities } = sampleWorld();
  const ctx = assembleContext({ world: { ...world, settings: { ...world.settings, ...settings } }, template, entities, history, corrections });
  const section = (title: string) => ctx.debug.sections.find((s) => s.title === title);
  return { ...ctx, system: ctx.messages[0]!.content, section };
}

describe("context assembly", () => {
  test("the scene, the people in it and their belongings are always described", () => {
    const { system, section } = assemble([{ role: "user", content: "I look around." }]);
    expect(system).toContain("The player speaks and acts only as Tom Arden.");
    expect(system).toContain("### Keeper's Kitchen (location)");
    expect(system).toContain("appearance: hair: white, in a single long braid; eyes: grey");
    expect(system).toContain("relationships: Tom Arden: sees him as a board man");
    expect(system).toContain("- Brass Key (item): description: A heavy brass key to the lamp room door.; held by: Mara Venn");
    expect(system).toContain("### The dark night (plot thread)");
    expect(system).toContain("Foreshadow these: a sign or a hint in passing");
    expect(section("Present: Mara Venn")!.included).toBe("full");
  });

  test("someone elsewhere is left out until the story names them", () => {
    expect(assemble([{ role: "user", content: "I look around." }]).system).not.toContain("Ilse Brandt (character)");
    const named = assemble([{ role: "user", content: "I ask whether Ilse has been out to the rock this week." }]);
    expect(named.section("Mentioned: Ilse Brandt")!.included).toBe("full");
    expect(named.system).toContain("location: Landing Stage");
  });

  test("lore comes in on its keywords", () => {
    expect(assemble([{ role: "user", content: "I pour the tea." }]).system).not.toContain("automatic lamp");
    expect(assemble([{ role: "user", content: "I say the board will dismiss her." }]).system).toContain("automatic lamp");
  });

  test("when room is short, who holds what is kept ahead of any one character's full sheet", () => {
    const { section, system } = assemble([{ role: "user", content: "I look around." }], { injectBudget: 330 });
    expect(section("Items in scene")!.included).toBe("full");
    expect(system).toContain("Brass Key (item)");
    expect(system).toContain("held by: Mara Venn");
    expect(section("Present: Mara Venn")!.included).toBe("brief");
  });

  test("a summary longer than the context allows is cut to its newest sentences, leaving room for the record", () => {
    const { world, entities } = sampleWorld();
    const summary = `Tom rowed out at slack water. ${"Mara would not say why the lamp was dark. ".repeat(60)}In the end she gave him the key.`;
    const ctx = assembleContext({
      world: { ...world, settings: { ...world.settings, contextLength: 2048 } },
      template,
      entities,
      history: [{ role: "user", content: "I look around." }],
      corrections: [],
      summary,
    });
    const system = ctx.messages[0]!.content;
    expect(system).toContain("In the end she gave him the key.");
    expect(system).not.toContain("Tom rowed out");
    expect(ctx.debug.sections.find((s) => s.title === "Items in scene")!.included).toBe("full");
    expect(ctx.debug.sections.find((s) => s.title === "Present: Mara Venn")!.included).not.toBe("dropped");
  });

  test("a tight budget shortens or drops lower priorities but never the corrections", () => {
    const fix = 'Mara Venn: appearance (eyes) is "grey", not "green".';
    const { section, system, debug } = assemble([{ role: "user", content: "I look around." }], { injectBudget: 250 }, [fix]);
    expect(section("Corrections")!.included).toBe("full");
    expect(system).toContain(fix);
    expect(section("Scene: Keeper's Kitchen")!.included).toBe("full");
    expect(section("Present: Mara Venn")!.included).toBe("brief");
    expect(debug.sections.some((s) => s.included === "dropped")).toBe(true);
    const spent = debug.sections.filter((s) => s.included !== "dropped" && s.title !== "Corrections").reduce((n, s) => n + s.tokens, 0);
    expect(spent).toBeLessThanOrEqual(250);
  });

  test("history is trimmed from the oldest end to fit the context length", () => {
    const history: Turn[] = Array.from({ length: 40 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `Turn ${i}. ${"The sea kept on at the rock. ".repeat(12)}`,
    }));
    const { messages, debug } = assemble(history, { contextLength: 4096 });
    expect(debug.historyDropped).toBeGreaterThan(0);
    expect(debug.historySent + debug.historyDropped).toBe(40);
    expect(messages.at(-1)!.content).toStartWith("Turn 39.");
    const total = messages.reduce((n, m) => n + estimateTokens(m.content), 0);
    expect(total).toBeLessThanOrEqual(4096 - 700);
  });
});

describe("context: who gets described", () => {
  const filler = (role: Turn["role"], n: number): Turn => ({ role, content: `Line ${n}. The kettle ticked on the range.` });

  test("someone named in the last four messages is described; named only earlier, they are not", () => {
    const named: Turn = { role: "user", content: "I ask whether Ilse has been out to the rock this week." };
    const within = assemble([named, filler("assistant", 1), filler("user", 2), filler("assistant", 3)]);
    expect(within.section("Mentioned: Ilse Brandt")!.included).toBe("full");
    const older = assemble([named, filler("assistant", 1), filler("user", 2), filler("assistant", 3), filler("user", 4)]);
    expect(older.section("Mentioned: Ilse Brandt")).toBeUndefined();
    expect(older.system).not.toContain("Ilse Brandt (character)");
  });

  test("in the characters-narrative template, presence follows the in_scene flag", () => {
    const narrative = getTemplate("characters-narrative");
    const entities: EntityMap = new Map();
    const changes = seedChanges(narrative, [
      { type: "character", name: "Tom Arden", data: { description: "A surveyor.", in_scene: true } },
      { type: "character", name: "Mara Venn", data: { description: "The keeper.", mood: "wary", in_scene: true } },
      { type: "character", name: "Ilse Brandt", data: { description: "The harbour pilot.", mood: "cheerful", in_scene: false } },
    ]);
    for (const c of changes) applyChange(entities, "w", c, narrative);
    const world: World = { ...sampleWorld().world, templateId: narrative.id, playerId: changes[0]!.entityId };
    const run = (text: string) => {
      const ctx = assembleContext({ world, template: narrative, entities, history: [{ role: "user", content: text }], corrections: [] });
      return { system: ctx.messages[0]!.content, section: (t: string) => ctx.debug.sections.find((s) => s.title === t) };
    };
    const quiet = run("I look around.");
    expect(quiet.section("Present: Mara Venn")!.included).toBe("full");
    expect(quiet.system).toContain("### Mara Venn (character)");
    expect(quiet.system).not.toContain("Ilse Brandt");
    const named = run("I wonder where Ilse is.");
    expect(named.section("Mentioned: Ilse Brandt")!.included).toBe("full");
    expect(named.section("Present: Ilse Brandt")).toBeUndefined();
  });

  test("with 200 entities, loading them and assembling the context takes under 100 ms", () => {
    const dir = mkdtempSync(join(tmpdir(), "loom-perf-"));
    const db = openDb(join(dir, "perf.db"));
    try {
      const w = createWorld(db, { name: "Big", templateId: template.id, premise: "A big harbour town." });
      const places = Array.from({ length: 30 }, (_, i) => ({
        type: "location",
        name: `Quay ${i}`,
        data: { description: `A stone quay, number ${i}, with bollards and nets drying.`, exits: [`Quay ${(i + 1) % 30}`] },
      }));
      const people = Array.from({ length: 100 }, (_, i) => ({
        type: "character",
        name: `Sailor${i} Holm`,
        data: {
          description: `A sailor who has worked the harbour for ${i} years.`,
          appearance: { eyes: "blue", hair: "brown", build: "wiry" },
          outfit: "a canvas smock",
          mood: "tired",
          status: "alive",
          location: `Quay ${i % 30}`,
          personality: ["steady", "quiet"],
        },
      }));
      const things = Array.from({ length: 59 }, (_, i) => ({
        type: "item",
        name: `Crate ${i}`,
        data: { description: `A crate stencilled ${i}.`, ...(i % 2 ? { holder: `Sailor${i} Holm` } : { location: `Quay ${i % 30}` }) },
      }));
      const specs = [...SAMPLE_WORLD.entities, ...places, ...people, ...things];
      expect(specs).toHaveLength(200);
      const changes = seedChanges(template, specs);
      recordEvents(db, w.id, template, changes.map((change) => ({ change, source: "seed" as const })));
      updateWorld(db, w.id, { playerId: changes.find((c) => c.name === "Tom Arden")!.entityId });
      const world = getWorld(db, w.id);
      const history: Turn[] = Array.from({ length: 30 }, (_, i) => ({
        role: i % 2 === 0 ? "user" : "assistant",
        content: `Turn ${i}. Sailor${i} Holm hauled Crate ${i} along Quay ${i % 30} while Mara watched. ${"The gulls wheeled. ".repeat(8)}`,
      }));
      const once = () => {
        const started = performance.now();
        const entities = loadEntities(db, w.id);
        const ctx = assembleContext({ world, template, entities, history, corrections: [] });
        const ms = performance.now() - started;
        expect(entities.size).toBe(200);
        expect(ctx.messages.length).toBeGreaterThan(1);
        return ms;
      };
      once();
      const runs = Array.from({ length: 9 }, once).sort((a, b) => a - b);
      expect(runs[4]!).toBeLessThan(100);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
