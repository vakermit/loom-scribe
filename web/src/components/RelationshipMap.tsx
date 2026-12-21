import type { Entity } from "../../../src/shared/types.ts";
import { relationGraph, ringLayout } from "../../../src/shared/relations.ts";

const W = 560;
const H = 340;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}\u2026` : s);

/**
 * The characters' Relationships fields drawn as a map: an arrow from each character to the ones they have a view of,
 * with the view written beside the arrow's start. The same is listed in words underneath, in full.
 */
export function RelationshipMap(props: { entities: Entity[]; onOpen: (id: string) => void }) {
  const graph = relationGraph(props.entities);
  if (graph.edges.length === 0) {
    return <p className="muted">No character has a view of another yet. Fill in Relationships on a character, or let the story do it: the reader records how characters come to regard each other.</p>;
  }
  const at = ringLayout(graph.nodes.length, W, H);
  return (
    <div className="relmap">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Map of how the characters regard each other. The same is listed below.">
        <defs>
          <marker id="relmap-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" className="relmap-head" />
          </marker>
        </defs>
        {graph.edges.map((edge, i) => {
          const a = at[edge.from]!;
          const b = at[edge.to]!;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len = Math.hypot(dx, dy) || 1;
          // Each direction keeps to its own side of the straight line, so two views of each other do not lie on top of one another.
          const ox = (-dy / len) * 9;
          const oy = (dx / len) * 9;
          const pad = 26;
          const x1 = a.x + (dx / len) * pad + ox;
          const y1 = a.y + (dy / len) * pad + oy;
          const x2 = b.x - (dx / len) * pad + ox;
          const y2 = b.y - (dy / len) * pad + oy;
          return (
            <g key={i}>
              <line x1={x1} y1={y1} x2={x2} y2={y2} className="relmap-edge" markerEnd="url(#relmap-arrow)" />
              <text x={x1 + (x2 - x1) * 0.3 + ox} y={y1 + (y2 - y1) * 0.3 + oy} className="relmap-view" textAnchor="middle">
                {clip(edge.text, 30)}
              </text>
            </g>
          );
        })}
        {graph.nodes.map((node, i) => (
          <g
            key={i}
            className={`relmap-node${node.id ? "" : " relmap-unknown"}`}
            onClick={node.id ? () => props.onOpen(node.id) : undefined}
            tabIndex={node.id ? 0 : undefined}
            role={node.id ? "button" : undefined}
            aria-label={node.id ? `Open ${node.name}` : undefined}
            onKeyDown={(e) => node.id && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), props.onOpen(node.id))}
          >
            <circle cx={at[i]!.x} cy={at[i]!.y} r={20} />
            <text x={at[i]!.x} y={at[i]!.y + 36} textAnchor="middle">
              {clip(node.name, 22)}
            </text>
          </g>
        ))}
      </svg>
      <ul className="relmap-list">
        {graph.edges.map((edge, i) => (
          <li key={i}>
            <strong>{graph.nodes[edge.from]!.name}</strong> on <strong>{graph.nodes[edge.to]!.name}</strong>
            {graph.nodes[edge.to]!.id ? "" : " (no entry of that name)"}: {edge.text}
          </li>
        ))}
      </ul>
    </div>
  );
}
