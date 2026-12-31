import { useEffect, useRef, useState } from "react";
import type { Checkpoint, Message, World, WorldEvent } from "../../../src/shared/types.ts";
import { originLine } from "../../../src/shared/tree.ts";
import { api, errorText } from "../api.ts";
import type { WorldView } from "../api.ts";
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

export function CheckpointsPanel({
  worldId,
  worlds,
  onOpenWorld,
  onLoaded,
  onBranched,
  disabled,
}: {
  worldId: string;
  /** Every world, to show where this one came from and what was branched from it. */
  worlds: World[];
  onOpenWorld: (id: string) => void;
  /** Refetches the world and the open session after a load replaced them. */
  onLoaded: () => Promise<void>;
  /** Opens the new world a branch made. */
  onBranched: (view: WorldView) => void;
  disabled: boolean;
}) {
  const [list, setList] = useState<Checkpoint[] | null>(null);
  const origin = worlds.find((w) => w.id === worldId)?.origin;
  const parent = origin ? worlds.find((w) => w.id === origin.worldId) : undefined;
  const branches = worlds.filter((w) => w.origin?.worldId === worldId && w.id !== worldId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const [name, setName] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const focusAfter = useRef<string | null>(null);

  useEffect(() => {
    let stale = false;
    setList(null);
    setConfirmId(null);
    api
      .checkpoints(worldId)
      .then((next) => !stale && setList(next))
      .catch((err) => !stale && setError(errorText(err)));
    return () => {
      stale = true;
    };
  }, [worldId]);

  // Buttons that held focus disappear when a row changes, so focus is placed again after the render.
  useEffect(() => {
    const id = focusAfter.current;
    focusAfter.current = null;
    if (id) document.getElementById(id)?.focus();
  });

  const run = async (fn: () => Promise<void>) => {
    setWorking(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setWorking(false);
    }
  };

  const save = () =>
    run(async () => {
      const saved = await api.saveCheckpoint(worldId, name.trim());
      setList((l) => [saved, ...(l ?? [])]);
      setName("");
      setNotice(`Saved "${saved.name}".`);
    });

  const load = (c: Checkpoint) =>
    run(async () => {
      await api.loadCheckpoint(c.id);
      setConfirmId(null);
      await onLoaded();
      setList(await api.checkpoints(worldId));
      setNotice(`Loaded "${c.name}". The state you left is saved as an automatic checkpoint.`);
      focusAfter.current = "checkpoint-notice";
    });

  // A branch is a new world: this one is left as it is, and the new one opens.
  const branch = (c?: Checkpoint) =>
    run(async () => {
      onBranched(c ? await api.branchCheckpoint(c.id) : await api.branchWorld(worldId));
    });

  const remove = (c: Checkpoint) =>
    run(async () => {
      setList(await api.deleteCheckpoint(c.id));
      focusAfter.current = "checkpoint-name";
    });

  const off = disabled || working;

  return (
    <div>
      <form
        className="pad"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="field-label" htmlFor="checkpoint-name">
          Checkpoint name
        </label>
        <div className="row">
          <input id="checkpoint-name" type="text" value={name} placeholder="Optional" onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn" disabled={off}>
            Save checkpoint
          </button>
        </div>
        <p className="field-hint">Saves the whole world: the record and every session.</p>
        <button type="button" className="chip-btn" disabled={off} onClick={() => void branch()}>
          Branch a new world from here
        </button>
        <p className="field-hint">A branch is a second world that starts as a copy. This one stays as it is, so both can be played on.</p>
        {(origin || branches.length > 0) && (
          <div className="family" aria-label="Branches">
            {origin && (
              <p>
                {originLine(origin, parent?.name)}.{" "}
                {parent && (
                  <button type="button" className="link-btn" onClick={() => onOpenWorld(parent.id)}>
                    Open {parent.name}
                  </button>
                )}
              </p>
            )}
            {branches.length > 0 && (
              <>
                <p className="field-label">Branched from this world</p>
                <ul>
                  {branches.map((b) => (
                    <li key={b.id}>
                      <button type="button" className="link-btn" onClick={() => onOpenWorld(b.id)}>
                        {b.name}
                      </button>
                      <span className="muted"> {b.origin!.from ? `from "${b.origin!.from}"` : "from where it stood"}, {b.origin!.at.slice(0, 10)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
        {error && <p className="banner-inline">{error}</p>}
        {notice && (
          <p className="notice-inline" id="checkpoint-notice" tabIndex={-1} role="status">
            {notice}
          </p>
        )}
      </form>

      {!list && !error && <p className="muted pad">Loading</p>}
      {list && list.length === 0 && <p className="muted pad">No checkpoints yet.</p>}
      {list && list.length > 0 && (
        <ul className="log">
          {list.map((c) => (
            <li key={c.id} className="log-row">
              {confirmId === c.id ? (
                <>
                  <span className="log-summary">Load this and leave where you are? An automatic save is kept.</span>
                  {/* A separate key so these buttons mount fresh and Cancel, not the Load just clicked, takes focus. */}
                  <div className="log-actions" key="confirm">
                    <button type="button" className="chip-btn" disabled={off} onClick={() => void load(c)}>
                      Load
                    </button>
                    <button
                      type="button"
                      className="chip-btn"
                      autoFocus
                      disabled={working}
                      onClick={() => {
                        setConfirmId(null);
                        focusAfter.current = `checkpoint-load-${c.id}`;
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="log-main">
                    <span className="log-summary">
                      {c.name}
                      {c.auto && <span className="tag">auto</span>}
                    </span>
                    <span className="log-meta">
                      {new Date(c.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} &middot; {c.messages}{" "}
                      {c.messages === 1 ? "message" : "messages"}
                    </span>
                  </div>
                  <div className="log-actions" key="row">
                    <button type="button" id={`checkpoint-load-${c.id}`} className="chip-btn" disabled={off} onClick={() => setConfirmId(c.id)}>
                      Load
                    </button>
                    <button
                      type="button"
                      className="chip-btn"
                      disabled={off}
                      aria-label={`Branch a new world from ${c.name}`}
                      title="Start a second world from this save. This world stays as it is."
                      onClick={() => void branch(c)}
                    >
                      Branch
                    </button>
                    <button type="button" className="chip-btn" disabled={off} aria-label={`Delete ${c.name}`} onClick={() => void remove(c)}>
                      Delete
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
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
        {debug.model && (
          <>
            <dt>Written by</dt>
            <dd>{debug.model}</dd>
          </>
        )}
        <dt>World state</dt>
        <dd>{sent} tokens</dd>
        <dt>System prompt</dt>
        <dd>{debug.systemTokens} tokens</dd>
        <dt>History</dt>
        <dd>
          {debug.historyTokens} tokens, {debug.historySent} messages sent, {debug.historyDropped} left out
        </dd>
        {debug.recalled && debug.recalled.length > 0 && (
          <>
            <dt>Recalled</dt>
            <dd>
              {debug.recalled.length} earlier {debug.recalled.length === 1 ? "passage" : "passages"} shown to the narrator again:{" "}
              {debug.recalled.map((p) => `“${p.text.slice(0, 70).trim()}…”${p.by ? ` (by ${p.by === "both" ? "words and meaning" : p.by})` : ""}`).join(" ")}
            </dd>
          </>
        )}
        {debug.speaker && (
          <>
            <dt>Asked to answer</dt>
            <dd>{debug.speaker}</dd>
          </>
        )}
        {debug.direction && (
          <>
            <dt>Direction</dt>
            <dd>{debug.direction}</dd>
          </>
        )}
        {debug.recallNote && (
          <>
            <dt>Recall</dt>
            <dd>{debug.recallNote}</dd>
          </>
        )}
        {debug.nudged && (
          <>
            <dt>Pacing</dt>
            <dd>
              {debug.nudgeKind === "lead"
                ? "Your message held back, so this turn asked the narrator to have another character make the next move."
                : "You had been pressing (three questions in a row, or two of your last three messages came back to something a character is hiding), so this turn asked the narrator to let something give."}
            </dd>
          </>
        )}
        {debug.summarized && (
          <>
            <dt>Summary</dt>
            <dd>
              {debug.summarized.error ??
                `Folded ${debug.summarized.messages} earlier ${debug.summarized.messages === 1 ? "message" : "messages"} into the summary (${Math.round(debug.summarized.ms)} ms)`}
            </dd>
          </>
        )}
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

      {debug.worn && debug.worn.length > 0 && (
        <>
          <h3>Phrases the narrator leans on</h3>
          <p className="card-meta">
            In several of the replies before this one: {debug.worn.map((p) => `“${p}”`).join(", ")}. They are listed for you and not sent to the narrator: naming them made it use them more.
          </p>
        </>
      )}

      {debug.cut && (
        <>
          <h3>Cut from the end</h3>
          <p className="card-meta">Taken off to keep the reply to the point. Turn this off in Settings if you would rather have it all.</p>
          <details className="fold">
            <summary>{debug.cut.split(/\s+/).length} words</summary>
            <pre>{debug.cut}</pre>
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
