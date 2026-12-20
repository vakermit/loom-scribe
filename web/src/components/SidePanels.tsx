import { useEffect, useState } from "react";
import type { Message, WorldEvent } from "../../../src/shared/types.ts";
import { api, errorText } from "../api.ts";
import { EventActions } from "./EventChips.tsx";
import type { OnEventAction } from "./EventChips.tsx";

const percent = (n: number | null) => (n === null ? "" : `${Math.round(n * 100)}% sure`);

export function ReviewPanel({ pending, onAction, disabled }: { pending: WorldEvent[]; onAction: OnEventAction; disabled: boolean }) {
  if (pending.length === 0) {
    return <p className="muted pad">Nothing is waiting. Changes the engine is unsure about, and risky ones such as a death, wait here for your call.</p>;
  }
  return (
    <ul className="cards">
      {pending.map((e) => (
        <li key={e.id} className="card">
          <p className="card-title">{e.summary}</p>
          {e.evidence && <blockquote className="quote">{e.evidence}</blockquote>}
          <p className="card-meta">
            {[e.risk === "high" ? "high risk" : "", percent(e.confidence)].filter(Boolean).join(" \u00b7 ")}
          </p>
          <div className="card-actions">
            <EventActions event={e} onAction={onAction} disabled={disabled} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function LogPanel({
  worldId,
  refreshKey,
  onAction,
  disabled,
}: {
  worldId: string;
  refreshKey: number;
  onAction: OnEventAction;
  disabled: boolean;
}) {
  const [events, setEvents] = useState<WorldEvent[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let stale = false;
    api
      .events(worldId)
      .then((list) => {
        if (stale) return;
        setEvents([...list].reverse());
        setError("");
      })
      .catch((err) => !stale && setError(errorText(err)));
    return () => {
      stale = true;
    };
  }, [worldId, refreshKey]);

  if (error) return <p className="muted pad">{error}</p>;
  if (!events) return <p className="muted pad">Loading</p>;
  if (events.length === 0) return <p className="muted pad">No changes recorded yet.</p>;
  return (
    <ul className="log">
      {events.map((e) => (
        <li key={e.id} className={`log-row log-${e.status}`}>
          <div className="log-main">
            <span className="log-summary">{e.summary}</span>
            <span className="log-meta">
              {e.source} &middot; {e.status} &middot; {new Date(e.createdAt).toLocaleString()}
            </span>
          </div>
          <div className="log-actions">
            <EventActions event={e} onAction={onAction} disabled={disabled} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function DebugPanel({
  messages,
  selectedId,
  onSelect,
}: {
  messages: Message[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const candidates = messages.filter((m) => m.role === "assistant" && m.debug);
  const message = candidates.find((m) => m.id === selectedId) ?? candidates.at(-1);
  const debug = message?.debug;
  if (!message || !debug) {
    return <p className="muted pad">No turn to inspect yet. After the next reply, this shows exactly what the model was told and what was read back.</p>;
  }
  const sent = debug.sections.filter((s) => s.included !== "dropped").reduce((sum, s) => sum + s.tokens, 0);
  const ex = debug.extraction;

  return (
    <div className="debug">
      <label className="field">
        <span className="field-label">Turn</span>
        <select value={message.id} onChange={(e) => onSelect(e.target.value)}>
          {candidates.map((m, i) => (
            <option key={m.id} value={m.id}>
              Reply {i + 1}: {m.content.slice(0, 48)}
            </option>
          ))}
        </select>
      </label>

      <h3>Context sent</h3>
      <table className="table">
        <thead>
          <tr>
            <th>Section</th>
            <th className="num">Tokens</th>
            <th>Sent as</th>
          </tr>
        </thead>
        <tbody>
          {debug.sections.map((s, i) => (
            <tr key={i} className={s.included === "dropped" ? "row-dropped" : undefined}>
              <td>{s.title}</td>
              <td className="num">{s.tokens}</td>
              <td>{s.included}</td>
            </tr>
          ))}
          {debug.sections.length === 0 && (
            <tr>
              <td colSpan={3}>No world state was injected.</td>
            </tr>
          )}
        </tbody>
      </table>
      <dl className="facts">
        <dt>World state</dt>
        <dd>{sent} tokens</dd>
        <dt>System prompt</dt>
        <dd>{debug.systemTokens} tokens</dd>
        <dt>History</dt>
        <dd>
          {debug.historyTokens} tokens, {debug.historySent} messages sent, {debug.historyDropped} left out
        </dd>
      </dl>
      <p className="field-hint">Token counts are estimates.</p>
      <details className="fold">
        <summary>Full system prompt</summary>
        <pre>{debug.system}</pre>
      </details>

      {debug.regenerated && (
        <>
          <h3>Regenerated</h3>
          <p className="card-meta">{debug.regenerated.reason}</p>
          <details className="fold">
            <summary>The reply that was replaced</summary>
            <pre>{debug.regenerated.previous}</pre>
          </details>
        </>
      )}

      <h3>Extraction</h3>
      {!ex && <p className="muted">Extraction did not run for this turn.</p>}
      {ex && (
        <>
          <dl className="facts">
            <dt>Model</dt>
            <dd>{ex.model}</dd>
            <dt>Time</dt>
            <dd>{(ex.ms / 1000).toFixed(1)} s</dd>
            <dt>Recorded</dt>
            <dd>{message.events.length} changes</dd>
          </dl>
          {ex.error && <p className="banner-inline">{ex.error}</p>}
          {ex.clashes.length > 0 && (
            <>
              <h4>Conflicts with the record</h4>
              <ul className="cards">
                {ex.clashes.map((c, i) => (
                  <li key={i} className="card">
                    <p className="card-title">
                      {c.entityName} &middot; {c.field}
                      {c.key ? ` (${c.key})` : ""}
                    </p>
                    <p className="card-meta">
                      Record: {c.known}. Reply said: {c.stated}. Handling: {c.policy}.
                    </p>
                    {c.evidence && <blockquote className="quote">{c.evidence}</blockquote>}
                  </li>
                ))}
              </ul>
            </>
          )}
          {ex.dropped.length > 0 && (
            <>
              <h4>Proposed but not recorded</h4>
              <ul className="cards">
                {ex.dropped.map((d, i) => (
                  <li key={i} className="card">
                    <p className="card-meta">{d.reason}</p>
                    <pre>{JSON.stringify(d.item, null, 1)}</pre>
                  </li>
                ))}
              </ul>
            </>
          )}
          <details className="fold">
            <summary>Raw extractor output</summary>
            <pre>{ex.raw || "(empty)"}</pre>
          </details>
        </>
      )}
    </div>
  );
}
