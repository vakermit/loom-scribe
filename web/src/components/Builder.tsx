import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AdventureDraft, DraftPiece, EntityTypeDef, FieldDef, FieldValue, Template, World } from "../../../src/shared/types.ts";
import { api, errorText, type DraftSummary } from "../api.ts";
import { ScreenImport } from "./ScreenImport.tsx";

const Brand = () => (
  <span className="brand remote-brand">
    <svg viewBox="0 0 32 32" width="18" height="18" aria-hidden="true">
      <path d="M21 4a12 12 0 1 0 7 21A10 10 0 0 1 21 4z" fill="currentColor" />
    </svg>
    <span className="brand-name">Loom Scribe</span>
  </span>
);

const EXAMPLE =
  "Tom is the character. Mara is the old widow of the lighthouse keeper and is the keeper now. She has the key to the desk that has the missing log page. The mystery is what happened on Tuesday when the light went out. Ilse, the harbour master, is around too.";

const TIMES = ["dawn", "morning", "noon", "afternoon", "evening", "night"];
const ORDER = ["character", "location", "item", "plot_thread", "lore"];
const ORIGIN: Record<string, { label: string; title: string }> = {
  sketch: { label: "From your sketch", title: "You named this, or said it, in your sketch or your answers." },
  invented: { label: "Invented", title: "The model made this up to fill out the story." },
  world: { label: "Already in the world", title: "The world already has this." },
  lookup: { label: "From a page you chose", title: "Named in a Wikipedia or Fandom page you ticked." },
};
/** Fields kept behind the veil for an author who wants to be surprised. */
const VEILED = new Set(["secrets"]);
/** Fields the builder does not show: kept up by the story as it is played. */
const HIDDEN = new Set(["admitted", "developments", "in_scene", "always"]);

const setDraftInUrl = (id: string | null) => history.replaceState(null, "", id ? `/build?draft=${id}` : "/build");

export function Builder() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const [draft, setDraft] = useState<AdventureDraft | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [worldNames, setWorldNames] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(Boolean(params.get("draft")));
  const [lookupOn, setLookupOn] = useState(false);
  const stop = useRef<AbortController | null>(null);

  useEffect(() => {
    void api.templates().then(setTemplates, (err) => setError(errorText(err)));
    void api.settings().then((s) => setLookupOn(s.lookup), () => setLookupOn(false));
    const id = params.get("draft");
    if (id)
      void api
        .draft(id)
        .then(setDraft, () => setDraftInUrl(null))
        .finally(() => setLoading(false));
  }, [params]);

  // The names an existing world already has, so links can point at them.
  useEffect(() => {
    if (!draft?.worldId) return setWorldNames({});
    void api.world(draft.worldId).then((v) => {
      const byType: Record<string, string[]> = {};
      for (const e of v.entities) (byType[e.type] ??= []).push(e.name);
      setWorldNames(byType);
    });
  }, [draft?.worldId]);

  const template = templates.find((t) => t.id === draft?.templateId);

  /** Runs one request to the model, with a line saying what it is doing and a way to stop it. */
  const work = useCallback(async (what: string, job: (signal: AbortSignal, say: (what: string) => void) => Promise<AdventureDraft | void>) => {
    const controller = new AbortController();
    stop.current = controller;
    setBusy(what);
    setError("");
    try {
      const next = await job(controller.signal, setBusy);
      if (next) {
        setDraft(next);
        setDraftInUrl(next.id);
      }
      return true;
    } catch (err) {
      if (!controller.signal.aborted) setError(errorText(err));
      return false;
    } finally {
      if (stop.current === controller) stop.current = null;
      setBusy("");
    }
  }, []);

  const crumbs = (
    <nav className="crumbs" aria-label="Where you are">
      <a href="/">Story</a>
      <span aria-hidden="true">/</span>
      {draft ? (
        <a
          href="/build"
          onClick={(e) => {
            e.preventDefault();
            setDraft(null);
            setDraftInUrl(null);
          }}
        >
          Adventure builder
        </a>
      ) : (
        <span>Adventure builder</span>
      )}
      {draft && (
        <>
          <span aria-hidden="true">/</span>
          <span>{draft.name || "New draft"}</span>
        </>
      )}
    </nav>
  );

  return (
    <main className="manage-page">
      <section className="manage builder" aria-labelledby="builder-title">
        <Brand />
        {crumbs}
        <div className="manage-head">
          <h1 id="builder-title">Adventure builder</h1>
          {draft && (
            <label className="builder-veil">
              <input type="checkbox" checked={draft.veil} onChange={(e) => void api.saveDraft(draft.id, { veil: e.target.checked }).then(setDraft)} /> Keep secrets hidden from me
            </label>
          )}
        </div>
        {busy && (
          <div className="builder-busy" role="status">
            <span className="builder-spinner" aria-hidden="true" />
            <span>{busy}</span>
            <button type="button" className="btn btn-quiet" onClick={() => stop.current?.abort()}>
              Stop
            </button>
          </div>
        )}
        {error && <p className="banner-inline">{error}</p>}
        {loading ? (
          <p className="remote-plain">Opening the draft…</p>
        ) : !draft ? (
          <Start templates={templates} busy={!!busy} work={work} initialWorld={params.get("world") ?? ""} />
        ) : draft.stage === "sketch" ? (
          <Retry draft={draft} busy={!!busy} work={work} />
        ) : draft.stage === "questions" ? (
          <Questions draft={draft} setDraft={setDraft} busy={!!busy} work={work} lookupOn={lookupOn} />
        ) : template ? (
          <Workbench draft={draft} setDraft={setDraft} template={template} worldNames={worldNames} busy={!!busy} work={work} setError={setError} />
        ) : null}
      </section>
    </main>
  );
}

type Work = (what: string, job: (signal: AbortSignal, say: (what: string) => void) => Promise<AdventureDraft | void>) => Promise<boolean>;

// ---------- the sketch ----------

function Start({ templates, busy, work, initialWorld }: { templates: Template[]; busy: boolean; work: Work; initialWorld: string }) {
  const [worlds, setWorlds] = useState<World[]>([]);
  const [drafts, setDrafts] = useState<DraftSummary[]>([]);
  const [into, setInto] = useState(initialWorld);
  const [templateId, setTemplateId] = useState("full-rpg");
  const [sketch, setSketch] = useState("");
  const [fromScreens, setFromScreens] = useState(() => new URLSearchParams(window.location.search).get("from") === "screenshots");

  useEffect(() => {
    void api.worlds().then(setWorlds);
    void api.drafts().then(setDrafts);
  }, []);

  const where = (
    <>
      <label className="field">
        <span className="field-label">Build it into</span>
        <select value={into} onChange={(e) => setInto(e.target.value)}>
          <option value="">A new world</option>
          {worlds.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}: a new adventure there
            </option>
          ))}
        </select>
        <span className="field-hint">In a world you have, the model uses its people and places, and adds only what the adventure needs. Its premise and story so far are left as they are.</span>
      </label>
      {!into && (
        <fieldset className="field">
          <legend className="field-label">What should be tracked</legend>
          <div className="template-grid">
            {templates.map((t) => (
              <label key={t.id} className={`template${templateId === t.id ? " template-on" : ""}`}>
                <input type="radio" name="template" value={t.id} checked={templateId === t.id} onChange={() => setTemplateId(t.id)} />
                <span className="template-name">{t.name}</span>
                <span className="template-desc">{t.description}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </>
  );

  const modes = (
    <div className="builder-modes" role="tablist" aria-label="Start from">
      <button type="button" role="tab" aria-selected={!fromScreens} className={`chip-choice${!fromScreens ? " chip-choice-on" : ""}`} onClick={() => setFromScreens(false)}>
        A sketch
      </button>
      <button type="button" role="tab" aria-selected={fromScreens} className={`chip-choice${fromScreens ? " chip-choice-on" : ""}`} onClick={() => setFromScreens(true)}>
        Screenshots of a chat
      </button>
    </div>
  );

  if (fromScreens)
    return (
      <>
        {modes}
        {where}
        <ScreenImport busy={busy} work={work} into={into} templateId={templateId} />
      </>
    );

  return (
    <>
      {modes}
      <p className="remote-plain">
        Write a few sentences about the story you want: who you play, who else is there, what the mystery or the trouble is. The model asks a few questions back, plans the rest, and writes each character, place
        and thing for you to change before any of it goes into a world.
      </p>
      <form
        className="builder-start"
        onSubmit={(e) => {
          e.preventDefault();
          void work("Reading your sketch…", (signal) => api.startDraft({ sketch, worldId: into || undefined, templateId: into ? undefined : templateId }, signal));
        }}
      >
        {where}
        <label className="field">
          <span className="field-label">Your sketch</span>
          <textarea rows={6} value={sketch} maxLength={4000} onChange={(e) => setSketch(e.target.value)} placeholder={EXAMPLE} />
          <span className="field-hint">Names you use are kept, and everything you say has to hold. Anything you leave out, the model makes up, and says so.</span>
        </label>
        <div className="create-actions">
          <button type="submit" className="btn btn-primary" disabled={busy || !sketch.trim()}>
            Read my sketch
          </button>
          <a className="btn btn-quiet" href="/">
            Cancel
          </a>
        </div>
      </form>
      {drafts.length > 0 && (
        <section className="builder-drafts" aria-label="Drafts">
          <h2>Drafts</h2>
          <ul>
            {drafts.map((d) => (
              <li key={d.id}>
                <a href={`/build?draft=${d.id}`}>{d.name || clipText(d.sketch, 60)}</a>
                <span className="field-hint">{d.worldId ? `into ${d.worldName}` : "a new world"}</span>
                <button type="button" className="link-btn" onClick={() => confirm("Delete this draft? It has not gone into any world.") && void api.deleteDraft(d.id).then(setDrafts)}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

const clipText = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function Retry({ draft, busy, work }: { draft: AdventureDraft; busy: boolean; work: Work }) {
  return (
    <div className="builder-block">
      <p className="remote-plain">Your sketch is saved, but it has not been read yet.</p>
      {draft.transcript?.length ? (
        <details className="builder-sketch-fold">
          <summary>The chat you imported ({draft.transcript.length} lines)</summary>
          <blockquote className="builder-sketch">{draft.sketch}</blockquote>
        </details>
      ) : (
        <blockquote className="builder-sketch">{draft.sketch}</blockquote>
      )}
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void work("Reading your sketch…", (signal) => api.readSketch(draft.id, signal))}>
        Read it now
      </button>
    </div>
  );
}

// ---------- questions ----------

function Questions({ draft, setDraft, busy, work, lookupOn }: { draft: AdventureDraft; setDraft: (d: AdventureDraft) => void; busy: boolean; work: Work; lookupOn: boolean }) {
  const [answers, setAnswers] = useState<Record<string, string>>(() => Object.fromEntries(draft.questions.map((q) => [q.id, q.answer])));
  const [facts, setFacts] = useState(draft.facts);
  const [newFact, setNewFact] = useState("");
  const save = () => api.saveDraft(draft.id, { answers, facts });

  return (
    <>
      {draft.transcript?.length ? (
        <details className="builder-sketch-fold">
          <summary>The chat you imported ({draft.transcript.length} lines)</summary>
          <blockquote className="builder-sketch">{draft.sketch}</blockquote>
        </details>
      ) : (
        <blockquote className="builder-sketch">{draft.sketch}</blockquote>
      )}
      <section className="builder-block" aria-labelledby="facts-title">
        <h2 id="facts-title">What your {draft.transcript?.length ? "chat" : "sketch"} says</h2>
        <p className="field-hint">These must all hold in the story. Each was read from {draft.transcript?.length ? "the chat" : "your own words"}; take out any that are wrong, or add what was missed.</p>
        <ul className="builder-facts">
          {facts.map((f, i) => (
            <li key={`${i}-${f.text}`}>
              <span>{f.text}</span>
              {f.quote && <span className="builder-quote">“{f.quote}”</span>}
              <button type="button" className="link-btn" aria-label={`Take out: ${f.text}`} onClick={() => setFacts(facts.filter((_, j) => j !== i))}>
                Take out
              </button>
            </li>
          ))}
        </ul>
        <form
          className="builder-inline"
          onSubmit={(e) => {
            e.preventDefault();
            if (newFact.trim()) setFacts([...facts, { text: newFact.trim(), quote: "" }]);
            setNewFact("");
          }}
        >
          <input type="text" value={newFact} onChange={(e) => setNewFact(e.target.value)} placeholder="Another fact that must hold" />
          <button type="submit" className="btn" disabled={!newFact.trim()}>
            Add
          </button>
        </form>
        {draft.named.length > 0 && <p className="field-hint">{draft.transcript?.length ? "Names in the chat" : "Names you used"}, each of which gets an entry: {draft.named.map((n) => n.name).join(", ")}.</p>}
      </section>

      <LookUp draft={draft} setDraft={setDraft} busy={busy} work={work} on={lookupOn} />

      <section className="builder-block" aria-labelledby="questions-title">
        <h2 id="questions-title">A few questions</h2>
        <p className="field-hint">Pick an answer, write your own, or leave it to the model.</p>
        {draft.questions.map((q) => (
          <fieldset key={q.id} className="builder-question">
            <legend>{q.text}</legend>
            <div className="builder-options">
              {q.options.map((o) => (
                <button key={o} type="button" className={`chip-choice${answers[q.id] === o ? " chip-choice-on" : ""}`} aria-pressed={answers[q.id] === o} onClick={() => setAnswers({ ...answers, [q.id]: answers[q.id] === o ? "" : o })}>
                  {o}
                </button>
              ))}
            </div>
            <input type="text" value={answers[q.id] ?? ""} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} placeholder="Leave it to the model" aria-label={`Your answer: ${q.text}`} />
          </fieldset>
        ))}
        {draft.questions.length === 0 && <p className="remote-plain">The model had no questions.</p>}
      </section>

      <div className="create-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() =>
            void work("Planning the story…", async (signal) => {
              await save();
              return api.planDraft(draft.id, "", signal);
            })
          }
        >
          Plan the story
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void work("Reading your sketch again…", (signal) => api.readSketch(draft.id, signal))}>
          Ask different questions
        </button>
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void save().then(setDraft)}>
          Save for later
        </button>
      </div>
    </>
  );
}

// ---------- looking things up ----------

function LookUp({ draft, setDraft, busy, work, on }: { draft: AdventureDraft; setDraft: (d: AdventureDraft) => void; busy: boolean; work: Work; on: boolean }) {
  const [terms, setTerms] = useState(() => draft.named.map((n) => n.name).join(", "));
  const [fandom, setFandom] = useState(draft.fandom?.replace(/\.fandom\.com$/, "") ?? "");
  const sources = draft.sources ?? [];
  const ticked = sources.filter((s) => s.use).length;

  if (!on)
    return (
      <section className="builder-block" aria-labelledby="lookup-title">
        <h2 id="lookup-title">Look it up</h2>
        <p className="field-hint">
          Is your story set somewhere real or from a book or show, or does it star a band you like? Turn on looking things up in Settings, under Adventure builder, and the builder can read Wikipedia and Fandom
          pages for the names in your sketch, so the model gets them right.
        </p>
      </section>
    );

  return (
    <section className="builder-block" aria-labelledby="lookup-title">
      <h2 id="lookup-title">Look it up</h2>
      <p className="field-hint">Find Wikipedia pages, and pages on a Fandom wiki if you name one, then tick the ones that are right. Only ticked pages are shown to the model, a few sentences of each.</p>
      <form
        className="builder-lookup"
        onSubmit={(e) => {
          e.preventDefault();
          const list = terms.split(",").map((t) => t.trim()).filter(Boolean);
          void work("Looking it up…", (signal) => api.lookUp(draft.id, { terms: list, fandom }, signal));
        }}
      >
        <label className="field">
          <span className="field-label">Names to look up</span>
          <input type="text" value={terms} onChange={(e) => setTerms(e.target.value)} placeholder="Stray Kids, Hogwarts" />
          <span className="field-hint">Separated by commas. Up to six at a time.</span>
        </label>
        <label className="field">
          <span className="field-label">Fandom wiki (if any)</span>
          <input type="text" value={fandom} onChange={(e) => setFandom(e.target.value)} placeholder="harrypotter" />
          <span className="field-hint">Its name, as in harrypotter.fandom.com, or a link to one of its pages.</span>
        </label>
        <div className="create-actions">
          <button type="submit" className="btn" disabled={busy || !terms.trim()}>
            Find pages
          </button>
          {sources.length > ticked && (
            <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void api.clearSources(draft.id).then(setDraft)}>
              Clear the unticked ones
            </button>
          )}
        </div>
      </form>
      {(draft.lookupNotes ?? []).map((n) => (
        <p key={n} className="field-hint">
          {n}
        </p>
      ))}
      {sources.length > 0 && (
        <ul className="builder-sources">
          {sources.map((s) => (
            <li key={s.id} className={s.use ? "builder-source-on" : undefined}>
              <label className="builder-source-head">
                <input type="checkbox" checked={s.use} disabled={busy} onChange={(e) => void api.saveDraft(draft.id, { sources: { [s.id]: e.target.checked } }).then(setDraft)} />
                <span className="builder-source-title">{s.title}</span>
                <span className="field-hint">
                  {s.site}
                  {s.description ? `: ${s.description}` : ""}
                </span>
                {s.real && (
                  <span className="builder-origin" title="Wikipedia has them as real people. Only Wikipedia's opening is used, and the model is told to keep to their public selves.">
                    Real people
                  </span>
                )}
              </label>
              <p className="builder-source-text">{s.text}</p>
              <a href={s.url} target="_blank" rel="noopener noreferrer" className="field-hint">
                Open the page
              </a>
            </li>
          ))}
        </ul>
      )}
      {ticked > 6 && <p className="field-hint">Only the first six ticked pages are shown to the model, to leave it room for the story.</p>}
    </section>
  );
}

// ---------- the workbench ----------

interface WorkbenchProps {
  draft: AdventureDraft;
  setDraft: (d: AdventureDraft) => void;
  template: Template;
  worldNames: Record<string, string[]>;
  busy: boolean;
  work: Work;
  setError: (e: string) => void;
}

function Workbench({ draft, setDraft, template, worldNames, busy, work, setError }: WorkbenchProps) {
  const [change, setChange] = useState("");
  const [adding, setAdding] = useState<{ type: string; name: string; role: string } | null>(null);
  const [done, setDone] = useState<{ notes: string[] } | null>(null);
  const included = draft.pieces.filter((p) => p.include);
  const unwritten = included.filter((p) => !p.filled);
  const names = (refType: string) => [...draft.pieces.filter((p) => p.include && p.type === refType).map((p) => p.name), ...(worldNames[refType] ?? [])];

  const save = async (patch: Parameters<typeof api.saveDraft>[1]) => {
    try {
      setDraft(await api.saveDraft(draft.id, patch));
    } catch (err) {
      setError(errorText(err));
    }
  };

  const writeAll = () =>
    work("Writing the entries…", async (signal, say) => {
      let latest = draft;
      const todo = unwritten.map((p) => p.key);
      for (const [i, key] of todo.entries()) {
        const p = latest.pieces.find((x) => x.key === key);
        if (!p || !p.include || p.filled) continue;
        say(`Writing ${i + 1} of ${todo.length}: ${p.name}…`);
        // Each entry is kept as soon as it is written, so stopping part-way loses nothing done.
        latest = await api.fillPiece(draft.id, key, "", signal);
        setDraft(latest);
      }
      return latest;
    });

  const weave = async () => {
    setError("");
    try {
      const made = await api.weave(draft.id);
      localStorage.setItem("loom.world", made.world.id);
      localStorage.setItem(`loom.session.${made.world.id}`, made.sessionId);
      if (made.notes.length) setDone({ notes: made.notes });
      else window.location.href = "/";
    } catch (err) {
      setError(errorText(err));
    }
  };

  if (done)
    return (
      <div className="builder-block">
        <h2>It is in the world</h2>
        <ul className="builder-notes">
          {done.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
        <a className="btn btn-primary" href="/">
          Start playing
        </a>
      </div>
    );

  return (
    <>
      {draft.notes.length > 0 && (
        <ul className="notice-inline builder-notes">
          {draft.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}

      <section className="builder-block" aria-labelledby="plan-title">
        <h2 id="plan-title">The plan</h2>
        {(draft.sources ?? []).some((s) => s.use) && (
          <p className="field-hint">
            Written with these pages:{" "}
            {(draft.sources ?? [])
              .filter((s) => s.use)
              .slice(0, 6)
              .map((s, i) => (
                <span key={s.id}>
                  {i > 0 && ", "}
                  <a href={s.url} target="_blank" rel="noopener noreferrer">
                    {s.title}
                  </a>{" "}
                  ({s.site})
                </span>
              ))}
            . They are credited in the session's notes when it goes into the world.
          </p>
        )}
        <div className="builder-plan">
          <label className="field">
            <span className="field-label">{draft.worldId ? "Adventure title" : "World name"}</span>
            <input type="text" defaultValue={draft.name} key={`name-${draft.name}`} onBlur={(e) => e.target.value.trim() !== draft.name && void save({ name: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-label">You play</span>
            <select value={draft.player} onChange={(e) => void save({ player: e.target.value })}>
              {[...new Set([draft.player, ...names("character")])].filter(Boolean).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {!draft.worldId && (
            <label className="field">
              <span className="field-label">It begins at</span>
              <select value={draft.timeOfDay} onChange={(e) => void save({ timeOfDay: e.target.value })}>
                {TIMES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <label className="field">
          <span className="field-label">{draft.worldId ? "What this adventure is about" : "Premise"}</span>
          <textarea rows={4} defaultValue={draft.premise} key={`premise-${draft.premise}`} onBlur={(e) => e.target.value.trim() !== draft.premise && void save({ premise: e.target.value })} />
          <span className="field-hint">{draft.worldId ? "Guides the writing here. The world's own premise is not changed." : "Sent to the narrator every turn."}</span>
        </label>
        <Veiled veiled={draft.veil} what="the truth">
          <label className="field">
            <span className="field-label">The truth</span>
            <textarea rows={3} defaultValue={draft.truth} key={`truth-${draft.truth}`} onBlur={(e) => e.target.value.trim() !== draft.truth && void save({ truth: e.target.value })} />
            <span className="field-hint">What really happened, for the model to write from. It is not put in the world: the characters' secrets carry it, a piece at a time.</span>
          </label>
        </Veiled>
        <form
          className="builder-inline"
          onSubmit={(e) => {
            e.preventDefault();
            void work("Planning again…", (signal) => api.planDraft(draft.id, change, signal)).then((ok) => ok && setChange(""));
          }}
        >
          <input type="text" value={change} onChange={(e) => setChange(e.target.value)} placeholder="Ask for a change to the whole plan: “a second suspect”, “set it in winter”" aria-label="A change to the whole plan" />
          <button type="submit" className="btn" disabled={busy || !change.trim()}>
            Plan again
          </button>
        </form>
        <p className="field-hint">Planning again replaces every entry you have not edited.</p>
      </section>

      <div className="builder-toolbar">
        <span>
          {included.length} entries, {included.length - unwritten.length} written
        </span>
        <button type="button" className="btn btn-primary" disabled={busy || unwritten.length === 0} onClick={() => void writeAll()}>
          {unwritten.length === included.length ? "Write every entry" : `Write the other ${unwritten.length}`}
        </button>
      </div>

      {ORDER.filter((type) => template.types[type]).map((type) => {
        const def = template.types[type]!;
        const group = draft.pieces.filter((p) => p.type === type);
        return (
          <section key={type} className="builder-group" aria-label={def.plural}>
            <header className="builder-group-head">
              <h2>
                {def.plural} <span className="count">{group.length}</span>
              </h2>
              <button type="button" className="link-btn" onClick={() => setAdding({ type, name: "", role: "" })}>
                Add
              </button>
            </header>
            {adding?.type === type && (
              <form
                className="builder-inline"
                onSubmit={(e) => {
                  e.preventDefault();
                  void api.addPiece(draft.id, adding).then(
                    (d) => (setDraft(d), setAdding(null)),
                    (err) => setError(errorText(err)),
                  );
                }}
              >
                <input type="text" autoFocus value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} placeholder="Name" aria-label="Name" />
                <input type="text" value={adding.role} onChange={(e) => setAdding({ ...adding, role: e.target.value })} placeholder="Who or what it is, in a line" aria-label="What it is" />
                <button type="submit" className="btn" disabled={!adding.name.trim()}>
                  Add
                </button>
                <button type="button" className="btn btn-quiet" onClick={() => setAdding(null)}>
                  Cancel
                </button>
              </form>
            )}
            {group.map((p) => (
              <PieceCard key={p.key} piece={p} draft={draft} typeDef={def} names={names} busy={busy} work={work} setDraft={setDraft} setError={setError} isPlayer={p.type === "character" && p.name === draft.player} />
            ))}
          </section>
        );
      })}

      {draft.transcript?.length ? (
        <section className="builder-block" aria-labelledby="opening-title">
          <h2 id="opening-title">Where the story starts</h2>
          <p className="field-hint">
            With the chat you imported: its {draft.transcript.length} lines become the session's story so far, your lines as yours and the rest as the narrator's, and you carry on from where it ends.
          </p>
        </section>
      ) : (
        <section className="builder-block" aria-labelledby="opening-title">
          <h2 id="opening-title">The opening</h2>
          <p className="field-hint">The first passage of the story. It is optional: without one, the story starts with your first move.</p>
          <Opening draft={draft} busy={busy} work={work} save={save} />
        </section>
      )}

      <div className="builder-weave">
        <button type="button" className="btn btn-primary" disabled={busy || included.length === 0} onClick={() => void weave()}>
          {draft.worldId ? `Add it to ${draft.worldName}` : "Create the world"}
        </button>
        {unwritten.length > 0 && <span className="field-hint">{unwritten.length} entries are not written yet; they go in with their name and their one line only.</span>}
        <button type="button" className="btn btn-quiet" onClick={() => confirm("Delete this draft? Nothing of it is in any world yet.") && void api.deleteDraft(draft.id).then(() => (window.location.href = "/build"))}>
          Delete the draft
        </button>
      </div>
    </>
  );
}

function Veiled({ veiled, what, children }: { veiled: boolean; what: string; children: React.ReactNode }) {
  const [shown, setShown] = useState(false);
  if (!veiled || shown) return <>{children}</>;
  return (
    <button type="button" className="builder-veiled" onClick={() => setShown(true)}>
      Hidden: {what}. Show it
    </button>
  );
}

function Opening({ draft, busy, work, save }: { draft: AdventureDraft; busy: boolean; work: Work; save: (p: { opening: string }) => Promise<void> }) {
  const [ask, setAsk] = useState("");
  return (
    <>
      {draft.opening ? (
        <textarea className="builder-opening" rows={8} defaultValue={draft.opening} key={draft.opening} onBlur={(e) => e.target.value.trim() !== draft.opening && void save({ opening: e.target.value })} />
      ) : null}
      <form
        className="builder-inline"
        onSubmit={(e) => {
          e.preventDefault();
          void work("Writing the opening…", (signal) => api.writeOpening(draft.id, ask, signal)).then((ok) => ok && setAsk(""));
        }}
      >
        {draft.opening && <input type="text" value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="Ask for a change: “start on the landing stage”" aria-label="A change to the opening" />}
        <button type="submit" className="btn" disabled={busy}>
          {draft.opening ? (ask.trim() ? "Write it again" : "Write a new one") : "Write the opening"}
        </button>
      </form>
    </>
  );
}

// ---------- one entry ----------

interface PieceProps {
  piece: DraftPiece;
  draft: AdventureDraft;
  typeDef: EntityTypeDef;
  names: (refType: string) => string[];
  busy: boolean;
  work: Work;
  setDraft: (d: AdventureDraft) => void;
  setError: (e: string) => void;
  isPlayer: boolean;
}

function PieceCard({ piece, draft, typeDef, names, busy, work, setDraft, setError, isPlayer }: PieceProps) {
  const [editing, setEditing] = useState(false);
  const [ask, setAsk] = useState("");
  const fields = Object.entries(typeDef.fields).filter(([f, def]) => !HIDDEN.has(f) && !def.unseen && def.kind !== "flag");
  const origin = piece.origin === "sketch" && draft.transcript?.length ? { label: "From your chat", title: "Named, or said, in the chat you imported or your answers." } : (ORIGIN[piece.origin] ?? ORIGIN.invented!);

  return (
    <article className={`builder-piece${piece.include ? "" : " builder-piece-out"}`} aria-label={piece.name}>
      <header className="builder-piece-head">
        <h3>{piece.name}</h3>
        {isPlayer && <span className="chip-tag">you</span>}
        <span className={`builder-origin builder-origin-${piece.origin}`} title={origin.title}>
          {origin.label}
        </span>
      </header>
      {piece.role && <p className="builder-role">{piece.role}</p>}
      {editing ? (
        <PieceEditor piece={piece} draft={draft} fields={fields} names={names} onDone={() => setEditing(false)} setDraft={setDraft} setError={setError} />
      ) : (
        piece.filled && (
          <dl className="builder-fields">
            {fields.map(([f, def]) => {
              const v = piece.data[f];
              if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) return null;
              const body = <FieldView value={v} def={def} />;
              return (
                <div key={f} className="builder-field">
                  <dt>
                    {def.label}
                    {piece.edited.includes(f) && <span className="builder-yours"> · yours</span>}
                  </dt>
                  <dd>{draft.veil && VEILED.has(f) ? <Veiled veiled what={`${piece.name}'s ${def.label.toLowerCase()}`}>{body}</Veiled> : body}</dd>
                </div>
              );
            })}
          </dl>
        )
      )}
      {piece.notes.length > 0 && !editing && (
        <ul className="builder-piece-notes">
          {piece.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {!editing && (
        <div className="builder-piece-actions">
          {piece.filled && (
            <form
              className="builder-inline"
              onSubmit={(e) => {
                e.preventDefault();
                void work(`Rewriting ${piece.name}…`, (signal) => api.fillPiece(draft.id, piece.key, ask, signal)).then((ok) => ok && setAsk(""));
              }}
            >
              <input type="text" value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="Ask for a change: “make her younger”" aria-label={`A change to ${piece.name}`} />
              <button type="submit" className="btn" disabled={busy}>
                {ask.trim() ? "Change" : "Write again"}
              </button>
            </form>
          )}
          {!piece.filled && (
            <button type="button" className="btn" disabled={busy} onClick={() => void work(`Writing ${piece.name}…`, (signal) => api.fillPiece(draft.id, piece.key, "", signal))}>
              Write it
            </button>
          )}
          <button type="button" className="btn btn-quiet" onClick={() => setEditing(true)}>
            Edit
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => void api.editPiece(draft.id, piece.key, { include: !piece.include }).then(setDraft, (err) => setError(errorText(err)))}>
            {piece.include ? "Leave out" : "Put back"}
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => confirm(`Remove ${piece.name} from the draft?`) && void api.removePiece(draft.id, piece.key).then(setDraft, (err) => setError(errorText(err)))}>
            Remove
          </button>
        </div>
      )}
    </article>
  );
}

function FieldView({ value, def }: { value: FieldValue; def: FieldDef }) {
  if (Array.isArray(value))
    return (
      <ul>
        {value.map((v) => (
          <li key={v}>{def.lines ? `“${v}”` : v}</li>
        ))}
      </ul>
    );
  if (typeof value === "object")
    return (
      <ul>
        {Object.entries(value).map(([k, v]) => (
          <li key={k}>
            <strong>{k}</strong>: {v}
          </li>
        ))}
      </ul>
    );
  return <>{String(value)}</>;
}

type Form = Record<string, string>;

/** Every field as text: lists one entry to a line, maps one "key: value" to a line. */
function toForm(piece: DraftPiece, fields: [string, FieldDef][]): Form {
  const out: Form = {};
  for (const [f, def] of fields) {
    const v = piece.data[f];
    if (def.kind === "list") out[f] = Array.isArray(v) ? v.join("\n") : "";
    else if (def.kind === "map") out[f] = v && typeof v === "object" && !Array.isArray(v) ? Object.entries(v).map(([k, x]) => `${k}: ${x}`).join("\n") : "";
    else out[f] = typeof v === "string" ? v : "";
  }
  return out;
}

function fromForm(text: string, def: FieldDef): unknown {
  if (def.kind === "list") return text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (def.kind === "map")
    return Object.fromEntries(
      text
        .split("\n")
        .map((l) => l.split(/:(.*)/s).map((x) => (x ?? "").trim()))
        .filter(([k, v]) => k && v),
    );
  return text.trim();
}

function PieceEditor({ piece, draft, fields, names, onDone, setDraft, setError }: { piece: DraftPiece; draft: AdventureDraft; fields: [string, FieldDef][]; names: (t: string) => string[]; onDone: () => void; setDraft: (d: AdventureDraft) => void; setError: (e: string) => void }) {
  const [name, setName] = useState(piece.name);
  const [role, setRole] = useState(piece.role);
  const before = useMemo(() => toForm(piece, fields), [piece, fields]);
  const [form, setForm] = useState(before);

  const submit = async () => {
    const data: Record<string, unknown> = {};
    for (const [f, def] of fields) if (form[f] !== before[f]) data[f] = fromForm(form[f] ?? "", def);
    try {
      setDraft(await api.editPiece(draft.id, piece.key, { name, role, data }));
      onDone();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <form
      className="builder-editor"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label className="field">
        <span className="field-label">Name</span>
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">Its part in the story</span>
        <input type="text" value={role} onChange={(e) => setRole(e.target.value)} />
      </label>
      {fields.map(([f, def]) => {
        const value = form[f] ?? "";
        const set = (v: string) => setForm({ ...form, [f]: v });
        const refs = def.kind === "ref" ? names(def.refType!).filter((n) => n !== piece.name) : [];
        return (
          <label key={f} className="field">
            <span className="field-label">{def.label}</span>
            {def.kind === "enum" ? (
              <select value={value} onChange={(e) => set(e.target.value)}>
                <option value="">(none)</option>
                {def.options?.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : def.kind === "ref" ? (
              <select value={value} onChange={(e) => set(e.target.value)}>
                <option value="">(none)</option>
                {[...new Set([value, ...refs])].filter(Boolean).map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : def.kind === "list" || def.kind === "map" || f === "description" || f === "summary" || f === "text" || f === "wants" ? (
              <textarea rows={def.kind === "text" ? 3 : 4} value={value} onChange={(e) => set(e.target.value)} />
            ) : (
              <input type="text" value={value} onChange={(e) => set(e.target.value)} />
            )}
            <span className="field-hint">
              {def.kind === "list" ? "One to a line. " : def.kind === "map" ? `One to a line, as “${def.keyRefType ? "name" : (def.keys?.[0] ?? "key")}: …”. ` : ""}
              {def.hint}
            </span>
          </label>
        );
      })}
      <div className="create-actions">
        <button type="submit" className="btn btn-primary">
          Save
        </button>
        <button type="button" className="btn btn-quiet" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
