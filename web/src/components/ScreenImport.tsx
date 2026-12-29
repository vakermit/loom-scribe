import { useEffect, useMemo, useRef, useState } from "react";
import type { AdventureDraft, ModelInfo } from "../../../src/shared/types.ts";
import { type ChatLine, nameBySide, speakersOf, stitch } from "../../../src/shared/transcript.ts";
import { api, errorText } from "../api.ts";

type Work = (what: string, job: (signal: AbortSignal, say: (what: string) => void) => Promise<AdventureDraft | void>) => Promise<boolean>;

interface Shot {
  key: string;
  file: File;
  url: string;
  /** What the model read from it; absent until read. */
  lines?: ChatLine[];
  error?: string;
}

const MAX_SHOTS = 30;
/** Pictures are made at most this many pixels on their long side before they are sent: enough to read, small to send. */
const MAX_SIDE = 2048;

/** A picture as a JPEG data URL, made smaller first if it is very large. */
async function toDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.9);
}

/**
 * Importing a chat from screenshots: add them and put them in order, have a model that reads images copy each one,
 * check the joined chat and say which speaker is you, then build a world from it as from a sketch.
 * Nothing is kept on the server until the last step, and the pictures never are.
 */
export function ScreenImport({ busy, work, into, templateId }: { busy: boolean; work: Work; into: string; templateId: string }) {
  const [shots, setShots] = useState<Shot[]>([]);
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [visionModel, setVisionModel] = useState("");
  const [lines, setLines] = useState<ChatLine[] | null>(null);
  const [repeated, setRepeated] = useState(0);
  const [me, setMe] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    void api.settings().then((s) => setVisionModel(s.visionModel), () => undefined);
    void api.models().then(setModels, () => setModels([]));
  }, []);
  // The previews' object URLs are let go when the page closes.
  const shown = useRef(shots);
  shown.current = shots;
  useEffect(() => () => shown.current.forEach((s) => URL.revokeObjectURL(s.url)), []);

  const readers = useMemo(() => (models ?? []).filter((m) => m.kind === "vlm"), [models]);
  const others = useMemo(() => (models ?? []).filter((m) => m.kind !== "vlm" && m.kind !== "embeddings"), [models]);
  const speakers = useMemo(() => speakersOf(lines ?? []), [lines]);

  const add = (files: FileList | null) => {
    if (!files) return;
    const added = [...files]
      .filter((f) => f.type.startsWith("image/"))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || a.lastModified - b.lastModified)
      .map((file) => ({ key: `${file.name}-${file.lastModified}-${Math.random()}`, file, url: URL.createObjectURL(file) }));
    setShots((s) => [...s, ...added].slice(0, MAX_SHOTS));
    setLines(null);
  };
  const move = (i: number, by: number) =>
    setShots((s) => {
      const next = [...s];
      const [x] = next.splice(i, 1);
      next.splice(Math.max(0, Math.min(next.length, i + by)), 0, x!);
      return next;
    });

  const chooseModel = async (id: string) => {
    setVisionModel(id);
    try {
      await api.saveSettings({ visionModel: id });
    } catch (err) {
      setError(errorText(err));
    }
  };

  /** The chat joined again from every screenshot's reading. Edits made to the joined chat are let go. */
  const join = (all: Shot[]) => {
    const joined = stitch(all.map((s) => s.lines ?? []));
    const named = nameBySide(joined.lines);
    setLines(named);
    setRepeated(joined.repeated);
    if (!speakersOf(named).some((s) => s.name === me)) setMe("");
  };

  const readShot = async (shot: Shot, signal: AbortSignal): Promise<Shot> => {
    try {
      const { lines: read } = await api.readScreen(await toDataUrl(shot.file), signal);
      return { ...shot, lines: read, error: undefined };
    } catch (err) {
      if (signal.aborted) throw err;
      return { ...shot, lines: [], error: errorText(err) };
    }
  };

  const readAll = () =>
    work("Reading the screenshots…", async (signal, say) => {
      setError("");
      const done: Shot[] = [];
      for (const [i, shot] of shots.entries()) {
        say(`Reading ${i + 1} of ${shots.length}…`);
        done.push(await readShot(shot, signal));
        setShots([...done, ...shots.slice(i + 1)]);
      }
      join(done);
    });

  const readAgain = (i: number) =>
    work(`Reading screenshot ${i + 1} again…`, async (signal) => {
      const next = [...shots];
      next[i] = await readShot(shots[i]!, signal);
      setShots(next);
      if (next.every((s) => s.lines)) join(next);
    });

  const rename = (from: string, to: string) => {
    setLines((ls) => (ls ?? []).map((l) => (l.speaker === from ? { ...l, speaker: to } : l)));
    if (me === from) setMe(to);
  };

  const build = () => {
    const transcript = (lines ?? []).map((l) => ({ speaker: l.speaker.trim(), text: l.text.trim() })).filter((l) => l.text);
    return work("Reading the chat…", (signal) => api.startDraft({ transcript, player: me, worldId: into || undefined, templateId: into ? undefined : templateId }, signal));
  };

  const failed = shots.filter((s) => s.error);

  return (
    <div className="screen-import">
      <p className="remote-plain">
        Add the screenshots of a roleplay from any app, in order. A model that reads images copies the chat out of each one, the pages are joined where they overlap, and you check it before the builder plans a
        world that carries on from where the chat ends. The pictures are not kept.
      </p>

      <label className="field">
        <span className="field-label">Model that reads images</span>
        <select value={visionModel} onChange={(e) => void chooseModel(e.target.value)} disabled={busy}>
          <option value="">Choose one…</option>
          {readers.length > 0 && (
            <optgroup label="Reads images">
              {readers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id}
                  {m.loaded ? " (loaded)" : ""}
                </option>
              ))}
            </optgroup>
          )}
          {others.length > 0 && (
            <optgroup label="Others (may not read images)">
              {others.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <span className="field-hint">
          {models && readers.length === 0
            ? "LM Studio lists no model that reads images. A small one such as GLM-4.6V Flash or Gemma 4 E4B does the job."
            : "It only reads the screenshots; the story is still written by your chat model. On a 16 GB card LM Studio may swap one out for the other, which takes a moment."}
        </span>
      </label>

      <label className="field">
        <span className="field-label">Screenshots</span>
        <input type="file" accept="image/png,image/jpeg,image/webp" multiple disabled={busy} onChange={(e) => (add(e.target.files), (e.target.value = ""))} />
        <span className="field-hint">Up to {MAX_SHOTS}. They start in the order of their file names; move them if that is wrong. Top of the chat first.</span>
      </label>

      {shots.length > 0 && (
        <ol className="screen-list">
          {shots.map((s, i) => (
            <li key={s.key}>
              <a href={s.url} target="_blank" rel="noreferrer" title="Open the screenshot">
                <img src={s.url} alt={`Screenshot ${i + 1}`} />
              </a>
              <span className="screen-name">{s.file.name}</span>
              <span className="field-hint">{s.error ? s.error : s.lines ? `${s.lines.length} message${s.lines.length === 1 ? "" : "s"}` : "Not read yet"}</span>
              <span className="screen-moves">
                {s.lines && (
                  <button type="button" className="link-btn" disabled={busy} onClick={() => void readAgain(i)} title="Fewer messages than the screenshot shows? A small model misses some now and then.">
                    Read again
                  </button>
                )}
                <button type="button" className="link-btn" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label={`Move ${s.file.name} up`}>
                  ↑
                </button>
                <button type="button" className="link-btn" disabled={busy || i === shots.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${s.file.name} down`}>
                  ↓
                </button>
                <button type="button" className="link-btn" disabled={busy} onClick={() => (setShots(shots.filter((x) => x !== s)), setLines(null))} aria-label={`Take out ${s.file.name}`}>
                  Take out
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}

      {error && <p className="banner-inline">{error}</p>}
      <div className="create-actions">
        <button type="button" className="btn btn-primary" disabled={busy || shots.length === 0 || !visionModel} onClick={() => void readAll()}>
          {lines ? "Read them again" : `Read ${shots.length || ""} screenshot${shots.length === 1 ? "" : "s"}`}
        </button>
        <a className="btn btn-quiet" href="/">
          Cancel
        </a>
      </div>

      {lines && (
        <section className="builder-block" aria-labelledby="chat-title">
          <h2 id="chat-title">The chat</h2>
          <p className="field-hint">
            {lines.length} messages from {shots.length} screenshots{repeated ? `; ${repeated} that two screenshots both showed were kept once` : ""}.
            {failed.length ? ` ${failed.length} could not be read and are left out.` : ""} Check it against the screenshots: a small model misses a message now and then (use Read again on that screenshot) or
            misreads a word or a name. Reading again starts the chat afresh from the screenshots.
          </p>

          <fieldset className="field">
            <legend className="field-label">Who is who</legend>
            <p className="field-hint">Rename a speaker everywhere at once (a model writes "left" or "right" where the app shows no name), and choose which one is you.</p>
            <div className="screen-speakers">
              {speakers.map((s) => (
                <div key={s.name} className="screen-speaker">
                  <input type="radio" name="me" checked={me === s.name} onChange={() => setMe(s.name)} aria-label={`${s.name} is me`} />
                  <input type="text" defaultValue={s.name} key={s.name} aria-label={`Rename ${s.name}`} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== s.name && rename(s.name, e.target.value.trim())} />
                  <span className="field-hint">
                    {s.lines} line{s.lines === 1 ? "" : "s"}
                    {me === s.name ? ", you" : ""}
                  </span>
                </div>
              ))}
            </div>
          </fieldset>

          <ol className="screen-lines">
            {lines.map((l, i) => (
              <li key={i}>
                <select value={l.speaker} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, speaker: e.target.value } : x)))} aria-label={`Who says line ${i + 1}`}>
                  {!speakers.some((s) => s.name === l.speaker) && <option value={l.speaker}>{l.speaker || "(nobody)"}</option>}
                  {speakers.map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <textarea rows={Math.min(8, Math.max(2, Math.ceil(l.text.length / 90)))} value={l.text} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} aria-label={`Line ${i + 1}`} />
                <span className="screen-line-actions">
                  {i > 0 && (
                    <button type="button" className="link-btn" onClick={() => setLines([...lines.slice(0, i - 1), { ...lines[i - 1]!, text: `${lines[i - 1]!.text}\n\n${l.text}` }, ...lines.slice(i + 1)])}>
                      Join to the one above
                    </button>
                  )}
                  <button type="button" className="link-btn" onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                    Take out
                  </button>
                </span>
              </li>
            ))}
          </ol>

          <div className="create-actions">
            <button type="button" className="btn btn-primary" disabled={busy || !me || lines.length === 0} onClick={() => void build()}>
              Build from this chat
            </button>
            {!me && <span className="field-hint">Choose which speaker is you first.</span>}
          </div>
        </section>
      )}
    </div>
  );
}
