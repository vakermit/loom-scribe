/** Where a branched world came from. */
export interface Origin {
  /** The world it was branched from. That world may since have been deleted. */
  worldId: string;
  /** Its name at the time, kept so the line still reads when the world is gone. */
  worldName: string;
  /** The checkpoint it started from, by name; empty when it was branched from the world as it stood. */
  from: string;
  /** How many messages the story had at that point. */
  messages: number;
  at: string;
}

interface Node {
  id: string;
  createdAt: string;
  origin?: Origin | null;
}

/**
 * Worlds in the order a tree is read: each one followed by the worlds branched from it, oldest first, with how deep
 * it sits. A branch whose parent is gone stands at the top, as a world of its own.
 */
export function worldTree<T extends Node>(worlds: T[]): { world: T; depth: number }[] {
  const byId = new Map(worlds.map((w) => [w.id, w]));
  const parentOf = (w: T) => (w.origin && w.origin.worldId !== w.id ? byId.get(w.origin.worldId) : undefined);
  const children = new Map<string, T[]>();
  const roots: T[] = [];
  for (const w of [...worlds].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const parent = parentOf(w);
    if (parent) children.set(parent.id, [...(children.get(parent.id) ?? []), w]);
    else roots.push(w);
  }
  const out: { world: T; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (w: T, depth: number) => {
    if (seen.has(w.id)) return;
    seen.add(w.id);
    out.push({ world: w, depth });
    for (const c of children.get(w.id) ?? []) walk(c, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  // Records that point at each other in a ring have no root; they are listed flat so that none goes missing.
  for (const w of worlds) if (!seen.has(w.id)) walk(w, 0);
  return out;
}

/** "branched from Greywick Light at the checkpoint "Before the storm"", for a line under a world's name. */
export function originLine(origin: Origin, parentName?: string): string {
  const name = parentName ?? origin.worldName;
  const gone = parentName === undefined ? " (since deleted)" : "";
  return `Branched from ${name}${gone} ${origin.from ? `at the checkpoint "${origin.from}"` : "as it stood"}, ${origin.messages} ${origin.messages === 1 ? "message" : "messages"} in`;
}
