import type { GuideModel, ModelGuide, ModelInfo } from "../../../src/shared/types.ts";
import { TAG_LABEL } from "../../../src/shared/catalog.ts";

const isEmbedding = (kind?: string) => (kind ?? "").toLowerCase().includes("embed");

/** How a model reads in a list: its measured name and what it is good for, or its id, and whether it is loaded. */
export function guideLabel(m: GuideModel): string {
  const notes = [
    m.tested ? `${TAG_LABEL[m.tested.tag].toLowerCase()}, ${m.tested.secondsPerReading} s a reading` : "",
    m.fits === "tight" ? "only just fits" : m.fits === "no" ? "too big for this card" : "",
    m.loaded ? (m.contextLength ? `loaded at ${m.contextLength.toLocaleString()}` : "loaded") : "",
  ].filter(Boolean);
  const name = m.tested ? `${m.tested.name}${m.tested.name.toLowerCase().replace(/\W/g, "") === m.id.toLowerCase().replace(/\W/g, "") ? "" : ` (${m.id})`}` : m.id;
  return notes.length ? `${name} · ${notes.join(" · ")}` : name;
}

/**
 * A model list for one job: the suggested models (measured as good, and they fit this card), then, when asked for,
 * every other model. Without a guide (a server that is not answering) it is the plain list, or a box to type an id.
 */
export function ModelPicker(props: {
  id: string;
  value: string;
  onChange: (id: string) => void;
  emptyLabel: string;
  guide: ModelGuide | null;
  models: ModelInfo[] | null;
  showAll: boolean;
  embeddings?: boolean;
}) {
  const { id, value, onChange, emptyLabel, guide, models, showAll, embeddings = false } = props;
  if (!guide && !models) return <input id={id} type="text" value={value} placeholder="model id" onChange={(e) => onChange(e.target.value)} />;
  const all: GuideModel[] = guide?.models ?? (models ?? []).map((m) => ({ id: m.id, kind: m.kind, loaded: !!m.loaded, contextLength: m.contextLength, onDisk: false, suggested: false }));
  const forJob = all.filter((m) => (embeddings ? isEmbedding(m.kind) || !m.kind : !isEmbedding(m.kind)));
  const suggested = embeddings ? [] : forJob.filter((m) => m.suggested);
  // With nothing to suggest (no measured model on this computer), every model is shown.
  const everything = showAll || suggested.length === 0;
  // A model too large for the card is left out: most of it would run in main memory. The one chosen is still listed, below.
  const rest = forJob.filter((m) => !suggested.includes(m) && m.fits !== "no");
  const shown = new Set([...suggested, ...(everything ? rest : [])].map((m) => m.id));
  const chosen = value && !shown.has(value) ? all.find((m) => m.id === value) : undefined;
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{emptyLabel}</option>
      {value && !shown.has(value) && <option value={value}>{chosen ? guideLabel(chosen) : `${value} (not listed)`}</option>}
      {suggested.length > 0 && (
        <optgroup label={guide?.gpu ? `Suggested for ${guide.gpu.memoryGb} GB` : "Suggested"}>
          {suggested.map((m) => (
            <option key={m.id} value={m.id}>
              {guideLabel(m)}
            </option>
          ))}
        </optgroup>
      )}
      {everything && rest.length > 0 && (
        <optgroup label={suggested.length ? "Every other model" : "Models"}>
          {rest.map((m) => (
            <option key={m.id} value={m.id}>
              {guideLabel(m)}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}
