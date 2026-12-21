import { useEffect, useState } from "react";
import type { Session, Timeline } from "../../../src/shared/types.ts";
import { api, errorText } from "../api.ts";

/**
 * The log by the story's own clock: each day, each part of the day, and what the record says changed then.
 * A line opens the exchange it came from.
 */
export function TimelinePanel(props: { worldId: string; refreshKey: number; sessions: Session[]; onMessage: (sessionId: string | null, messageId: string) => void }) {
  const [data, setData] = useState<Timeline | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let stale = false;
    api
      .timeline(props.worldId)
      .then((t) => {
        if (stale) return;
        setData(t);
        setError("");
      })
      .catch((err) => !stale && setError(errorText(err)));
    return () => {
      stale = true;
    };
  }, [props.worldId, props.refreshKey]);

  if (error) return <p className="muted pad">{error}</p>;
  if (!data) return <p className="muted pad">Loading</p>;
  if (!data.kept) return <p className="muted pad">This world keeps no clock, so there are no days to lay the story out by. Add a Clock entry on the World tab to start keeping one.</p>;
  if (data.days.length === 0) return <p className="muted pad">Nothing has changed in the story yet.</p>;
  const titles = new Map(props.sessions.map((s) => [s.id, s.title]));
  const several = props.sessions.length > 1;

  return (
    <div className="timeline">
      {data.days.map((day, d) => (
        <section key={d} aria-label={day.day}>
          <h3>{day.day}</h3>
          {day.parts.map((part, p) => (
            <div key={p} className="timeline-part">
              {part.time && <h4>{part.time}</h4>}
              <ul>
                {part.entries.map((entry) => (
                  <li key={entry.messageId}>
                    <button type="button" className="find-hit" onClick={() => props.onMessage(entry.sessionId, entry.messageId)}>
                      {several && entry.sessionId && titles.has(entry.sessionId) && <span className="find-where">{titles.get(entry.sessionId)}</span>}
                      <span className="find-text">{entry.changes.join(" \u00b7 ")}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
