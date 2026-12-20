import type { WorldEvent } from "../../../src/shared/types.ts";
import type { EventAction } from "../api.ts";

export type OnEventAction = (id: number, action: EventAction) => void;

export function EventActions({ event, onAction, disabled }: { event: WorldEvent; onAction: OnEventAction; disabled?: boolean }) {
  const button = (action: EventAction, label: string) => (
    <button type="button" className="chip-btn" disabled={disabled} onClick={() => onAction(event.id, action)}>
      {label}
    </button>
  );
  if (event.status === "applied") return button("undo", "Undo");
  if (event.status === "undone") return button("redo", "Redo");
  if (event.status === "pending") {
    return (
      <>
        {button("accept", "Accept")}
        {button("reject", "Reject")}
      </>
    );
  }
  return null;
}

export function EventChips({
  events,
  showRejected,
  onAction,
  disabled,
}: {
  events: WorldEvent[];
  showRejected: boolean;
  onAction: OnEventAction;
  disabled?: boolean;
}) {
  const visible = events.filter((e) => showRejected || e.status !== "rejected");
  if (visible.length === 0) return null;
  return (
    <ul className="chips" aria-label="Changes to the world from this reply">
      {visible.map((e) => (
        <li key={e.id} className={`chip chip-${e.status}`} title={e.evidence ? `"${e.evidence}"` : undefined}>
          <span className="chip-text">{e.summary}</span>
          {e.status === "pending" && <span className="chip-tag">needs review</span>}
          {e.status === "rejected" && <span className="chip-tag">rejected</span>}
          <EventActions event={e} onAction={onAction} disabled={disabled} />
        </li>
      ))}
    </ul>
  );
}
