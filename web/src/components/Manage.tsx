import { useCallback, useEffect, useRef, useState } from "react";
import type { BinnedWorld, SessionBundle, Template, WorldBundle, WorldOverview } from "../../../src/shared/types.ts";
import { originLine, worldTree } from "../../../src/shared/tree.ts";
import { api, errorText } from "../api.ts";
import { FilePasswordDialog, PrivacyPanel } from "./Shelf.tsx";

interface Props {
  /** The world whose sessions are listed. Null lists the worlds. */
  worldId: string | null;
  templates: Template[];
  currentWorldId: string;
  currentSessionId: string;
  /** Something was imported, reset, renamed or deleted, so what the rest of the app holds may be out of date. */
  onChanged: () => void | Promise<void>;
  onOpen: (worldId: string, sessionId?: string) => void;
  onNewWorld: () => void;
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "–");
const moment = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "Not played yet";
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const SAVED = "A save is made first, so this can be taken back from the Saves tab.";

async function readJson<T>(file: File): Promise<T> {
  try {
    return JSON.parse(await file.text()) as T;
  } catch {
    throw new Error(`"${file.name}" is not a JSON file.`);
  }
}

/** The pages behind "Manage" in the World and Session menus: every world, and every session of one world. */
export function Manage({ worldId, templates, currentWorldId, currentSessionId, onChanged, onOpen, onNewWorld }: Props) {
  const [worlds, setWorlds] = useState<WorldOverview[] | null>(null);
  const [bin, setBin] = useState<{ worlds: BinnedWorld[]; days: number }>({ worlds: [], days: 30 });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  /** A sealed file waiting for its password: a world to export, or a file to open. */
  const [sealed, setSealed] = useState<{ mode: "export"; worldId: string } | { mode: "import"; file: File } | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, binned] = await Promise.all([api.overview(), api.bin()]);
      setWorlds(list);
      setBin(binned);
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  useEffect(() => void load(), [load]);
  useEffect(() => {
    setError("");
    setNotice("");
  }, [worldId]);

  /** Runs one action, then reloads the list and tells the app. */
  const act = async (done: string | (() => string), fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
      setNotice(typeof done === "string" ? done : done());
      await Promise.all([load(), onChanged()]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const picker = (label: string, onFile: (file: File) => void, accept = ".json,.loomx,application/json") => (
    <>
      <input
        ref={fileInput}
        type="file"
        accept={accept}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onFile(file);
        }}
      />
      <button type="button" className="btn" disabled={busy} onClick={() => fileInput.current?.click()}>
        {label}
      </button>
    </>
  );

  const messages = (
    <>
      {error && (
        <p className="banner-inline" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="notice-inline" role="status">
          {notice}
        </p>
      )}
    </>
  );

  if (!worlds) {
    return (
      <section className="manage">
        {messages}
        {!error && <p className="muted">Loading</p>}
      </section>
    );
  }

  if (worldId === null) {
    const templateName = (id: string) => templates.find((t) => t.id === id)?.name ?? id;
    return (
      <section className="manage" aria-labelledby="manage-title">
        <nav className="crumbs" aria-label="Where you are">
          <a href="#">Story</a>
          <span aria-hidden="true">/</span>
          <span>Worlds</span>
        </nav>
        <header className="manage-head">
          <h2 id="manage-title">Worlds</h2>
          <div className="manage-actions">
            {picker("Import a world or template", (file) => {
              if (/\.loomx$/i.test(file.name)) return setSealed({ mode: "import", file });
              // A template file makes a new, empty world set up the same way; a world file brings its whole story.
              let made = "";
              void act(
                () => (made ? `Made the new world "${made}" from the template "${file.name}". It has no entries yet.` : `Imported "${file.name}".`),
                async () => {
                  const read = await readJson<WorldBundle | { format: "loom-scribe-template" }>(file);
                  if (read?.format === "loom-scribe-template") made = (await api.worldFromTemplate(read)).world.name;
                  else await api.importWorld(read as WorldBundle);
                },
              );
            })}
            <button type="button" className="btn btn-primary" disabled={busy} onClick={onNewWorld}>
              New world
            </button>
          </div>
        </header>
        {messages}
        <div className="manage-scroll">
          <table className="manage-table">
            <thead>
              <tr>
                <th scope="col">World</th>
                <th scope="col" className="col-wide">
                  Tracks
                </th>
                <th scope="col" className="num">
                  Sessions
                </th>
                <th scope="col" className="num col-wide">
                  Messages
                </th>
                <th scope="col" className="col-wide">
                  Last played
                </th>
                <th scope="col" className="col-wide">
                  Created
                </th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {worldTree(worlds.map((w) => ({ ...w, id: w.world.id, createdAt: w.world.createdAt, origin: w.world.origin }))).map(({ world: { world, sessions }, depth }) => {
                const parent = world.origin ? worlds.find((w) => w.world.id === world.origin!.worldId)?.world : undefined;
                const total = sessions.reduce((n, s) => n + s.messages, 0);
                const last = sessions.map((s) => s.lastAt).filter((x): x is string => x !== null).sort().at(-1) ?? null;
                return (
                  <tr key={world.id}>
                    <th scope="row" style={depth > 0 ? { paddingLeft: `${12 + Math.min(depth, 6) * 18}px` } : undefined}>
                      {depth > 0 && (
                        <span className="branch-mark" aria-hidden="true">
                          &#8627;{" "}
                        </span>
                      )}
                      <button type="button" className="link-btn name-btn" onClick={() => onOpen(world.id)}>
                        {world.name}
                      </button>
                      {world.id === currentWorldId && <span className="tag">open</span>}
                      {world.origin && <span className="branch-note">{originLine(world.origin, parent?.name)}</span>}
                    </th>
                    <td className="col-wide muted">{templateName(world.templateId)}</td>
                    <td className="num">
                      <a href={`#/manage/${world.id}`} title={`Manage the sessions of ${world.name}`} aria-label={`${count(sessions.length, "session")} in ${world.name}: manage them`}>
                        {sessions.length}
                      </a>
                    </td>
                    <td className="num col-wide">{total}</td>
                    <td className="col-wide muted">{moment(last)}</td>
                    <td className="col-wide muted">{day(world.createdAt)}</td>
                    <td className="row-actions">
                      <button type="button" className="link-btn" onClick={() => onOpen(world.id)}>
                        Open
                      </button>
                      {world.private ? (
                        <button type="button" className="link-btn" onClick={() => setSealed({ mode: "export", worldId: world.id })}>
                          Export sealed
                        </button>
                      ) : (
                        <>
                          <a className="link-btn" href={api.exportUrl(world.id)} download>
                            Export
                          </a>
                          <a className="link-btn" href={api.templateUrl(world.id)} download title="The world's kinds of entry, writing style and settings, with none of its story. Safe to share.">
                            Template
                          </a>
                        </>
                      )}
                      <button
                        type="button"
                        className="link-btn"
                        disabled={busy}
                        onClick={() => {
                          if (!window.confirm(`Start "${world.name}" over?\n\nThis removes ${count(sessions.length, "session")} and ${count(total, "message")}, and puts the record back to how the world was set up. ${SAVED}`)) return;
                          void act(`"${world.name}" was reset.`, () => api.resetWorld(world.id));
                        }}
                      >
                        Reset
                      </button>
                      <button
                        type="button"
                        className="link-btn danger"
                        disabled={busy}
                        onClick={() => {
                          if (!window.confirm(`Delete "${world.name}" with all its sessions, saves and history?\n\nIt goes to the bin at the foot of this page and can be put back from there for ${bin.days} days.`)) return;
                          void act(`"${world.name}" is in the bin. It can be put back from there for ${bin.days} days.`, () => api.deleteWorld(world.id));
                        }}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="field-hint">
          The number under Sessions opens that world's sessions. Reset starts a world's story over and keeps the world itself: its characters, places and settings as you set them up. An export contains the
          whole story, so keep it somewhere private.
        </p>
        {sealed && (
          <FilePasswordDialog
            mode={sealed.mode}
            onClose={() => setSealed(null)}
            onPassword={async (password) => {
              if (sealed.mode === "export") await api.exportSealed(sealed.worldId, password);
              else {
                const made = await api.importSealed(sealed.file, password);
                setNotice(`Opened "${made.world.name}" as a private world.`);
                await load();
                await onChanged();
              }
            }}
          />
        )}
        {bin.worlds.length > 0 && (
          <section className="bin" aria-labelledby="bin-title">
            <h3 id="bin-title">Bin</h3>
            <p className="field-hint">Deleted worlds wait here for {bin.days} days with everything in them, then they are removed for good.</p>
            <div className="manage-scroll">
              <table className="manage-table">
                <thead>
                  <tr>
                    <th scope="col">World</th>
                    <th scope="col">Sessions</th>
                    <th scope="col">Messages</th>
                    <th scope="col">Deleted</th>
                    <th scope="col">Removed for good in</th>
                    <th scope="col">
                      <span className="visually-hidden">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {bin.worlds.map((b) => (
                    <tr key={b.world.id}>
                      <th scope="row">{b.world.name}</th>
                      <td>{b.sessions}</td>
                      <td>{b.messages}</td>
                      <td>{day(b.deletedAt)}</td>
                      <td>{count(b.daysLeft, "day")}</td>
                      <td className="row-actions">
                        <button type="button" className="link-btn" disabled={busy} onClick={() => void act(`"${b.world.name}" is back.`, () => api.restoreWorld(b.world.id))}>
                          Put back
                        </button>
                        <button
                          type="button"
                          className="link-btn danger"
                          disabled={busy}
                          onClick={() => {
                            if (!window.confirm(`Remove "${b.world.name}" for good, with ${count(b.sessions, "session")} and ${count(b.messages, "message")}?\n\nThis cannot be undone.`)) return;
                            void act(`"${b.world.name}" was removed for good.`, () => api.purgeWorld(b.world.id));
                          }}
                        >
                          Remove for good
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </section>
    );
  }

  const entry = worlds.find((w) => w.world.id === worldId);
  if (!entry) {
    return (
      <section className="manage">
        <nav className="crumbs" aria-label="Where you are">
          <a href="#">Story</a>
          <span aria-hidden="true">/</span>
          <a href="#/manage">Worlds</a>
        </nav>
        {messages}
        <p className="muted">That world no longer exists.</p>
      </section>
    );
  }
  const { world, sessions } = entry;
  return (
    <section className="manage" aria-labelledby="manage-title">
      <nav className="crumbs" aria-label="Where you are">
        <a href="#">Story</a>
        <span aria-hidden="true">/</span>
        <a href="#/manage">Worlds</a>
        <span aria-hidden="true">/</span>
        <span>{world.name}</span>
      </nav>
      <header className="manage-head">
        <h2 id="manage-title">
          Sessions in {world.name}
          {world.private && <span className="tag-private">Private</span>}
        </h2>
        <div className="manage-actions">
          {picker(
            "Import a session or chat",
            (file) => {
              // A SillyTavern chat is a .jsonl file: one message to a line. Anything else is a session file from here.
              let notes: string[] = [];
              void act(
                () => [`Imported "${file.name}" as a new session.`, ...notes].join(" "),
                async () => {
                  if (/\.jsonl$/i.test(file.name)) notes = (await api.importChat(world.id, file)).notes;
                  else await api.importSession(world.id, await readJson<SessionBundle>(file));
                },
              );
            },
            ".json,.jsonl,application/json",
          )}
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void act("A new session was added.", () => api.createSession(world.id))}>
            New session
          </button>
        </div>
      </header>
      <PrivacyPanel
        worldId={world.id}
        isPrivate={!!world.private}
        onChanged={() => {
          void load();
          void onChanged();
        }}
      />
      {messages}
      {sessions.length === 0 ? (
        <p className="muted">This world has no sessions. One is started when you open it.</p>
      ) : (
        <div className="manage-scroll">
          <table className="manage-table">
            <thead>
              <tr>
                <th scope="col">Session</th>
                <th scope="col" className="num">
                  Messages
                </th>
                <th scope="col" className="col-wide">
                  Last played
                </th>
                <th scope="col" className="col-wide">
                  Created
                </th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sessions.map(({ session, messages: n, lastAt }) => (
                <tr key={session.id}>
                  <th scope="row">
                    <button type="button" className="link-btn name-btn" onClick={() => onOpen(world.id, session.id)}>
                      {session.title}
                    </button>
                    {session.id === currentSessionId && <span className="tag">open</span>}
                  </th>
                  <td className="num">{n}</td>
                  <td className="col-wide muted">{moment(lastAt)}</td>
                  <td className="col-wide muted">{day(session.createdAt)}</td>
                  <td className="row-actions">
                    <button type="button" className="link-btn" onClick={() => onOpen(world.id, session.id)}>
                      Open
                    </button>
                    <button
                      type="button"
                      className="link-btn"
                      disabled={busy}
                      onClick={() => {
                        const title = window.prompt("Name this session", session.title)?.trim();
                        if (!title || title === session.title) return;
                        void act(`Renamed to "${title}".`, () => api.patchSession(session.id, { title }));
                      }}
                    >
                      Rename
                    </button>
                    <a className="link-btn" href={api.sessionExportUrl(session.id)} download>
                      Export
                    </a>
                    <a className="link-btn" href={api.sessionStoryUrl(session.id)} download title="A Markdown file of the story, to read or share">
                      Save as story
                    </a>
                    <button
                      type="button"
                      className="link-btn"
                      disabled={busy}
                      onClick={() => {
                        if (!window.confirm(`Empty "${session.title}"?\n\nThis removes ${count(n, "message")} and takes back anything the story changed in the record. ${SAVED}`)) return;
                        void act(`"${session.title}" was reset.`, () => api.resetSession(session.id));
                      }}
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      className="link-btn danger"
                      disabled={busy}
                      onClick={() => {
                        if (!window.confirm(`Delete "${session.title}"?\n\nThis removes the session with ${count(n, "message")} and takes back anything the story changed in the record. ${SAVED}`)) return;
                        void act(`"${session.title}" was deleted.`, () => api.deleteSession(session.id));
                      }}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="field-hint">
        A session export holds the story's text only: its messages, name and running summary. Imported into a world, it becomes a new session there and does not touch that world's record.
      </p>
    </section>
  );
}
