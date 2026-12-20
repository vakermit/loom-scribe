import { describe, expect, test } from "bun:test";
import { TEMPLATES, extractMode, getTemplate } from "../src/server/templates.ts";
import { testApp } from "./helpers.ts";

describe("templates", () => {
  test("GET /api/templates serves both templates", async () => {
    const t = testApp();
    const list = await t.json("GET", "/api/templates");
    expect(list.map((x: any) => x.id).sort()).toEqual(["characters-narrative", "full-rpg"]);
    expect(list.find((x: any) => x.id === "characters-narrative").presence).toEqual({ mode: "flag", field: "in_scene" });
  });

  test("every field the extractor may touch has a hint", () => {
    const missing: string[] = [];
    let checked = 0;
    for (const template of Object.values(TEMPLATES)) {
      for (const [type, def] of Object.entries(template.types)) {
        for (const [field, f] of Object.entries(def.fields)) {
          if (extractMode(f) === false) continue;
          checked++;
          if (!f.hint?.trim()) missing.push(`${template.id}.${type}.${field}`);
        }
      }
    }
    expect(checked).toBeGreaterThan(10);
    expect(missing).toEqual([]);
  });

  test("the sample world is created with every reference pointing at an existing entity", async () => {
    const t = testApp();
    const view = await t.json("POST", "/api/worlds", { sample: true });
    const template = getTemplate(view.world.templateId);
    const byId = new Map<string, any>(view.entities.map((e: any) => [e.id, e]));
    const bad: string[] = [];
    let refs = 0;
    const check = (owner: string, id: unknown, type: string | undefined) => {
      refs++;
      const target = typeof id === "string" ? byId.get(id) : undefined;
      if (!target || (type && target.type !== type)) bad.push(`${owner} -> ${String(id)}`);
    };
    for (const e of view.entities) {
      for (const [field, value] of Object.entries(e.data)) {
        const def = template.types[e.type]!.fields[field]!;
        expect(def).toBeDefined();
        if (def.kind === "ref") check(`${e.name}.${field}`, value, def.refType);
        if (def.kind === "list" && def.refType) for (const v of value as string[]) check(`${e.name}.${field}`, v, def.refType);
        if (def.kind === "map" && def.keyRefType) for (const k of Object.keys(value as object)) check(`${e.name}.${field}`, k, def.keyRefType);
      }
    }
    expect(view.world.playerId && byId.get(view.world.playerId).name).toBe("Tom Arden");
    // Three character locations, two item placements, two relationships, four exits.
    expect(refs).toBe(11);
    expect(bad).toEqual([]);
  });
});
