import { describe, expect, test } from "bun:test";
import { relationGraph, ringLayout } from "../src/shared/relations.ts";
import type { Entity } from "../src/shared/types.ts";
import { sampleApp } from "./helpers.ts";

const person = (id: string, name: string, relationships?: Record<string, string>): Entity => ({ id, worldId: "w", type: "character", name, data: relationships ? { relationships } : {} }) as Entity;

describe("who regards whom", () => {
  test("each view is one arrow, and two characters can hold different views of each other", () => {
    const g = relationGraph([person("a", "Mara", { b: "distrusts him" }), person("b", "Tom", { a: "pities her" }), person("c", "Ilse")]);
    expect(g.nodes.map((n) => n.name)).toEqual(["Mara", "Tom"]);
    expect(g.edges).toEqual([
      { from: 0, to: 1, text: "distrusts him" },
      { from: 1, to: 0, text: "pities her" },
    ]);
  });

  test("a view keyed by name finds the character; a name nobody has is kept and marked", () => {
    const g = relationGraph([person("a", "Mara", { " tom arden ": "wary", "Old Pell": "owes him money" }), person("b", "Tom Arden")]);
    expect(g.nodes).toEqual([{ id: "a", name: "Mara" }, { id: "b", name: "Tom Arden" }, { id: "", name: "Old Pell" }]);
    expect(g.edges.map((e) => e.to)).toEqual([1, 2]);
  });

  test("empty views, a view of oneself, things that are not characters and odd data are left out", () => {
    const item = { id: "k", worldId: "w", type: "item", name: "Key", data: { relationships: { a: "belongs to" } } } as unknown as Entity;
    const odd = { ...person("z", "Odd"), data: { relationships: ["not", "a", "map"] } } as unknown as Entity;
    const g = relationGraph([person("a", "Mara", { a: "proud", b: "  " }), person("b", "Tom"), item, odd]);
    expect(g).toEqual({ nodes: [], edges: [] });
  });

  test("the sample world's characters make a graph", async () => {
    const t = await sampleApp();
    const view = await t.json("GET", `/api/worlds/${t.worldId}`);
    const g = relationGraph(view.entities);
    expect(g.edges.length).toBeGreaterThanOrEqual(2);
    expect(g.nodes.every((n) => n.id !== "")).toBe(true);
    const mara = g.nodes.findIndex((n) => n.name === "Mara Venn");
    expect(g.edges.some((e) => e.from === mara && /board man/.test(e.text))).toBe(true);
  });

  test("nodes are set out on a ring inside the box, the first at the top", () => {
    const at = ringLayout(4, 560, 340);
    expect(at[0]).toEqual({ x: 280, y: 35 });
    expect(at.every((p) => p.x >= 0 && p.x <= 560 && p.y >= 0 && p.y <= 340)).toBe(true);
    expect(new Set(at.map((p) => `${p.x},${p.y}`)).size).toBe(4);
    expect(ringLayout(1, 560, 340)).toEqual([{ x: 280, y: 170 }]);
  });
});
