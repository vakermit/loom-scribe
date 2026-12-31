import { useCallback, useEffect, useRef, useState } from "react";
import type { Change, Message, Template, TurnEvent, World, WorldEvent } from "../../src/shared/types.ts";
import type { TurnOptions } from "./api.ts";
import { WorldModelsBar } from "./components/WorldModelsBar.tsx";
import { worldTree } from "../../src/shared/tree.ts";
import { api, errorText, GATE_EVENT, LOCKED_EVENT, portraitUrl, setUnlockToken, type ShelfStatus } from "./api.ts";
import { GateDialog, UnlockDialog } from "./components/Shelf.tsx";
import type { EventAction, SettingsView, WorldPatch, WorldView } from "./api.ts";
import { Chat } from "./components/Chat.tsx";
import type { StreamState } from "./components/Chat.tsx";
import { CreateWorld } from "./components/CreateWorld.tsx";
import { Manage } from "./components/Manage.tsx";
import { SettingsDialog } from "./components/SettingsDialog.tsx";
import { FindPanel } from "./components/FindPanel.tsx";
import { NotesPanel } from "./components/NotesPanel.tsx";
import { TimelinePanel } from "./components/TimelinePanel.tsx";
import { CheckpointsPanel, DebugPanel, LogPanel, ReviewPanel } from "./components/SidePanels.tsx";
import { WorldPanel } from "./components/WorldPanel.tsx";

type Tab = "world" | "review" | "log" | "find" | "notes" | "saves" | "debug";
type Turn = (onEvent: (event: TurnEvent) => void, signal: AbortSignal) => Promise<void>;

const NEW = "__new";
/** A locked private world in the world list: choosing it asks for the password. */
const LOCKED = "__locked:";
const MANAGE = "__manage";

/** The Manage pages live behind the address's hash, so Back and a reload behave as they would on any page. */
type Route = { worldId: string | null } | null;
const readRoute = (): Route => {
  const m = /^#\/manage(?:\/([\w-]+))?$/.exec(window.location.hash);
  return m ? { worldId: m[1] ?? null } : null;
};
const go = (hash: string) => {
  if (hash) window.location.hash = hash;
  else if (window.location.hash) history.pushState(null, "", window.location.pathname + window.location.search), window.dispatchEvent(new HashChangeEvent("hashchange"));
};
const sessionKey = (worldId: string) => `loom.session.${worldId}`;

export function App() {
  const [worlds, setWorlds] = useState<World[] | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [bootError, setBootError] = useState("");
  const [worldId, setWorldId] = useState(() => localStorage.getItem("loom.world") ?? "");
  const [view, setView] = useState<WorldView | null>(null);
  const [sessionId, setSessionId] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [stream, setStream] = useState<StreamState | null>(null);
  const [error, setError] = useState("");
  const [debugOn, setDebugOn] = useState(() => localStorage.getItem("loom.debug") === "1");
  const [tab, setTab] = useState<Tab>("world");
  const [panelOpen, setPanelOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [logKey, setLogKey] = useState(0);
  const [findQuery, setFindQuery] = useState("");
  /** A message the story should scroll to, and an entry the World tab should open; the number makes a repeat count. */
  const [jump, setJump] = useState<{ id: string; n: number } | null>(null);
  // The Log tab's two ways of listing: as it happened in real time, or by the story's own days.
  const [byDay, setByDay] = useState(false);
  const [openEntry, setOpenEntry] = useState<{ id: string; n: number } | null>(null);
  const [acting, setActing] = useState(false);
  const [route, setRoute] = useState<Route>(readRoute);
  const [shelf, setShelf] = useState<ShelfStatus | null>(null);
  /** The unlock dialog is open; with a world to open once unlocked. */
  const [unlocking, setUnlocking] = useState<{ worldId?: string } | null>(null);
  /** Why the gate held back a private world's turn. */
  const [held, setHeld] = useState("");
  const abort = useRef<AbortController | null>(null);
  const lastReplyId = useRef<string | null>(null);
  const busy = stream !== null;

  const boot = useCallback((open?: string) => {
    setBootError("");
    void api.shelf().then(
      (s) => {
        // A server restart locks everything: an unlock this tab kept from before no longer opens anything.
        if (!s.unlocked) setUnlockToken("");
        setShelf(s);
      },
      () => setShelf(null),
    );
    Promise.all([api.worlds(), api.templates(), api.settings()])
      .then(([w, t, s]) => {
        setWorlds(w);
        setTemplates(t);
        setSettings(s);
        setWorldId((prev) => (open && w.some((x) => x.id === open) ? open : w.some((x) => x.id === prev) ? prev : (w[0]?.id ?? "")));
      })
      .catch((err) => setBootError(errorText(err)));
  }, []);

  useEffect(() => boot(), [boot]);

  // A private world answered that it is locked: this tab's unlock ended (locked elsewhere, or left idle).
  useEffect(() => {
    const onLocked = () => {
      setUnlockToken("");
      setUnlocking((u) => u ?? {});
    };
    window.addEventListener(LOCKED_EVENT, onLocked);
    const onGate = (e: Event) => setHeld((e as CustomEvent<string>).detail || "Not sent, because this world is private.");
    window.addEventListener(GATE_EVENT, onGate);
    return () => {
      window.removeEventListener(LOCKED_EVENT, onLocked);
      window.removeEventListener(GATE_EVENT, onGate);
    };
  }, []);

  const lockShelf = async () => {
    try {
      await api.shelfLock();
    } finally {
      setUnlockToken("");
      boot();
    }
  };

  useEffect(() => {
    const onHash = () => setRoute(readRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // A remembered world id may no longer exist, so nothing is fetched until the server has confirmed it.
  const worldKnown = worlds?.some((w) => w.id === worldId) ?? false;

  useEffect(() => {
    setSessionId("");
    setView(null);
    if (!worldId || !worldKnown) return;
    let stale = false;
    localStorage.setItem("loom.world", worldId);
    (async () => {
      try {
        let next = await api.world(worldId);
        const stored = localStorage.getItem(sessionKey(worldId));
        let session = next.sessions.find((s) => s.id === stored) ?? next.sessions.at(-1);
        if (!session && !stale) {
          session = await api.createSession(worldId);
          next = { ...next, sessions: [session] };
        }
        if (stale) return;
        setView(next);
        setSessionId(session?.id ?? "");
      } catch (err) {
        if (!stale) setError(errorText(err));
      }
    })();
    return () => {
      stale = true;
    };
  }, [worldId, worldKnown]);

  useEffect(() => {
    setMessages([]);
    setSelectedId(null);
    if (!sessionId) return;
    let stale = false;
    api
      .session(sessionId)
      .then((s) => {
        if (stale) return;
        setMessages(s.messages);
        localStorage.setItem(sessionKey(s.session.worldId), sessionId);
      })
      .catch((err) => !stale && setError(errorText(err)));
    return () => {
      stale = true;
    };
  }, [sessionId]);

  useEffect(() => {
    localStorage.setItem("loom.debug", debugOn ? "1" : "0");
    if (!debugOn) setTab((t) => (t === "debug" ? "world" : t));
  }, [debugOn]);

  const refresh = useCallback(async () => {
    if (!worldId) return;
    try {
      const [nextView, nextSession] = await Promise.all([api.world(worldId), sessionId ? api.session(sessionId) : null]);
      setView(nextView);
      if (nextSession) setMessages(nextSession.messages);
      setLogKey((k) => k + 1);
    } catch (err) {
      setError(errorText(err));
    }
  }, [worldId, sessionId]);

  const onTurnEvent = (event: TurnEvent) => {
    switch (event.type) {
      case "user":
        setMessages((m) => [...m, event.message]);
        break;
      case "token":
        setStream((s) => s && { ...s, text: s.text + event.text });
        break;
      case "assistant":
        lastReplyId.current = event.message.id;
        setMessages((m) =>
          m.some((x) => x.id === event.message.id)
            ? m.map((x) => (x.id === event.message.id ? { ...x, content: event.message.content } : x))
            : [...m, event.message],
        );
        setStream((s) => s && { text: "", status: "", revisingId: null });
        break;
      case "status":
        setStream((s) => s && { ...s, status: event.text });
        break;
      case "restart":
        setStream((s) => s && { ...s, text: "" });
        break;
      case "opening":
        setMessages((m) => m.map((x) => (x.id === event.message.id ? { ...x, ...event.message } : x)));
        break;
      case "revise":
        setStream((s) => s && { text: "", status: "", revisingId: lastReplyId.current });
        break;
      case "changes":
        setMessages((m) => m.map((x) => (x.id === event.messageId ? { ...x, events: event.events, debug: event.debug } : x)));
        break;
      case "error":
        setError(event.message);
        break;
      case "done":
        break;
    }
  };

  const runTurn = async (turn: Turn) => {
    const controller = new AbortController();
    abort.current = controller;
    lastReplyId.current = null;
    setError("");
    setStream({ text: "", status: "", revisingId: null });
    try {
      await turn(onTurnEvent, controller.signal);
    } catch (err) {
      // After Stop, the server needs a moment to save the partial reply before it can be read back.
      if (controller.signal.aborted) await new Promise((r) => setTimeout(r, 400));
      else setError(errorText(err));
    } finally {
      abort.current = null;
      await refresh();
      setStream(null);
    }
  };

  const send = (text: string, options?: TurnOptions) => void runTurn((on, signal) => api.turn(sessionId, text, on, signal, options));

  /** The narrator goes on from its own last reply; nothing is sent on the player's side. */
  const carryOn = (options?: TurnOptions) => void runTurn((on, signal) => api.carryOn(sessionId, on, signal, options));

  const regenerate = (options?: TurnOptions) => {
    setMessages((m) => (m.at(-1)?.role === "assistant" ? m.slice(0, -1) : m));
    void runTurn((on, signal) => api.regenerate(sessionId, on, signal, options));
  };

  /** Runs a quick server action, reports failure in the banner, and returns undefined instead of throwing. */
  const attempt = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setActing(true);
    try {
      return await fn();
    } catch (err) {
      setError(errorText(err));
      return undefined;
    } finally {
      setActing(false);
    }
  };

  /** Reads the newest reply for changes once more, after a reading that failed or never ran. */
  const readAgain = async () => {
    setError("");
    setStream({ text: "", status: "Reading the reply for changes", revisingId: null });
    try {
      setMessages((await api.readAgain(sessionId)).messages);
    } catch (err) {
      setError(errorText(err));
    } finally {
      await refresh();
      setStream(null);
    }
  };

  /** The opening passage as written, or as reworded for the world's voice. */
  const showOpening = async (index: number) => {
    setError("");
    try {
      setMessages((await api.showOpening(sessionId, index)).messages);
    } catch (err) {
      setError(errorText(err));
    }
  };

  /** Goes back (or forward) to another version of the newest reply. The server reads it for changes again, which takes a moment. */
  const showVersion = async (index: number) => {
    setError("");
    setStream({ text: "", status: "Reading that version for changes", revisingId: null });
    try {
      setMessages((await api.showVersion(sessionId, index)).messages);
    } catch (err) {
      setError(errorText(err));
    } finally {
      await refresh();
      setStream(null);
    }
  };

  /** Begins an empty session with one of the world's openings. Nothing is read from it: it is the scene as set, not a turn. */
  const startFrom = async (index: number) => {
    setError("");
    try {
      setMessages((await api.startFrom(sessionId, index)).messages);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const removeOpening = async (index: number) => {
    setError("");
    try {
      applyView(await api.removeOpening(worldId, index));
    } catch (err) {
      setError(errorText(err));
    }
  };

  /** Rewrites a message where it stands. A reply is read for changes again, which takes a moment. */
  const editMessage = async (id: string, content: string, isReply: boolean): Promise<boolean> => {
    setError("");
    if (isReply) setStream({ text: "", status: "Reading the edited reply for changes", revisingId: null });
    try {
      setMessages((await api.editMessage(id, content)).messages);
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      await refresh();
      if (isReply) setStream(null);
    }
  };

  const deleteLast = () =>
    void attempt(async () => {
      const next = await api.deleteLast(sessionId);
      setMessages(next.messages);
      await refresh();
    });

  /** After the Manage pages changed something: worlds may be gone, sessions emptied or removed, the record rolled back. */
  const resync = async () => {
    try {
      void api.shelf().then(setShelf, () => undefined);
      const ws = await api.worlds();
      setWorlds(ws);
      if (!ws.some((w) => w.id === worldId)) {
        localStorage.removeItem(sessionKey(worldId));
        setWorldId(ws[0]?.id ?? "");
        if (ws.length === 0) go("");
        return;
      }
      let next = await api.world(worldId);
      if (next.sessions.length === 0) next = { ...next, sessions: [await api.createSession(worldId)] };
      setView(next);
      setLogKey((k) => k + 1);
      if (next.sessions.some((s) => s.id === sessionId)) setMessages((await api.session(sessionId)).messages);
      else setSessionId(next.sessions.at(-1)!.id);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const openFromManage = (id: string, session?: string) => {
    if (session) localStorage.setItem(sessionKey(id), session);
    if (id === worldId) {
      if (session) setSessionId(session);
    } else setWorldId(id);
    go("");
  };

  const eventAction = (id: number, action: EventAction) =>
    void attempt(async () => {
      await api.eventAction(id, action);
      await refresh();
    });

  const applyView = (next: WorldView) => {
    setView(next);
    setWorlds((ws) => ws && ws.map((w) => (w.id === next.world.id ? next.world : w)));
  };

  const patchWorld = async (patch: WorldPatch) => {
    if (!view) return;
    const next = await attempt(() => api.patchWorld(view.world.id, patch));
    if (next) applyView(next);
  };

  const sendChanges = async (changes: Change[]): Promise<WorldEvent[]> => {
    if (!view || changes.length === 0) return [];
    const result = await attempt(() => api.changes(view.world.id, changes));
    if (!result) return [];
    const { events, ...next } = result;
    applyView(next);
    setLogKey((k) => k + 1);
    return events;
  };

  const adoptWorld = (next: WorldView) => {
    setWorlds((ws) => [...(ws ?? []).filter((w) => w.id !== next.world.id), next.world]);
    setWorldId(next.world.id);
    setCreating(false);
    setSettingsOpen(false);
    go("");
  };

  const importCard = async (file: File) => {
    if (!view) throw new Error("The world is still loading.");
    const { card, ...next } = await api.importCard(view.world.id, sessionId, file);
    applyView(next);
    setLogKey((k) => k + 1);
    if (card.greeted && sessionId) setMessages((await api.session(sessionId)).messages);
    return card;
  };

  // A checkpoint keeps session ids, but a session started after it was saved is gone once it loads.
  const afterCheckpointLoad = async () => {
    if (!view) return;
    const next = await api.world(view.world.id);
    applyView(next);
    setLogKey((k) => k + 1);
    if (next.sessions.some((s) => s.id === sessionId)) setMessages((await api.session(sessionId)).messages);
    else setSessionId(next.sessions.at(-1)?.id ?? "");
  };

  /** The player's own notes. A failed save is reported and the text stays in the box. */
  const saveNotes = async (notes: string) => {
    const session = await attempt(() => api.patchSession(sessionId, { notes }));
    if (session) setView((v) => v && { ...v, sessions: v.sessions.map((s) => (s.id === session.id ? session : s)) });
    return session !== undefined;
  };

  const saveSummary = async (summary: string) => {
    const session = await attempt(() => api.patchSession(sessionId, { summary }));
    if (session) setView((v) => v && { ...v, sessions: v.sessions.map((s) => (s.id === session.id ? session : s)) });
    return session !== undefined;
  };

  const newSession = () =>
    void attempt(async () => {
      if (!view) return;
      const session = await api.createSession(view.world.id);
      setView({ ...view, sessions: [...view.sessions, session] });
      setSessionId(session.id);
    });

  if (bootError) {
    return (
      <main className="center">
        <div className="create-card">
          <h1>Loom Scribe</h1>
          <p className="banner-inline">{bootError}</p>
          <button type="button" className="btn btn-primary" onClick={() => boot()}>
            Try again
          </button>
        </div>
      </main>
    );
  }
  if (!worlds || !settings) return <main className="center muted">Loading</main>;

  const settingsDialog = settingsOpen && (
    <SettingsDialog
      settings={settings}
      view={view}
      worlds={worlds}
      onClose={() => setSettingsOpen(false)}
      onSettings={setSettings}
      onWorld={applyView}
      onImported={adoptWorld}
      onDeleted={(id) => {
        const rest = worlds.filter((w) => w.id !== id);
        localStorage.removeItem(sessionKey(id));
        setWorlds(rest);
        setWorldId(rest[0]?.id ?? "");
        setSettingsOpen(false);
      }}
    />
  );

  if (worlds.length === 0) {
    return (
      <main className="center">
        <CreateWorld templates={templates} firstRun onCreated={adoptWorld} />
        <button type="button" className="link-btn" onClick={() => setSettingsOpen(true)}>
          Settings and import
        </button>
        {shelf?.setUp && (
          <button type="button" className="link-btn" onClick={() => setUnlocking({ worldId: shelf.worlds[0]?.id })}>
            Unlock private worlds
          </button>
        )}
        {unlocking && (
        <UnlockDialog
          onClose={() => setUnlocking(null)}
          onUnlocked={() => {
            const open = unlocking.worldId;
            setUnlocking(null);
            boot(open);
          }}
        />
      )}
      {held && (
        <GateDialog
          reason={held}
          onClose={() => setHeld("")}
          onAllowed={() => {
            setHeld("");
            void api.shelf().then(setShelf, () => undefined);
          }}
        />
      )}
      {settingsDialog}
      </main>
    );
  }

  const player = view?.entities.find((e) => e.id === view.world.playerId);
  const clock = view?.entities.find((e) => e.type === "clock");
  const storyTime = clock ? [clock.data.day, clock.data.time_of_day].filter((v) => typeof v === "string" && v.trim()).join(", ") : "";
  // Who could be asked to answer next: every character but the player's own, those in the scene first.
  const presence = view?.template.presence;
  const cast = (view?.entities ?? [])
    .filter((e) => e.type === "character" && e.id !== player?.id)
    .map((e) => ({
      id: e.id,
      name: e.name,
      portrait: view ? portraitUrl(view, e.id) : undefined,
      here: presence?.mode === "flag" ? e.data[presence.field] === true : !player?.data.location || e.data.location === player.data.location,
    }))
    .sort((x, y) => Number(y.here) - Number(x.here));
  const session = view?.sessions.find((s) => s.id === sessionId);
  const summaryEnd = session?.summaryThrough ? messages.findIndex((m) => m.id === session.summaryThrough) : -1;
  const pendingCount = view?.pending.length ?? 0;
  const blocked = settings.chatModel ? null : "Choose a chat model in Settings before writing.";
  const tabs: [Tab, string][] = [
    ["world", "World"],
    ["review", "Review"],
    ["log", "Log"],
    ["find", "Find"],
    ["notes", "Notes"],
    ["saves", "Saves"],
  ];
  if (debugOn) tabs.push(["debug", "Debug"]);

  return (
    <div className={`app${panelOpen ? " panel-open" : ""}`}>
      <header className="topbar">
        <span className="brand">
          <svg viewBox="0 0 32 32" width="18" height="18" aria-hidden="true">
            <path d="M21 4a12 12 0 1 0 7 21A10 10 0 0 1 21 4z" fill="currentColor" />
          </svg>
          <span className="brand-name">Loom Scribe</span>
        </span>

        <label className="pick">
          <span className="pick-label">World</span>
          <select
            value={worldId}
            disabled={busy}
            onChange={(e) => {
              if (e.target.value === NEW) setCreating(true);
              else if (e.target.value === MANAGE) go("#/manage");
              else if (e.target.value.startsWith(LOCKED)) setUnlocking({ worldId: e.target.value.slice(LOCKED.length) });
              else {
                setWorldId(e.target.value);
                go("");
              }
            }}
          >
            {worldTree(worlds).map(({ world: w, depth }) => (
              <option key={w.id} value={w.id}>
                {depth > 0 ? `${"\u00a0\u00a0".repeat(depth - 1)}\u21b3 ` : ""}
                {w.name}
              </option>
            ))}
            {!shelf?.unlocked &&
              shelf?.worlds.map((w) => (
                <option key={w.id} value={LOCKED + w.id}>
                  {"\u{1F512} "}
                  {w.label}
                </option>
              ))}
            <option value={NEW}>+ New world</option>
            <option value={MANAGE}>Manage worlds…</option>
          </select>
        </label>

        <label className="pick">
          <span className="pick-label">Session</span>
          <select
            value={sessionId}
            disabled={busy || !view}
            onChange={(e) => {
              if (e.target.value === NEW) newSession();
              else if (e.target.value === MANAGE) go(`#/manage/${worldId}`);
              else {
                setSessionId(e.target.value);
                go("");
              }
            }}
          >
            {(view?.sessions ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
            <option value={NEW}>+ New session</option>
            <option value={MANAGE}>Manage sessions…</option>
          </select>
        </label>

        {storyTime && (
          <span className="story-time" title="The story's clock. The narrator is told it, and it moves when the story does. Change it under Time in the record.">
            {storyTime}
          </span>
        )}

        <span className="spacer" />

        <button
          type="button"
          className={`pill${settings.chatModel ? "" : " pill-warn"}`}
          onClick={() => setSettingsOpen(true)}
        >
          <span className="dot" aria-hidden="true" />
          {settings.chatModel || "No model selected"}
        </button>
        {shelf?.setUp && (
          <button type="button" className="btn btn-quiet" title={shelf.unlocked ? (shelf.remote ? "Close every private world, here and on the computer" : "Close every private world in this tab and the others") : shelf.remote ? "Private worlds open here when the computer shares them" : "Open your private worlds in this tab"} onClick={() => (shelf.unlocked ? void lockShelf() : setUnlocking({}))}>
            {shelf.unlocked ? "Lock private" : "Unlock private"}
          </button>
        )}
        <button type="button" className="btn btn-quiet" aria-pressed={debugOn} onClick={() => setDebugOn((d) => !d)}>
          Debug {debugOn ? "on" : "off"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={() => setSettingsOpen(true)}>
          Settings
        </button>
        <button type="button" className="btn btn-quiet panel-toggle" aria-pressed={panelOpen} onClick={() => setPanelOpen((p) => !p)}>
          {panelOpen ? "Story" : `Record${pendingCount > 0 ? ` (${pendingCount})` : ""}`}
        </button>
      </header>

      {view && settings && <WorldModelsBar view={view} settings={settings} onSettings={setSettings} onView={setView} />}

      {view?.privacy && shelf && shelf.allowed.length > 0 && (
        <div className="gate-note" role="status">
          This private world is sent to the model even though: {shelf.allowed.join(" ")} Until you lock.
        </div>
      )}

      {error && (
        <div className="banner" role="alert">
          <span>{error}</span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setError("")}>
            &times;
          </button>
        </div>
      )}

      {route && (
        <main className="manage-page">
          <Manage
            worldId={route.worldId}
            templates={templates}
            currentWorldId={worldId}
            currentSessionId={sessionId}
            onChanged={resync}
            onOpen={openFromManage}
            onNewWorld={() => setCreating(true)}
          />
        </main>
      )}

      <main className="main" hidden={route !== null}>
        <Chat
          messages={messages}
          stream={stream}
          debugOn={debugOn}
          playerName={player?.name ?? null}
          cast={cast}
          openings={view?.world.settings.openings ?? []}
          onOpening={(index) => void startFrom(index)}
          onRemoveOpening={(index) => void removeOpening(index)}
          blocked={view ? blocked : "Loading the world"}
          selectedId={selectedId}
          onSelect={(id) => {
            setSelectedId(id);
            setTab("debug");
            setPanelOpen(true);
          }}
          onSend={send}
          onStop={() => abort.current?.abort()}
          onRegenerate={regenerate}
          onContinue={carryOn}
          onSuggest={async () => (await api.suggest(sessionId)).suggestions}
          onDeleteLast={deleteLast}
          onVersion={(index) => void showVersion(index)}
          onOpeningVersion={(index) => void showOpening(index)}
          onReadAgain={() => void readAgain()}
          onEdit={editMessage}
          onEventAction={eventAction}
          context={view ? { contextLength: view.world.settings.contextLength, replyReserve: view.world.settings.replyReserve } : undefined}
          summary={session?.summary ?? ""}
          summaryCount={summaryEnd >= 0 ? summaryEnd + 1 : null}
          jumpTo={jump}
          onJumped={() => setJump(null)}
          onSaveSummary={saveSummary}
        />

        <aside className="panel" aria-label="World record">
          <div className="tabs" role="tablist">
            {tabs.map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`tab-${id}`}
                aria-selected={tab === id}
                aria-controls="panel-body"
                className="tab"
                onClick={() => setTab(id)}
              >
                {label}
                {id === "review" && pendingCount > 0 && <span className="badge">{pendingCount}</span>}
              </button>
            ))}
          </div>
          <div className="panel-body" id="panel-body" role="tabpanel" aria-labelledby={`tab-${tab}`}>
            {!view && <p className="muted pad">Loading</p>}
            {view && tab === "world" && <WorldPanel view={view} onPatch={patchWorld} onChanges={sendChanges} onImportCard={importCard} onWorld={applyView} onReview={() => setTab("review")} openEntry={openEntry} />}
            {view && tab === "notes" && session && <NotesPanel key={session.id} notes={session.notes} onSave={saveNotes} />}
            {view && tab === "find" && (
              <FindPanel
                worldId={view.world.id}
                query={findQuery}
                onQuery={setFindQuery}
                onMessage={(sid, mid) => {
                  if (sid !== sessionId) setSessionId(sid);
                  setJump({ id: mid, n: Date.now() });
                  setPanelOpen(false);
                }}
                onEntry={(id) => {
                  setOpenEntry({ id, n: Date.now() });
                  setTab("world");
                }}
              />
            )}
            {view && tab === "saves" && <CheckpointsPanel
                worldId={view.world.id}
                worlds={worlds}
                onOpenWorld={(id) => {
                  setWorldId(id);
                  go("");
                }}
                onLoaded={afterCheckpointLoad}
                onBranched={adoptWorld}
                disabled={busy || acting}
              />}
            {view && tab === "review" && <ReviewPanel pending={view.pending} onAction={eventAction} disabled={busy || acting} />}
            {view && tab === "log" && (
              <>
                <div className="switch pad" role="group" aria-label="How to list the changes">
                  <button type="button" className="link-btn" aria-pressed={!byDay} onClick={() => setByDay(false)}>
                    Newest first
                  </button>
                  <button type="button" className="link-btn" aria-pressed={byDay} onClick={() => setByDay(true)}>
                    By story day
                  </button>
                </div>
                {byDay ? (
                  <TimelinePanel
                    worldId={view.world.id}
                    refreshKey={logKey}
                    sessions={view.sessions}
                    onMessage={(sid, mid) => {
                      if (sid && sid !== sessionId) setSessionId(sid);
                      setJump({ id: mid, n: Date.now() });
                      setPanelOpen(false);
                    }}
                  />
                ) : (
                  <LogPanel worldId={view.world.id} refreshKey={logKey} onAction={eventAction} disabled={busy || acting} />
                )}
              </>
            )}
            {view && tab === "debug" && <DebugPanel messages={messages} selectedId={selectedId} onSelect={setSelectedId} />}
          </div>
        </aside>
      </main>

      {creating && (
        <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && setCreating(false)}>
          <div className="dialog dialog-narrow" role="dialog" aria-modal="true" aria-label="New world">
            <CreateWorld templates={templates} firstRun={false} onCreated={adoptWorld} onCancel={() => setCreating(false)} />
          </div>
        </div>
      )}
      {unlocking && (
        <UnlockDialog
          onClose={() => setUnlocking(null)}
          onUnlocked={() => {
            const open = unlocking.worldId;
            setUnlocking(null);
            boot(open);
          }}
        />
      )}
      {held && (
        <GateDialog
          reason={held}
          onClose={() => setHeld("")}
          onAllowed={() => {
            setHeld("");
            void api.shelf().then(setShelf, () => undefined);
          }}
        />
      )}
      {settingsDialog}
    </div>
  );
}
