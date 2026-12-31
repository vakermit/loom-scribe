import { useCallback, useEffect, useRef, useState } from "react";
import type { BackupInfo, ModelGuide, ModelInfo, World, WorldBundle, WorldSettings, Sampler } from "../../../src/shared/types.ts";
import { api, errorText } from "../api.ts";
import { hiddenCount, ModelPicker } from "./ModelPicker.tsx";
import type { SettingsPatch, SettingsView, WorldView } from "../api.ts";
import { TEXT_SIZES, type TextSize, setTextSize, storedTextSize } from "../textSize.ts";
import { type Theme, setTheme, storedTheme } from "../theme.ts";

interface Props {
  settings: SettingsView;
  view: WorldView | null;
  worlds: World[];
  onClose: () => void;
  onSettings: (settings: SettingsView) => void;
  onWorld: (view: WorldView) => void;
  onImported: (view: WorldView) => void;
  onDeleted: (worldId: string) => void;
}

const isChatModel = (m: ModelInfo) => !(m.kind ?? "").toLowerCase().includes("embed");

function modelLabel(m: ModelInfo): string {
  const notes = [m.loaded ? "loaded" : "", m.contextLength ? `${m.contextLength.toLocaleString()} ctx` : ""].filter(Boolean);
  return notes.length > 0 ? `${m.id} (${notes.join(", ")})` : m.id;
}

export function SettingsDialog({ settings, view, worlds, onClose, onSettings, onWorld, onImported, onDeleted }: Props) {
  const [provider, setProvider] = useState(settings.provider);
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [apiKey, setApiKey] = useState("");
  const [chatModel, setChatModel] = useState(settings.chatModel);
  const [extractModel, setExtractModel] = useState(settings.extractModel);
  const [embedModel, setEmbedModel] = useState(settings.embedModel);
  const [readLimit, setReadLimit] = useState(String(settings.readLimit));
  const [lookup, setLookup] = useState(settings.lookup);
  const [proxyWorldId, setProxyWorldId] = useState(settings.proxyWorldId);
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [guide, setGuide] = useState<ModelGuide | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [modelError, setModelError] = useState("");
  const [worldSettings, setWorldSettings] = useState<WorldSettings | null>(view?.world.settings ?? null);
  const [theme, setThemeChoice] = useState<Theme>(storedTheme);
  const [textSize, setTextSizeChoice] = useState<TextSize>(storedTextSize);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);

  const loadModels = useCallback(async () => {
    setModelError("");
    // The guide lists what is on disk even with the server off; the server's own list is the fallback.
    const [listed, guided] = await Promise.allSettled([api.models(), api.modelGuide()]);
    setGuide(guided.status === "fulfilled" ? guided.value : null);
    if (listed.status === "fulfilled") setModels(listed.value);
    else {
      setModels(null);
      if (guided.status !== "fulfilled" || guided.value.models.length === 0) setModelError(errorText(listed.reason));
    }
  }, []);

  useEffect(() => {
    void loadModels();
    dialog.current?.focus();
  }, [loadModels]);

  const [copies, setCopies] = useState<{ backups: BackupInfo[]; folder: string; keep: number } | null>(null);
  useEffect(() => {
    api.backups().then(setCopies, () => setCopies(null));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const saveConnection = (reload: boolean) =>
    act(async () => {
      const patch: SettingsPatch = { provider, baseUrl: baseUrl.trim(), chatModel, extractModel, embedModel, proxyWorldId, readLimit: Math.max(0, Number(readLimit) || 0) };
      if (apiKey) patch.apiKey = apiKey;
      onSettings(await api.saveSettings(patch));
      setApiKey("");
      if (reload) await loadModels();
      else setNotice("Connection saved.");
    });

  const saveWorld = () =>
    act(async () => {
      if (!view || !worldSettings) return;
      onWorld(await api.patchWorld(view.world.id, { settings: worldSettings }));
      setNotice("World settings saved.");
    });

  const importFile = (file: File) =>
    act(async () => {
      let bundle: WorldBundle;
      try {
        bundle = JSON.parse(await file.text()) as WorldBundle;
      } catch {
        throw new Error("That file is not valid JSON.");
      }
      onImported(await api.importWorld(bundle));
    });

  // LM Studio says which models make embeddings. Where a server does not, every model is offered for every job.
  const sorted = models?.some((m) => m.kind);
  const modelSelect = (id: string, value: string, onChange: (v: string) => void, emptyLabel: string, embeddings = false) =>
    models ? (
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{emptyLabel}</option>
        {value && !models.some((m) => m.id === value) && <option value={value}>{value} (not listed)</option>}
        {models
          .filter((m) => !sorted || isChatModel(m) !== embeddings)
          .map((m) => (
            <option key={m.id} value={m.id}>
              {modelLabel(m)}
            </option>
          ))}
      </select>
    ) : (
      <input id={id} type="text" value={value} placeholder="model id" onChange={(e) => onChange(e.target.value)} />
    );

  const num = (key: keyof WorldSettings, label: string, hint: string, step: number, min: number, max: number) =>
    worldSettings && (
      <label className="field">
        <span className="field-label">{label}</span>
        <input
          type="number"
          step={step}
          min={min}
          max={max}
          value={worldSettings[key] as number}
          onChange={(e) => setWorldSettings({ ...worldSettings, [key]: Number(e.target.value) })}
        />
        <span className="field-hint">{hint}</span>
      </label>
    );

  /** A sampler setting. An empty box means it is not sent, and the model server's own setting applies. */
  const sample = (key: keyof Sampler, label: string, hint: string, step: number, min: number, max: number) =>
    worldSettings && (
      <label className="field">
        <span className="field-label">{label}</span>
        <input
          type="number"
          step={step}
          min={min}
          max={max}
          placeholder="the model server's own"
          value={worldSettings.sampler?.[key] ?? ""}
          onChange={(e) => {
            const sampler = { ...worldSettings.sampler };
            if (e.target.value.trim() === "" || !Number.isFinite(Number(e.target.value))) delete sampler[key];
            else sampler[key] = Number(e.target.value);
            setWorldSettings({ ...worldSettings, sampler });
          }}
        />
        <span className="field-hint">{hint}</span>
      </label>
    );

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title" tabIndex={-1} ref={dialog}>
        <header className="dialog-head">
          <h2 id="settings-title">Settings</h2>
          <button type="button" className="icon-btn" aria-label="Close settings" onClick={onClose}>
            &times;
          </button>
        </header>

        <div className="dialog-body">
          {error && <p className="banner-inline">{error}</p>}
          {notice && <p className="notice-inline">{notice}</p>}

          <section>
            <h3>Remote access</h3>
            <p className="field-hint">
              Play from your phone or another computer over your network, signed in by a link or a QR code.{" "}
              <a href="/admin">Remote access…</a>
            </p>
          </section>

          <section>
            <h3>Adventure builder</h3>
            <label className="check">
              <input
                type="checkbox"
                checked={lookup}
                disabled={busy}
                onChange={(e) => {
                  const on = e.target.checked;
                  void act(async () => {
                    onSettings(await api.saveSettings({ lookup: on }));
                    setLookup(on);
                  });
                }}
              />{" "}
              Look things up on Wikipedia and Fandom wikis
            </label>
            <p className="field-hint">
              The builder can find pages for the names in your sketch, such as a band or a school from a book, so the model gets the facts right. Only the names you choose to look up leave this computer, and
              only to en.wikipedia.org and the Fandom wiki you name. Off, Loom Scribe never goes online.
            </p>
          </section>

          <section>
            <h3>Appearance</h3>
            <label className="field">
              <span className="field-label">Light or dark</span>
              <select
                value={theme}
                onChange={(e) => {
                  const next = e.target.value as Theme;
                  setThemeChoice(next);
                  setTheme(next);
                }}
              >
                <option value="dark">Dark</option>
                <option value="light">Light</option>
                <option value="system">Follow this device</option>
              </select>
              <span className="field-hint">Changes at once and is remembered in this browser only.</span>
            </label>
            <label className="field">
              <span className="field-label">Text size</span>
              <select
                value={String(textSize)}
                onChange={(e) => {
                  const next: TextSize = e.target.value === "auto" ? "auto" : Number(e.target.value);
                  setTextSizeChoice(next);
                  setTextSize(next);
                }}
              >
                <option value="auto">Automatic (a little smaller on a phone)</option>
                {TEXT_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n}%{n === 100 ? " (full size)" : ""}
                  </option>
                ))}
              </select>
              <span className="field-hint">For this device only, so a phone and a computer can each have their own.</span>
            </label>
          </section>

          <section>
            <h3>Model server</h3>
            <div className="grid-2">
              <label className="field">
                <span className="field-label">Provider</span>
                <select
                  value={provider}
                  onChange={(e) => {
                    setProvider(e.target.value);
                    const next = settings.providers.find((p) => p.id === e.target.value);
                    if (next) setBaseUrl(next.defaultBaseUrl);
                  }}
                >
                  {settings.providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Base URL</span>
                <input type="text" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} spellCheck={false} />
              </label>
            </div>
            <label className="field">
              <span className="field-label">API key {settings.hasApiKey && <span className="tag">saved</span>}</span>
              <div className="row">
                <input
                  type="password"
                  value={apiKey}
                  autoComplete="off"
                  placeholder={settings.hasApiKey ? "Leave blank to keep the saved key" : "Not needed for most local servers"}
                  onChange={(e) => setApiKey(e.target.value)}
                />
                {settings.hasApiKey && (
                  <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => act(async () => onSettings(await api.saveSettings({ apiKey: "" })))}>
                    Clear
                  </button>
                )}
              </div>
              <span className="field-hint">Stored on this machine only and never shown again.</span>
            </label>

            {modelError && (
              <p className="banner-inline">
                {modelError} You can still type a model id below.
              </p>
            )}
            <div className="grid-2">
              <div className="field">
                <label className="field-label" htmlFor="chat-model">
                  Chat model
                </label>
                <ModelPicker id="chat-model" value={chatModel} onChange={setChatModel} emptyLabel="(choose a model)" guide={guide} models={models} showAll={showAll} onShowAll={() => setShowAll(true)} />
                <span className="field-hint">Writes the story.</span>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="extract-model">
                  Extraction model
                </label>
                <ModelPicker id="extract-model" value={extractModel} onChange={setExtractModel} emptyLabel="(same as chat model)" guide={guide} models={models} showAll={showAll} onShowAll={() => setShowAll(true)} />
                <span className="field-hint">Reads each reply for changes. A small fast model keeps turns quick.</span>
              </div>
            </div>
            {hiddenCount(guide) > 0 && (
              <div className="models-more">
                <label className={`show-every${showAll ? " is-on" : ""}`}>
                  <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
                  {showAll ? `Showing every model (${hiddenCount(guide)} more than suggested)` : `Show every model (${hiddenCount(guide)} more)`}
                </label>
                <span className="field-hint">
                  {guide?.gpu ? `The lists start with the models measured as good that fit this ${guide.gpu.memoryGb} GB card. ` : "The lists start with the models measured as good. "}
                  Models too big for the card are left out; <a href="/models">the Models page</a> has them all, with sizes and scores.
                </span>
              </div>
            )}
            {guide?.starter && (
              <p className="banner-inline models-starter">
                No measured model here fits this card, so every model is listed. To start with one that is: <strong>{guide.starter.name}</strong>. {guide.starter.note}{" "}
                {guide.starter.have ? (
                  <>It is on this computer already ({guide.starter.have}).</>
                ) : (
                  <>
                    Get it in LM Studio's Discover tab, or run <code>lms get {guide.starter.get}</code>.
                  </>
                )}{" "}
                To measure one of yours: <code>loom-scribe bench --model &lt;id&gt;</code>.
              </p>
            )}
            <div className="field">
              <label className="field-label" htmlFor="read-limit">
                Longest reading, in seconds
              </label>
              <input id="read-limit" type="number" min={0} max={3600} step={10} value={readLimit} onChange={(e) => setReadLimit(e.target.value)} />
              <span className="field-hint">
                A reading that takes longer is given up and the story goes on without it. Matters with models that think before they answer. 0 means wait as long as it takes.
              </span>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="embed-model">
                Recall model
              </label>
              {modelSelect("embed-model", embedModel, setEmbedModel, "(none: recall matches words only)", true)}
              <span className="field-hint">
                An embedding model, such as nomic-embed-text. With one chosen, an earlier scene comes back when the player speaks of it in other words too.
              </span>
            </div>
            <label className="field">
              <span className="field-label">World for the proxy endpoint</span>
              <select value={proxyWorldId} onChange={(e) => setProxyWorldId(e.target.value)}>
                <option value="">(automatic when there is only one world)</option>
                {worlds.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
              <span className="field-hint">Other frontends can point at this server's /v1 address and get this world's record added to every request.</span>
            </label>
            <div className="editor-actions">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => saveConnection(false)}>
                Save connection
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => saveConnection(true)}>
                Save and reload models
              </button>
            </div>
          </section>

          {view && worldSettings && (
            <section>
              <h3>This world: {view.world.name}</h3>
              <div className="grid-2">
                {num("contextLength", "Context length", "Tokens the model was loaded with.", 256, 1024, 1000000)}
                {num("injectBudget", "World state budget", "Most tokens of world record sent per turn.", 100, 0, 100000)}
                {num("replyReserve", "Reply length", "Tokens kept free for each reply.", 50, 50, 100000)}
                {num("temperature", "Temperature", "Higher is more varied.", 0.05, 0, 2)}
                {sample("topP", "Top P", "0.9 to 0.95 trims the unlikeliest words. 1 keeps them all.", 0.01, 0.01, 1)}
                {sample("topK", "Top K", "How many of the likeliest words stay in play. 40 is a common choice.", 1, 1, 1000)}
                {sample("minP", "Min P", "Drops words far less likely than the best one. 0.05 to 0.1 is usual; 0 is off.", 0.01, 0, 1)}
                {sample("repeatPenalty", "Repeat penalty", "Above 1 makes repeated words less likely. 1 is off; 1.05 to 1.15 is usual.", 0.01, 0.5, 2)}
                {sample("presencePenalty", "Presence penalty", "Above 0 makes any word already used less likely, once. 0 is off.", 0.05, -2, 2)}
                {sample("frequencyPenalty", "Frequency penalty", "Above 0 makes a word less likely the more it has been used. 0 is off.", 0.05, -2, 2)}
                {num("autoApplyThreshold", "Auto-apply threshold", "Changes the extractor is less sure of than this wait for review. 0 applies everything.", 0.05, 0, 1)}
                <label className="field">
                  <span className="field-label">Extraction</span>
                  <select
                    value={worldSettings.extraction}
                    onChange={(e) => setWorldSettings({ ...worldSettings, extraction: e.target.value === "off" ? "off" : "auto" })}
                  >
                    <option value="auto">Automatic after each reply</option>
                    <option value="off">Off (edit the record by hand)</option>
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">Story summary</span>
                  <select
                    value={worldSettings.summarize}
                    onChange={(e) => setWorldSettings({ ...worldSettings, summarize: e.target.value === "off" ? "off" : "auto" })}
                  >
                    <option value="auto">Automatic when needed</option>
                    <option value="off">Off (older messages are left out)</option>
                  </select>
                  <span className="field-hint">When the story outgrows the model's context, older messages are folded into a running summary.</span>
                </label>
              </div>
              <label className="check">
                <input
                  type="checkbox"
                  checked={worldSettings.regenerateOnClash}
                  onChange={(e) => setWorldSettings({ ...worldSettings, regenerateOnClash: e.target.checked })}
                />
                <span>Rewrite a reply once when it contradicts an established fact</span>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={worldSettings.stopAtPlayer}
                  onChange={(e) => setWorldSettings({ ...worldSettings, stopAtPlayer: e.target.checked })}
                />
                <span>End a reply where the narrator starts a paragraph with the player character's name</span>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={worldSettings.toThePoint}
                  onChange={(e) => setWorldSettings({ ...worldSettings, toThePoint: e.target.checked })}
                />
                <span>Keep replies to the point: hold them to the number of paragraphs the style line names, and cut closing paragraphs that only sum up the mood or tell your character's thoughts</span>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={worldSettings.breakLoops}
                  onChange={(e) => setWorldSettings({ ...worldSettings, breakLoops: e.target.checked })}
                />
                <span>Break repeats: when the narrator starts copying six words it has already written, take its next choice of word instead</span>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={worldSettings.recall}
                  onChange={(e) => setWorldSettings({ ...worldSettings, recall: e.target.checked })}
                />
                <span>Bring back earlier passages that bear on your message, once the story has outgrown the context</span>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={worldSettings.nudge}
                  onChange={(e) => setWorldSettings({ ...worldSettings, nudge: e.target.checked })}
                />
                <span>Keep the story moving: ask for something to give after three questions in a row, and for another character to make the next move when you hold back</span>
              </label>
              <div className="editor-actions">
                <button type="button" className="btn btn-primary" disabled={busy} onClick={saveWorld}>
                  Save world settings
                </button>
              </div>

              <h3>Backup</h3>
              <div className="editor-actions">
                <a className="btn" href={api.exportUrl(view.world.id)} download>
                  Export this world
                </a>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={busy}
                  onClick={() => {
                    if (!window.confirm(`Delete "${view.world.name}" with all its sessions and history?\n\nIt goes to the bin on the Manage worlds page and can be put back from there for 30 days.`)) return;
                    void act(async () => {
                      await api.deleteWorld(view.world.id);
                      onDeleted(view.world.id);
                    });
                  }}
                >
                  Delete this world
                </button>
              </div>
              <p className="field-hint">An export contains the whole story. Keep it somewhere private.</p>
            </section>
          )}

          {copies && copies.folder && (
            <section>
              <h3>Copies of everything</h3>
              <p className="field-hint">
                Once a day the app copies its whole database, every world and session, into <code>{copies.folder}</code> and keeps the newest {copies.keep}. To go back to one, stop the app and run{" "}
                <code>loom-scribe restore &lt;file&gt;</code>.
              </p>
              {copies.backups.length === 0 ? (
                <p className="card-meta">No copy has been made yet.</p>
              ) : (
                <ul className="backup-list">
                  {copies.backups.slice(0, 5).map((b) => (
                    <li key={b.name}>
                      <code>{b.name}</code> · {new Date(b.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} · {(b.bytes / 1e6).toFixed(1)} MB{b.kind === "auto" ? "" : ` · ${b.kind.replace("-", " ")}`}
                    </li>
                  ))}
                  {copies.backups.length > 5 && <li>and {copies.backups.length - 5} older</li>}
                </ul>
              )}
              <div className="editor-actions">
                <button type="button" className="btn" disabled={busy} onClick={() => void act(async () => setCopies(await api.backUpNow()))}>
                  Copy now
                </button>
              </div>
            </section>
          )}

          <section>
            <h3>Import</h3>
            <input
              ref={fileInput}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void importFile(file);
              }}
            />
            <button type="button" className="btn" disabled={busy} onClick={() => fileInput.current?.click()}>
              Import a world file
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
