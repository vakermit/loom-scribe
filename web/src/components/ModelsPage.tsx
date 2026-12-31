import { useCallback, useEffect, useState } from "react";
import type { GuideModel, ModelGuide } from "../../../src/shared/types.ts";
import { TAG_LABEL } from "../../../src/shared/catalog.ts";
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
  const saveGpu = () => act("Saving…", async () => setSettings(await api.saveSettings({ gpuMemoryGb: Number(gpuInput) || 0 })));

  const jobsOf = (id: string) => (settings ? (Object.keys(JOB_LABEL) as Job[]).filter((j) => settings[j] === id || (j === "extractModel" && !settings.extractModel && settings.chatModel === id)) : []);
  const models = guide?.models ?? [];
  const suggested = models.filter((m) => m.suggested);
  const rest = models.filter((m) => !m.suggested);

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
            {m.tested.note} {m.tested.changes}/32 changes found, {m.tested.conflicts}/9 conflicts caught, {m.tested.secondsPerReading} seconds a reading.
          </p>
        ) : (
          !isEmbedding(m) && <p className="field-hint">Not measured. BENCH.md says how to measure it.</p>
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
          {guide?.canLoad && m.onDisk && (
            <>
              <button type="button" className="btn btn-quiet" disabled={!!busy || (m.loaded && m.contextLength === context)} onClick={() => void load(m)}>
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
          {guide && !guide.canLoad && <p className="field-hint">Loom Scribe loads models itself only from LM Studio on this computer, with its command line (lms). Load them in your model server instead.</p>}
        </section>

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
                  To measure a model you have instead, run{" "}
                  <code>loom-scribe bench --model &lt;id&gt;</code> with it loaded (BENCH.md says what the figures mean).
                </p>
              </li>
            </ul>
          </section>
        )}

        {suggested.length > 0 && (
          <section className="builder-block" aria-labelledby="suggested-title">
            <h2 id="suggested-title">Suggested{guide?.gpu ? ` for ${guide.gpu.memoryGb} GB` : ""}</h2>
            <p className="field-hint">Measured as good at following the story (BENCH.md), and they fit this card.</p>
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
      </section>
    </main>
  );
}
