import { useEffect, useRef, useState } from "react";
import type { SearchResult } from "../../../src/shared/types.ts";
import { api, errorText } from "../api.ts";

/** A passage with the words that were looked for picked out. */
function Marked({ text, terms }: { text: string; terms: string[] }) {
  if (terms.length === 0) return <>{text}</>;
  const pattern = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return (
    <>
      {text.split(pattern).map((part, i) => (i % 2 === 1 ? <mark key={i}>{part}</mark> : part))}
    </>
  );
}

// The day as the player's own clock has it, as the Manage page shows it; the stored time is UTC.
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const cut = (flag: boolean) => (flag ? <p className="field-hint">Only the newest are shown. Add a word to narrow it down.</p> : null);

export function FindPanel({
  worldId,
  query,
  onQuery,
  onMessage,
  onEntry,
}: {
  worldId: string;
  /** Kept by the page, so the search is still there after a look at another tab. */
  query: string;
  onQuery: (q: string) => void;
  /** Shows a message in the story, opening its session if another is open. */
  onMessage: (sessionId: string, messageId: string) => void;
  /** Opens an entry of the record on the World tab. */
  onEntry: (entityId: string) => void;
}) {
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  // Asked a moment after the typing stops; an answer that arrives after a newer question is dropped.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResult(null);
      setError("");
      setLoading(false);
      return;
    }
    let stale = false;
    setLoading(true);
    const timer = setTimeout(() => {
      api
        .search(worldId, q)
        .then((r) => {
          if (stale) return;
          setResult(r);
          setError("");
        })
        .catch((e) => {
          if (stale) return;
          setResult(null);
          setError(errorText(e));
        })
        .finally(() => {
          if (!stale) setLoading(false);
        });
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [worldId, query]);

  const total = result ? result.messages.length + result.events.length + result.entries.length : 0;

  return (
    <div className="find">
      <form className="pad" role="search" onSubmit={(e) => e.preventDefault()}>
        <label className="field-label" htmlFor="find-input">
          Find in this world
        </label>
        <input id="find-input" ref={input} type="search" value={query} placeholder="A name, a word, or a &quot;phrase in quotes&quot;" onChange={(e) => onQuery(e.target.value)} />
        <p className="field-hint">Looks through every session, the record and the log of changes. Every word must be there.</p>
      </form>
      <div aria-live="polite">
        {error && <p className="banner-inline pad">{error}</p>}
        {loading && !result && <p className="muted pad">Looking</p>}
        {result && total === 0 && !loading && <p className="muted pad">Nothing found for {result.query}.</p>}
      </div>
      {result && result.messages.length > 0 && (
        <section className="find-group" aria-label="In the story">
          <h3>In the story ({result.messages.length}{result.more.messages ? "+" : ""})</h3>
          <ul>
            {result.messages.map((m) => (
              <li key={m.messageId}>
                <button type="button" className="find-hit" onClick={() => onMessage(m.sessionId, m.messageId)}>
                  <span className="find-where">
                    {m.sessionTitle} · {m.role === "user" ? "you" : "narrator"} · {day(m.createdAt)}
                  </span>
                  <span className="find-text">
                    <Marked text={m.text} terms={result.terms} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {cut(result.more.messages)}
        </section>
      )}
      {result && result.entries.length > 0 && (
        <section className="find-group" aria-label="In the record">
          <h3>In the record ({result.entries.length}{result.more.entries ? "+" : ""})</h3>
          <ul>
            {result.entries.map((e) => (
              <li key={e.entityId}>
                <button type="button" className="find-hit" onClick={() => onEntry(e.entityId)}>
                  <span className="find-where">
                    {e.name} · {e.type}
                    {e.field === "Name" ? "" : ` · ${e.field}`}
                  </span>
                  {e.field !== "Name" && (
                    <span className="find-text">
                      <Marked text={e.text} terms={result.terms} />
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          {cut(result.more.entries)}
        </section>
      )}
      {result && result.events.length > 0 && (
        <section className="find-group" aria-label="In the log">
          <h3>In the log ({result.events.length}{result.more.events ? "+" : ""})</h3>
          <ul>
            {result.events.map((e) => {
              const body = (
                <>
                  <span className="find-where">
                    {e.status} · {e.source} · {day(e.createdAt)}
                  </span>
                  <span className="find-text">
                    <Marked text={e.summary} terms={result.terms} />
                  </span>
                  {e.evidence && (
                    <span className="find-text find-quote">
                      <Marked text={e.evidence} terms={result.terms} />
                    </span>
                  )}
                </>
              );
              return (
                <li key={e.eventId}>
                  {e.messageId && e.sessionId ? (
                    <button type="button" className="find-hit" title="Show the reply this came from" onClick={() => onMessage(e.sessionId!, e.messageId!)}>
                      {body}
                    </button>
                  ) : (
                    <div className="find-hit find-still">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
          {cut(result.more.events)}
        </section>
      )}
    </div>
  );
}
