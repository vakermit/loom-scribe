import { describe, expect, test } from "bun:test";
import { CORPUS } from "../src/bench/corpus.ts";
import { LONG } from "../src/bench/long.ts";
import { TIME } from "../src/bench/time.ts";
import { UNTUNED } from "../src/bench/untuned.ts";
import { sampleWorld } from "../src/bench/run.ts";
import { getTemplate } from "../src/server/templates.ts";
import { norm } from "../src/server/util.ts";

const template = getTemplate("full-rpg");
const { entities } = sampleWorld(true);
const byName = (name: string) => [...entities.values()].find((e) => norm(e.name) === norm(name));

/** Problems with one case, as readable strings, so a failure names the case and the fault. */
function problems(): string[] {
  const out: string[] = [];
  const field = (where: string, entity: string, name: string) => {
    const e = byName(entity);
    if (!e) {
      out.push(`${where}: unknown entity "${entity}"`);
      return undefined;
    }
    const def = template.types[e.type]?.fields[name];
    if (!def) out.push(`${where}: ${e.type} has no field "${name}"`);
    return def;
  };

  for (const c of [...CORPUS, ...LONG, ...UNTUNED, ...TIME]) {
    for (const [entity, name, value] of c.setup ?? []) {
      const def = field(`${c.name} setup`, entity, name);
      if (def?.kind === "ref" && !byName(value)) out.push(`${c.name} setup: "${value}" is not an entity`);
    }
    for (const exp of c.expect ?? []) {
      if (exp.create) {
        if (byName(exp.entity)) out.push(`${c.name} expect: created entity "${exp.entity}" already exists`);
        continue;
      }
      if (!exp.field) {
        out.push(`${c.name} expect: no field for "${exp.entity}"`);
        continue;
      }
      const def = field(`${c.name} expect`, exp.entity, exp.field);
      // The clock is kept by a question of its own, so its fields are off the checklist and still expected to change.
      if (def?.extract === false && byName(exp.entity)?.type !== "clock") out.push(`${c.name} expect: "${exp.field}" is never extracted`);
      if (def?.keyRefType && exp.key && !byName(exp.key)) out.push(`${c.name} expect: key "${exp.key}" is not an entity`);
      if (def?.kind === "ref" && exp.value && !byName(exp.value)) out.push(`${c.name} expect: "${exp.value}" is not an entity`);
    }
    for (const cl of c.clash ?? []) field(`${c.name} clash`, cl.entity, cl.field);
  }
  return out;
}

describe("bench corpus", () => {
  test("has exactly 50 cases with unique names", () => {
    expect(CORPUS).toHaveLength(50);
    expect(new Set(CORPUS.map((c) => c.name)).size).toBe(50);
  });

  test("names only entities and fields that exist, and creates only new ones", () => {
    expect(problems()).toEqual([]);
  });

  test("every case has a first-person player line and a reply", () => {
    for (const c of [...CORPUS, ...LONG, ...UNTUNED, ...TIME]) {
      expect(c.user).toMatch(/\bI\b/);
      expect(c.reply.length).toBeGreaterThan(0);
    }
  });
});
