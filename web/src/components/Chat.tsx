import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { Message, Opening } from "../../../src/shared/types.ts";
import { ContextMeter } from "./ContextMeter.tsx";
import { EventChips } from "./EventChips.tsx";
import type { OnEventAction } from "./EventChips.tsx";
import type { TurnOptions } from "../api.ts";

export interface StreamState {
  text: string;
  status: string;
  /** Message being rewritten after it conflicted with the record. */
  revisingId: string | null;
}

interface Props {
  messages: Message[];
  stream: StreamState | null;
  debugOn: boolean;
  playerName: string | null;
  /** The characters who could be asked to answer, those in the scene first. */
  cast: { id: string; name: string; here: boolean; portrait?: string }[];
  blocked: string | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onSend: (text: string, options?: TurnOptions) => void;
  onStop: () => void;
  onRegenerate: (options?: TurnOptions) => void;
  onContinue: (options?: TurnOptions) => void;
  /** Asks the model for ideas for the player's next move. */
  onSuggest: () => Promise<string[]>;
  onDeleteLast: () => void;
  /** First passages this world offers an empty session. */
  openings: Opening[];
  onOpening: (index: number) => void;
  onRemoveOpening: (index: number) => void;
  /** Rewrite a message where it stands. Resolves to false when it could not be saved. */
  onEdit: (id: string, content: string, isReply: boolean) => Promise<boolean>;
  /** Show another version of the newest reply, counted from 0. */
  onVersion: (index: number) => void;
  onOpeningVersion: (index: number) => void;
  onReadAgain: () => void;
  onEventAction: OnEventAction;
  /** The world's context length and reply room, for the meter under the message box. */
  context?: { contextLength: number; replyReserve: number };
  /** The session's running summary of messages the model no longer sees in full. */
  summary: string;
  /** How many messages the summary stands in for, when known. */
  summaryCount: number | null;
  /** A message to scroll to and mark; the number makes asking for the same one twice count. */
  jumpTo?: { id: string; n: number } | null;
  onJumped?: () => void;
  onSaveSummary: (text: string) => Promise<boolean>;
}

function StorySoFar({ summary, count, disabled, onSave }: { summary: string; count: number | null; disabled: boolean; onSave: (text: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(summary);
  const [saving, setSaving] = useState(false);
  const toggle = useRef<HTMLElement>(null);

  useEffect(() => setDraft(summary), [summary]);

  const close = () => {
    setDraft(summary);
    setOpen(false);
    toggle.current?.focus();
  };

  return (
    <details className="story-so-far" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary ref={toggle}>
        Story so far
        {count !== null && (
          <span className="muted">
            {" "}
            &middot; stands in for {count} earlier {count === 1 ? "message" : "messages"}
          </span>
        )}
      </summary>
      <label className="field">
        <span className="field-label">Summary</span>
        <textarea rows={8} value={draft} onChange={(e) => setDraft(e.target.value)} />
        <span className="field-hint">Sent to the model in place of the older messages.</span>
      </label>
      <div className="editor-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={disabled || saving || !draft.trim() || draft === summary}
          onClick={async () => {
            setSaving(true);
            const ok = await onSave(draft);
            setSaving(false);
            if (ok) close();
          }}
        >
          {saving ? "Saving" : "Save"}
        </button>
        <button type="button" className="btn btn-quiet" disabled={saving} onClick={close}>
          Cancel
        </button>
      </div>
    </details>
  );
}

/**
 * A reply whose reading failed or was given up, or one the server never got to read: it answers a message of the
 * player's and yet has no record of its turn.
 */
const unread = (m: Message, all: Message[]) => Boolean(m.debug?.extraction?.error) || (!m.debug && all[all.indexOf(m) - 1]?.role === "user");

const ROLL_LABEL = { disaster: "the worst outcome", failure: "a failure", partial: "a partial success", success: "a success", triumph: "the best outcome" } as const;

export function Chat(props: Props) {
  const { messages, stream, debugOn, playerName, blocked } = props;
  const [draft, setDraft] = useState("");
  // Ideas for the next move, asked for by the player. They belong to one moment of the story and go when it moves on.
  const [ideas, setIdeas] = useState<string[] | "asking" | { failed: string } | null>(null);
  const newestId = messages.at(-1)?.id;
  // The newest reply that recorded how its context was filled: imported and edited-in replies have no such record.
  const lastDebug = messages.findLast((m) => m.role === "assistant" && m.debug?.systemTokens !== undefined)?.debug;
  useEffect(() => setIdeas(null), [newestId]);
  const suggest = async () => {
    setIdeas("asking");
    try {
      setIdeas(await props.onSuggest());
    } catch (err) {
      setIdeas({ failed: err instanceof Error ? err.message : String(err) });
    }
  };
  // A direction is for one reply: it leaves with the next Send or Regenerate, whichever comes first.
  const [directing, setDirecting] = useState(false);
  const [direction, setDirection] = useState("");
  const [speaker, setSpeaker] = useState("");
  // A die for the next message only. Regenerate keeps the roll the reply already had, so it is not offered there.
  const [rolling, setRolling] = useState(false);
  const takeOptions = (withRoll = false): TurnOptions | undefined => {
    const text = direction.trim();
    const who = props.cast.some((c) => c.id === speaker) ? speaker : "";
    const roll = withRoll && rolling;
    setDirection("");
    setSpeaker("");
    setDirecting(false);
    if (withRoll) setRolling(false);
    return text || who || roll ? { ...(text ? { direction: text } : {}), ...(who ? { speaker: who } : {}), ...(roll ? { roll: true as const } : {}) } : undefined;
  };
  const steered = direction.trim() !== "" || speaker !== "";
  const [unfolded, setUnfolded] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const saveEdit = async (m: Message) => {
    if (!editing) return;
    setSavingEdit(true);
    const ok = await props.onEdit(m.id, editing.text, m.role === "assistant");
    setSavingEdit(false);
    if (ok) setEditing(null);
  };
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const input = useRef<HTMLTextAreaElement>(null);
  const busy = stream !== null;
  const last = messages.at(-1);

  // Follow new text only while the reader is already at the bottom, so scrolling back to reread is not interrupted.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [messages, stream]);

  // A message asked for from a search: brought to the middle and marked for a moment. It waits for the message to
  // be on the page, since its session may still be loading.
  const jumped = useRef(0);
  useEffect(() => {
    const jump = props.jumpTo;
    if (!jump || jump.n === jumped.current) return;
    const el = document.getElementById(`msg-${jump.id}`);
    if (!el) return;
    jumped.current = jump.n;
    pinned.current = false;
    el.scrollIntoView({ block: "center" });
    el.classList.add("msg-found");
    setTimeout(() => el.classList.remove("msg-found"), 2400);
    // Told it is done, so that coming back to this session later does not jump again.
    props.onJumped?.();
  }, [props.jumpTo, messages]);

  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    // scrollHeight leaves out the border, which would otherwise leave a sliver to scroll.
    el.style.height = `${Math.min(el.scrollHeight + el.offsetHeight - el.clientHeight, 240)}px`;
  }, [draft]);

  const send = () => {
    const text = draft.trim();
    if (!text || busy || blocked) return;
    pinned.current = true;
    setDraft("");
    props.onSend(text, takeOptions(true));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  const showStreamBubble = busy && !stream.revisingId && (stream.text !== "" || last?.role === "user" || !last);

  return (
    <section className="chat" aria-label="Story">
      <div
        className="chat-scroll"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <div className="chat-inner">
          {props.cast.some((c) => c.here && c.portrait) && (
            // Who is in the scene with the player, shown only when somebody there has a picture.
            <ul className="scene-strip" aria-label="In the scene">
              {props.cast
                .filter((c) => c.here)
                .map((c) => (
                  <li key={c.id}>
                    {c.portrait ? <img className="avatar" src={c.portrait} alt="" /> : <span className="avatar avatar-blank" aria-hidden="true">{c.name.slice(0, 1)}</span>}
                    {c.name}
                  </li>
                ))}
            </ul>
          )}
          {props.summary && <StorySoFar summary={props.summary} count={props.summaryCount} disabled={busy} onSave={props.onSaveSummary} />}
          {messages.length === 0 && !busy && (
            <p className="chat-empty">
              The page is blank. Write {playerName ? `what ${playerName} does or says` : "the opening move"} and the narrator will take it from there
              {props.openings.length > 0 ? ", or start from an opening below." : "."}
            </p>
          )}
          {messages.length === 0 && !busy && props.openings.length > 0 && (
            <ul className="openings" aria-label="Openings">
              {props.openings.map((o, i) => {
                const long = o.text.length > 360;
                const shown = long && unfolded !== i ? `${o.text.slice(0, 320).trimEnd()}…` : o.text;
                return (
                  <li key={i} className="opening">
                    <header className="opening-head">
                      <span className="opening-from">{o.from || "Opening"}</span>
                      <span className="opening-count">
                        {i + 1} of {props.openings.length}
                      </span>
                    </header>
                    <div className="opening-text">{shown}</div>
                    <div className="opening-actions">
                      <button type="button" className="btn btn-primary" onClick={() => props.onOpening(i)}>
                        Start here
                      </button>
                      {long && (
                        <button type="button" className="link-btn" onClick={() => setUnfolded(unfolded === i ? null : i)}>
                          {unfolded === i ? "Show less" : "Read all of it"}
                        </button>
                      )}
                      <button type="button" className="link-btn danger" onClick={() => props.onRemoveOpening(i)}>
                        Remove
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {messages.map((m) => {
            const revising = busy && stream.revisingId === m.id;
            const isLast = m.id === last?.id;
            return (
              <article
                key={m.id}
                id={`msg-${m.id}`}
                className={`msg msg-${m.role}${revising ? " msg-revising" : ""}${debugOn && props.selectedId === m.id ? " msg-selected" : ""}`}
              >
                <header className="msg-head">
                  <span className="msg-who">{m.role === "user" ? (playerName ?? "You") : "Narrator"}</span>
                  {debugOn && m.role === "assistant" && m.debug && (
                    <button type="button" className="link-btn" onClick={() => props.onSelect(m.id)}>
                      Inspect
                    </button>
                  )}
                  {!busy && editing?.id !== m.id && (
                    <button type="button" className="link-btn msg-edit" onClick={() => setEditing({ id: m.id, text: m.content })}>
                      Edit
                    </button>
                  )}
                </header>
                {revising && <p className="msg-note">Revising: conflicted with the record</p>}
                {m.id === messages[0]?.id && !isLast && m.role === "assistant" && m.versions?.length === 2 && (
                  <p className="msg-note">
                    {m.version === 1 ? "Reworded to match this world's style, so the narrator follows it." : "Shown as it was written."}{" "}
                    <button type="button" className="link-btn" onClick={() => props.onOpeningVersion(m.version === 1 ? 0 : 1)} disabled={busy}>
                      {m.version === 1 ? "Show it as written" : "Show it reworded"}
                    </button>
                  </p>
                )}
                {m.role === "assistant" && m.debug?.roll && !revising && (
                  <p className="msg-asked">
                    The die came up {m.debug.roll.value} of {m.debug.roll.of}: {ROLL_LABEL[m.debug.roll.outcome]}.
                  </p>
                )}
                {m.role === "assistant" && (m.debug?.direction || m.debug?.speaker) && !revising && (
                  <p className="msg-asked">You asked: {[m.debug.speaker ? `${m.debug.speaker} to answer.` : "", m.debug.direction ?? ""].filter(Boolean).join(" ")}</p>
                )}
                {editing?.id === m.id ? (
                  <div className="msg-editor">
                    <textarea
                      aria-label={m.role === "user" ? "Your message" : "The narrator's reply"}
                      rows={Math.min(18, Math.max(3, Math.ceil(editing.text.length / 70)))}
                      value={editing.text}
                      autoFocus
                      disabled={savingEdit}
                      onChange={(e) => setEditing({ id: m.id, text: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setEditing(null);
                      }}
                    />
                    <p className="field-hint">
                      {m.role === "user"
                        ? "Only your words change. The reply that followed was written to the old ones and stays as it is."
                        : isLast
                          ? "The reply is read for changes again, and what it had changed before is withdrawn."
                          : "The story has gone on since this reply. What it changed in the record stays: use Undo on its chips for anything the new wording no longer says. Anything new that is read from it waits in Review."}
                    </p>
                    <div className="editor-actions">
                      <button type="button" className="btn btn-primary" disabled={savingEdit || !editing.text.trim() || editing.text.trim() === m.content} onClick={() => void saveEdit(m)}>
                        {savingEdit ? "Saving" : "Save"}
                      </button>
                      <button type="button" className="btn btn-quiet" disabled={savingEdit} onClick={() => setEditing(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="msg-body">{revising && stream.text ? stream.text : m.content}</div>
                )}
                {m.role === "assistant" && !revising && (
                  <EventChips events={m.events} showRejected={debugOn} onAction={props.onEventAction} disabled={busy} />
                )}
                {isLast && busy && stream.status && !showStreamBubble && <p className="msg-status">{stream.status}</p>}
                {isLast && !busy && m.role === "assistant" && unread(m, messages) && (
                  <p className="msg-unread">
                    {m.debug?.extraction?.error ? `This reply was not read for changes: ${m.debug.extraction.error.replace(/\.$/, "")}.` : "This reply was not read for changes."}{" "}
                    <button type="button" className="link-btn" onClick={props.onReadAgain}>
                      Read it again
                    </button>
                  </p>
                )}
                {isLast && !busy && (
                  <footer className="msg-actions">
                    {m.role === "assistant" && (
                      <button type="button" className="link-btn" onClick={() => props.onContinue(takeOptions())} disabled={blocked !== null} title="The narrator carries the scene on without a message from you">
                        {steered ? "Continue as directed" : "Continue"}
                      </button>
                    )}
                    <button type="button" className="link-btn" onClick={() => props.onRegenerate(takeOptions())} disabled={blocked !== null}>
                      {m.role !== "assistant" ? "Generate reply" : steered ? "Regenerate as directed" : "Regenerate"}
                    </button>
                    <button type="button" className="link-btn" onClick={props.onDeleteLast}>
                      Delete last message
                    </button>
                    {m.role === "assistant" && m.versions && m.versions.length > 1 && (
                      <span className="versions">
                        <button type="button" className="link-btn" aria-label="Earlier version" disabled={(m.version ?? 0) === 0} onClick={() => props.onVersion((m.version ?? 0) - 1)}>
                          ‹
                        </button>
                        <span>
                          Version {(m.version ?? 0) + 1} of {m.versions.length}
                        </span>
                        <button
                          type="button"
                          className="link-btn"
                          aria-label="Later version"
                          disabled={(m.version ?? 0) >= m.versions.length - 1}
                          onClick={() => props.onVersion((m.version ?? 0) + 1)}
                        >
                          ›
                        </button>
                      </span>
                    )}
                  </footer>
                )}
              </article>
            );
          })}
          {showStreamBubble && (
            <article className="msg msg-assistant msg-streaming" aria-live="polite">
              <header className="msg-head">
                <span className="msg-who">Narrator</span>
              </header>
              <div className="msg-body">
                {stream.text}
                <span className="caret" aria-hidden="true" />
              </div>
              <p className="msg-status">{stream.status || (stream.text ? "" : "Waiting for the model")}</p>
            </article>
          )}
        </div>
      </div>

      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {blocked && <p className="composer-note">{blocked}</p>}
        <div className="composer-row">
          <textarea
            ref={input}
            value={draft}
            rows={1}
            placeholder={playerName ? `What does ${playerName} do?` : "What happens next?"}
            aria-label="Your message"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
          />
          {busy ? (
            <button type="button" className="btn btn-stop" onClick={props.onStop}>
              Stop
            </button>
          ) : (
            <button type="submit" className="btn btn-primary" disabled={!draft.trim() || blocked !== null}>
              Send
            </button>
          )}
        </div>
        {directing && (
          <div className="direction">
            <span className="field-label">For the next reply only</span>
            {props.cast.length > 0 && (
              <select aria-label="Who answers" value={speaker} onChange={(e) => setSpeaker(e.target.value)}>
                <option value="">Whoever the narrator picks answers</option>
                {props.cast.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} answers{c.here ? "" : " (not in the scene)"}
                  </option>
                ))}
              </select>
            )}
            <input
              aria-label="Direction for the next reply"
              type="text"
              value={direction}
              maxLength={400}
              autoFocus
              placeholder="Make her angrier. Bring the pilot in. Keep it to one paragraph."
              onChange={(e) => setDirection(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setDirection("");
                  setSpeaker("");
                  setDirecting(false);
                  input.current?.focus();
                }
              }}
            />
            <span className="field-hint">A word to the narrator, not part of the story. It goes with your next message, or with Regenerate, and is then forgotten.</span>
          </div>
        )}
        {ideas && (
          <div className="ideas" aria-live="polite">
            {ideas === "asking" && <p className="field-hint">Thinking of a few moves…</p>}
            {typeof ideas === "object" && "failed" in ideas && <p className="field-hint">{ideas.failed}</p>}
            {Array.isArray(ideas) && (
              <>
                <span className="field-label">A few moves. Pick one to edit and send, or ignore them.</span>
                <ul>
                  {ideas.map((idea) => (
                    <li key={idea}>
                      <button
                        type="button"
                        className="idea"
                        onClick={() => {
                          setDraft(idea);
                          setIdeas(null);
                          input.current?.focus();
                        }}
                      >
                        {idea}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
        <p className="composer-hint">
          Enter sends. Shift+Enter starts a new line.{" "}
          {!busy && messages.at(-1)?.role === "assistant" && blocked === null && ideas !== "asking" && (
            <>
              <button type="button" className="link-btn" onClick={() => void suggest()}>
                Suggest a move
              </button>{" "}
            </>
          )}
          {!directing && (
            <button type="button" className="link-btn" onClick={() => setDirecting(true)}>
              Direct the next reply
            </button>
          )}{" "}
          <button type="button" className="link-btn" aria-pressed={rolling} onClick={() => setRolling((r) => !r)} title="A twenty-sided die decides how your next move turns out, and the narrator is held to it">
            {rolling ? "A die will be rolled for this move. Don't roll" : "Roll for it"}
          </button>
        </p>
        {props.context && lastDebug && <ContextMeter debug={lastDebug} contextLength={props.context.contextLength} replyReserve={props.context.replyReserve} summarised={props.summary.trim() !== ""} />}
      </form>
    </section>
  );
}
