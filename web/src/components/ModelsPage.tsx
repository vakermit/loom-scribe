import { useCallback, useEffect, useState } from "react";
import type { GuideModel, MeasureJob, ModelGuide } from "../../../src/shared/types.ts";
import { DEFAULT_TRIAL_MINUTES, TAG_LABEL } from "../../../src/shared/catalog.ts";
import { api, errorText, type SettingsView } from "../api.ts";

const Brand = () => (
  <span className="brand remote-brand">
    <svg viewBox="0 0 32 32" width="18" height="18" aria-hidden="true">
      <path d="M21 4a12 12 0 1 0 7 21A10 10 0 0 1 21 4z" fill="currentColor" />
    </svg>
    <span className="brand-name">Loom Scribe</span>
  </span>
);

type Job = "chatModel" | "extractModel" | "visionModel" | "embedModel";
const JOB_LABEL: Record<Job, string> = { chatModel: "writes", extractModel: "reads", visionModel: "reads pictures", embedModel: "recalls by meaning" };
const isEmbedding = (m: GuideModel) => (m.kind ?? "").toLowerCase().includes("embed");
const TRIAL_KEY = "loom-scribe-trial-minutes";
const active = (j: MeasureJob | null) => !!j && (j.state === "loading" || j.state === "running");
const minutes = (ms: number) => (ms < 90_000 ? `${Math.max(1, Math.round(ms / 1000))} seconds` : `${Math.round(ms / 60_000)} minutes`);

/** The run of Measure it in progress or just finished: how far it is, and what came of it. */
function MeasurePanel({ job, onStop, onDismiss }: { job: MeasureJob; onStop: () => void; onDismiss: () => void }) {
  const each = job.done > 0 ? job.ms / job.done : 0;
  const r = job.result;
  return (
    <section className="builder-block measure-panel" aria-labelledby="measure-title" role="status">
      <h2 id="measure-title">Measuring {job.model}</h2>
      {job.state === "loading" && (
        <p>
          <span className="builder-spinner" aria-hidden="true" /> Loading it alone on the card. What was loaded is put back afterwards.
        </p>
      )}
      {job.state === "running" && (
        <>
          <p>
            <span className="builder-spinner" aria-hidden="true" /> {job.done} of {job.total || "…"} readings
            {each ? `, ${(each / 1000).toFixed(1)} seconds each, about ${minutes(each * (job.total - job.done))} left` : ""}.
            {job.trial && job.trialMinutes > 0 ? ` Its first 3 readings must take under ${job.trialMinutes} minutes together, or it stops there.` : ""}
          </p>
          <progress max={job.total || 1} value={job.done} />
          <p className="field-hint">Story replies wait their turn while it runs, and are slower than usual.</p>
        </>
      )}
      {job.state === "done" && r && (
        <p>
          {r.stopped === "slow"
            ? `Too slow: its first readings ran past ${job.trialMinutes} minutes, so it was stopped there. In play every reply would wait on it.`
            : `Done: ${r.changes}/${r.changesWanted} changes found, ${r.conflicts}/${r.conflictsWanted} conflicts caught, ${r.secondsPerReading} seconds a reading${r.failed ? `, ${r.failed} readings failed` : ""}. The lists now go by this.`}
        </p>
      )}
      {job.state === "cancelled" && <p>Stopped after {job.done} of {job.total} readings.{r && r.changesWanted >= 16 ? " The lists go by what it read." : " That is too few to judge it by."}</p>}
      {job.state === "failed" && <p className="banner-inline">It could not be measured: {job.error}</p>}
      <div className="model-actions">
        {active(job) ? (
          <button type="button" className="btn" onClick={onStop}>
            Stop
          </button>
        ) : (
          <button type="button" className="btn btn-quiet" onClick={onDismiss}>
            Close
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * Every model on this computer, with what was measured of it and whether it fits the card, and the buttons to choose
 * one for a job and, with LM Studio on this computer, to load or unload it.
 */
export function ModelsPage() {
  const [guide, setGuide] = useState<ModelGuide | null>(null);
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [context, setContext] = useState(8192);
  const [unloadOthers, setUnloadOthers] = useState(true);
  const [gpuInput, setGpuInput] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [job, setJob] = useState<MeasureJob | null>(null);
  const [privacy, setPrivacy] = useState<Awaited<ReturnType<typeof api.privacy>> | null>(null);
  const [trialMinutes, setTrialMinutes] = useState(() => Number(localStorage.getItem(TRIAL_KEY) ?? DEFAULT_TRIAL_MINUTES));

  const refresh = useCallback(async () => {
    try {
      const [g, s] = await Promise.all([api.modelGuide(), api.settings()]);
      setGuide(g);
      setSettings(s);
      setGpuInput(s.gpuMemoryGb ? String(s.gpuMemoryGb) : "");
    } catch (err) {
      setError(errorText(err));
    }
  }, []);
  useEffect(() => void refresh(), [refresh]);
  useEffect(() => void api.measuring().then((r) => setJob(r.job), () => {}), []);
  useEffect(() => void api.privacy().then(setPrivacy, () => setPrivacy(null)), [settings?.provider, settings?.baseUrl]);
  const deleteLogs = () => {
    if (!window.confirm("Delete everything in LM Studio's log folder? LM Studio must be quit fully first. This cannot be undone, and copies may remain in the recycle bin, OneDrive or backups.")) return;
    void act("Deleting LM Studio's old logs…", async () => {
      await api.deleteLmLogs();
      setPrivacy(await api.privacy());
    });
  };
  const loggingOff = () => act("Turning LM Studio's prompt logging off…", async () => setPrivacy(await api.lmStudioLoggingOff()));
  // While a model is measured, ask how far it is every two seconds; when it ends, the lists change with its result.
  const running = active(job);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(async () => {
      const { job: now } = await api.measuring().catch(() => ({ job: null }));
      setJob(now);
      if (!active(now)) void refresh();
    }, 2000);
    return () => clearInterval(timer);
  }, [running, refresh]);

  const act = async (what: string, job: () => Promise<unknown>) => {
    setBusy(what);
    setError("");
    try {
      const result = await job();
      if (result && typeof result === "object" && "models" in result) setGuide(result as ModelGuide);
      else await refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  };

  const choose = (job: Job, id: string) => act("Saving…", async () => setSettings(await api.saveSettings({ [job]: id })));
  const load = (m: GuideModel) =>
    act(`Loading ${m.id}… This can take a minute.`, () => {
      const others = unloadOthers ? (guide?.models ?? []).filter((o) => o.loaded && o.id !== m.id && !isEmbedding(o)).map((o) => o.id) : [];
      return api.loadModel(m.id, context, others);
    });
  const unload = (m: GuideModel) => act(`Unloading ${m.id}…`, () => api.unloadModel(m.id));
  const measure = (m: GuideModel) => {
    setError("");
    api.measureModel(m.id, trialMinutes).then((r) => setJob(r.job), (err) => setError(errorText(err)));
  };
  const stopMeasuring = () => void api.stopMeasuring().then((r) => setJob(r.job), (err) => setError(errorText(err)));
  const canMeasure = (m: GuideModel) => !isEmbedding(m) && m.fits !== "no" && (m.onDisk || !guide?.canLoad);
  const saveGpu = () => act("Saving…", async () => setSettings(await api.saveSettings({ gpuMemoryGb: Number(gpuInput) || 0 })));

  const jobsOf = (id: string) => (settings ? (Object.keys(JOB_LABEL) as Job[]).filter((j) => settings[j] === id || (j === "extractModel" && !settings.extractModel && settings.chatModel === id)) : []);
  const models = guide?.models ?? [];
  const suggested = models.filter((m) => m.suggested);
  const rest = models.filter((m) => !m.suggested && m.fits !== "no");
  const tooBig = models.filter((m) => !m.suggested && m.fits === "no");

  const card = (m: GuideModel) => {
    const jobs = jobsOf(m.id);
    return (
      <li key={m.id} className={`model-card${m.loaded ? " model-loaded" : ""}`}>
        <div className="model-head">
          <h3>{m.tested?.name ?? m.id}</h3>
          {m.tested && <span className={`chip-tag model-tag-${m.tested.tag}`}>{TAG_LABEL[m.tested.tag]}</span>}
          {m.loaded && <span className="chip-tag">Loaded{m.contextLength ? ` at ${m.contextLength.toLocaleString()}` : ""}</span>}
          {jobs.length > 0 && <span className="chip-tag model-job">This one {jobs.map((j) => JOB_LABEL[j]).join(" and ")}</span>}
        </div>
        <p className="field-hint">
          {m.tested ? `${m.id} · ` : ""}
          {m.sizeGb ? `${m.sizeGb} GB` : "Size not known"}
          {m.fits === "yes" ? " · fits the card" : m.fits === "tight" ? " · only just fits: LM Studio keeps a few layers in main memory, which is slower" : m.fits === "no" ? " · too big for the card: much of it runs in main memory, slowly" : ""}
          {m.kind === "vlm" ? " · reads pictures" : isEmbedding(m) ? " · makes embeddings" : ""}
          {!m.onDisk && guide?.canLoad ? " · the server lists it, LM Studio's command line does not" : ""}
        </p>
        {m.tested ? (
          <p className="model-scores">
            {m.tested.note}{" "}
            {(m.tested.changesWanted ?? 32) >= 16
              ? `${m.tested.changes}/${m.tested.changesWanted ?? 32} changes found, ${m.tested.conflicts}/${m.tested.conflictsWanted ?? 9} conflicts caught${m.tested.secondsPerReading ? `, ${m.tested.secondsPerReading} seconds a reading` : ""}.`
              : m.tested.secondsPerReading
                ? `About ${m.tested.secondsPerReading} seconds a reading.`
                : ""}
          </p>
        ) : m.measured ? (
          <p className="field-hint">Measuring was stopped after {m.measured.read} of {m.measured.total} readings, too few to judge it by.</p>
        ) : (
          !isEmbedding(m) && <p className="field-hint">Not measured yet.</p>
        )}
        <div className="model-actions">
          {isEmbedding(m) ? (
            <button type="button" className="btn" disabled={!!busy || settings?.embedModel === m.id} onClick={() => void choose("embedModel", m.id)}>
              Use for recall
            </button>
          ) : (
            <>
              <button type="button" className="btn" disabled={!!busy || settings?.chatModel === m.id} onClick={() => void choose("chatModel", m.id)}>
                Use to write
              </button>
              <button type="button" className="btn btn-quiet" disabled={!!busy || settings?.extractModel === m.id} onClick={() => void choose("extractModel", m.id)}>
                Use to read
              </button>
              {m.kind === "vlm" && (
                <button type="button" className="btn btn-quiet" disabled={!!busy || settings?.visionModel === m.id} onClick={() => void choose("visionModel", m.id)}>
                  Use for pictures
                </button>
              )}
            </>
          )}
          {canMeasure(m) && (
            <button type="button" className="btn btn-quiet" disabled={!!busy || running} onClick={() => measure(m)} title="Runs the reading benchmark on it, about 30 minutes to 2 hours">
              {m.tested?.here || m.measured ? "Measure again" : "Measure it"}
            </button>
          )}
          {guide?.canLoad && m.onDisk && (
            <>
              <button type="button" className="btn btn-quiet" disabled={!!busy || running || (m.loaded && m.contextLength === context)} onClick={() => void load(m)}>
                {m.loaded ? `Load again at ${context.toLocaleString()}` : "Load"}
              </button>
              {m.loaded && (
                <button type="button" className="btn btn-quiet" disabled={!!busy} onClick={() => void unload(m)}>
                  Unload
                </button>
              )}
            </>
          )}
        </div>
      </li>
    );
  };

  return (
    <main className="manage-page">
      <section className="manage models-page" aria-labelledby="models-title">
        <Brand />
        <nav className="crumbs" aria-label="Where you are">
          <a href="/">Story</a>
          <span aria-hidden="true">/</span>
          <span>Models</span>
        </nav>
        <div className="manage-head">
          <h1 id="models-title">Models</h1>
        </div>
        {busy && (
          <div className="builder-busy" role="status">
            <span className="builder-spinner" aria-hidden="true" />
            <span>{busy}</span>
          </div>
        )}
        {error && <p className="banner-inline">{error}</p>}
        {job && <MeasurePanel job={job} onStop={stopMeasuring} onDismiss={() => setJob(null)} />}

        <section className="builder-block" aria-labelledby="card-title">
          <h2 id="card-title">This computer</h2>
          <p className="page-plain">
            {guide?.gpu
              ? `${guide.gpu.source === "set" ? "Graphics memory set by hand" : guide.gpu.name}: ${guide.gpu.memoryGb} GB. A model fits when its file and 8K of context fit in that.`
              : "The graphics card's memory could not be read. Say how much it has, and the lists will show what fits."}
          </p>
          <div className="models-settings">
            <label className="field">
              <span className="field-label">Graphics memory, GB</span>
              <input type="number" min={0} max={1024} step={1} value={gpuInput} placeholder="read from the card" onChange={(e) => setGpuInput(e.target.value)} />
              <span className="field-hint">Empty or 0 reads it from the card (NVIDIA, or a Mac's shared memory).</span>
            </label>
            <button type="button" className="btn" disabled={!!busy} onClick={() => void saveGpu()}>
              Save
            </button>
            {guide?.canLoad && (
              <>
                <label className="field">
                  <span className="field-label">Load with a context of</span>
                  <select value={context} onChange={(e) => setContext(Number(e.target.value))}>
                    {[4096, 8192, 16384, 32768].map((n) => (
                      <option key={n} value={n}>
                        {n.toLocaleString()} tokens
                      </option>
                    ))}
                  </select>
                  <span className="field-hint">Match the world's context length, in Settings under This world.</span>
                </label>
                <label className="inline-check">
                  <input type="checkbox" checked={unloadOthers} onChange={(e) => setUnloadOthers(e.target.checked)} /> Unload the other chat models first
                </label>
              </>
            )}
          </div>
          <label className="field models-trial">
            <span className="field-label">Measure it gives up after</span>
            <span>
              <input
                type="number"
                min={0}
                max={120}
                step={1}
                value={trialMinutes}
                onChange={(e) => {
                  const n = Math.max(0, Math.min(120, Number(e.target.value) || 0));
                  setTrialMinutes(n);
                  localStorage.setItem(TRIAL_KEY, String(n));
                }}
              />{" "}
              minutes
            </span>
            <span className="field-hint">When a model's first 3 readings take longer than this together, it is too slow for play and the rest is skipped. 0 never gives up.</span>
          </label>
          {guide && !guide.canLoad && <p className="field-hint">Loom Scribe loads models itself only from LM Studio on this computer, with its command line (lms). Load them in your model server instead.</p>}
        </section>

        {privacy && privacy.checks.length > 0 && (
          <section className="builder-block" aria-labelledby="privacy-title">
            <h2 id="privacy-title">Where your stories may be kept</h2>
            <p className="field-hint">Loom Scribe sends the world and the story so far to the model server with every turn. These are the copies that server may keep. Loom Scribe reads only its settings and the size of its logs, and changes nothing.</p>
            <ul className="privacy-list">
              {privacy.checks.map((c) => (
                <li key={c.title} className={`privacy-${c.level}`}>
                  <strong>{c.level === "warn" || c.level === "fail" ? "Look at this: " : c.level === "ok" ? "Good: " : ""}</strong>
                  {c.title}
                  {c.fix && c.level !== "ok" && <span className="field-hint">{c.fix}</span>}
                  {c.title.startsWith("LM Studio's log folder holds") && (
                    <span>
                      <button type="button" className="btn" disabled={!!busy} onClick={deleteLogs}>
                        Delete these logs
                      </button>
                    </span>
                  )}
                  {privacy.canTurnOff && c.level === "warn" && c.title.startsWith("LM Studio writes your prompts") && (
                    <span>
                      <button type="button" className="btn" disabled={!!busy} onClick={() => void loggingOff()}>
                        Turn it off
                      </button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {privacy.gate && privacy.gate.reasons.length > 0 && (
              <p className="field-hint">While any of these stands, turns in a private world are held back, unless you let them through until you next lock your private worlds.</p>
            )}
          </section>
        )}

        {!guide && !error && <p className="page-plain">Looking for models…</p>}

        {guide?.starter && (
          <section className="builder-block" aria-labelledby="starter-title">
            <h2 id="starter-title">Start with</h2>
            <p className="field-hint">No model on this computer that was measured fits this card, so there is nothing to suggest from them.</p>
            <ul className="model-list">
              <li className="model-card">
                <div className="model-head">
                  <h3>{guide.starter.name}</h3>
                  <span className="chip-tag model-tag-fast">Works on most computers</span>
                </div>
                <p className="model-scores">
                  {guide.starter.note}{" "}
                  <a href={guide.starter.link} target="_blank" rel="noreferrer">
                    The page
                  </a>
                </p>
                <p className="field-hint">
                  {guide.starter.have ? (
                    <>It is on this computer already, listed below as {guide.starter.have}; on this card part of it runs in main memory, which is slower. </>
                  ) : (
                    <>
                      Get it in LM Studio's Discover tab, or run <code>lms get {guide.starter.get}</code>.{" "}
                    </>
                  )}
                  Or measure a model you have, with <strong>Measure it</strong> below.
                </p>
              </li>
            </ul>
          </section>
        )}

        {suggested.length > 0 && (
          <section className="builder-block" aria-labelledby="suggested-title">
            <h2 id="suggested-title">Suggested{guide?.gpu ? ` for ${guide.gpu.memoryGb} GB` : ""}</h2>
            <p className="field-hint">Measured as good at following the story, in BENCH.md or on this computer, and they fit this card.</p>
            <ul className="model-list">{suggested.map(card)}</ul>
          </section>
        )}

        {guide && guide.missing.length > 0 && (
          <section className="builder-block" aria-labelledby="missing-title">
            <h2 id="missing-title">Worth downloading</h2>
            <p className="field-hint">Measured as good, and they would fit, but they are not on this computer. Get them in LM Studio's Discover tab, or from the page.</p>
            <ul className="model-list">
              {guide.missing.map((m) => (
                <li key={m.name} className="model-card">
                  <div className="model-head">
                    <h3>{m.name}</h3>
                    <span className={`chip-tag model-tag-${m.tag}`}>{TAG_LABEL[m.tag as keyof typeof TAG_LABEL] ?? m.tag}</span>
                  </div>
                  <p className="model-scores">
                    {m.note} About {m.fileGb} GB.{" "}
                    {m.link && (
                      <a href={m.link} target="_blank" rel="noreferrer">
                        The page
                      </a>
                    )}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}

        {rest.length > 0 && (
          <section className="builder-block" aria-labelledby="rest-title">
            <h2 id="rest-title">{suggested.length ? "Every other model" : "Models"}</h2>
            <ul className="model-list">{rest.map(card)}</ul>
          </section>
        )}

        {tooBig.length > 0 && (
          <details className="builder-block models-too-big">
            <summary>
              Too large for {guide?.gpu ? `${guide.gpu.memoryGb} GB` : "this card"} ({tooBig.length})
            </summary>
            <p className="field-hint">Most of each would run in main memory, many times slower. They are left out of the lists in Settings.</p>
            <ul className="model-list">{tooBig.map(card)}</ul>
          </details>
        )}
      </section>
    </main>
  );
}
