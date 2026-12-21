import type { Entity } from "./types.ts";

/**
 * Who regards whom, and how: the characters' Relationships fields read as one graph, for the map on the World tab.
 *
 * A relationship is one-way. Mara's entry says how Mara sees Tom; what Tom makes of Mara is in Tom's entry, or
 * nowhere. The map keeps that: two characters can be joined by one arrow or by two that say different things.
 */
export interface RelationNode {
  /** The character's id, or "" for a name that no entry of this world has. */
  id: string;
  name: string;
}

export interface RelationEdge {
  from: number;
  to: number;
  text: string;
}

export interface RelationGraph {
  nodes: RelationNode[];
  edges: RelationEdge[];
}

export function relationGraph(entities: Entity[]): RelationGraph {
  const characters = entities.filter((e) => e.type === "character");
  const byId = new Map(characters.map((e) => [e.id, e]));
  const byName = new Map(characters.map((e) => [e.name.trim().toLowerCase(), e]));
  const nodes: RelationNode[] = [];
  const index = new Map<string, number>();
  const nodeFor = (key: string, name: string, id: string) => {
    if (!index.has(key)) {
      index.set(key, nodes.length);
      nodes.push({ id, name });
    }
    return index.get(key)!;
  };
  const edges: RelationEdge[] = [];
  for (const e of characters) {
    const map = e.data.relationships;
    if (!map || typeof map !== "object" || Array.isArray(map)) continue;
    for (const [key, value] of Object.entries(map)) {
      const text = typeof value === "string" ? value.trim() : "";
      if (!text) continue;
      // The key is another character's id, or their name as somebody typed it.
      const other = byId.get(key) ?? byName.get(key.trim().toLowerCase());
      if (other?.id === e.id) continue;
      const from = nodeFor(e.id, e.name, e.id);
      const to = other ? nodeFor(other.id, other.name, other.id) : nodeFor(`?${key.trim().toLowerCase()}`, key.trim(), "");
      edges.push({ from, to, text });
    }
  }
  return { nodes, edges };
}

/** Where each of `count` nodes sits on a circle, first one at the top, in a box of the given size. */
export function ringLayout(count: number, width: number, height: number, margin = 70): { x: number; y: number }[] {
  if (count === 1) return [{ x: width / 2, y: height / 2 }];
  const rx = width / 2 - margin;
  const ry = height / 2 - margin / 2;
  return Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
    return { x: Math.round(width / 2 + rx * Math.cos(angle)), y: Math.round(height / 2 + ry * Math.sin(angle)) };
  });
}
