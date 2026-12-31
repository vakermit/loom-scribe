/**
 * What the model lists show: every model the server offers or LM Studio has on disk, what was measured of it, and
 * whether it fits this machine's card. Loading and unloading go through LM Studio's command line, and only for
 * LM Studio on this computer: a model server elsewhere loads its own models.
 */
import type { BenchResult } from "../bench/run.ts";
import { CATALOG, STARTER, SUGGESTED_TAGS, findInCatalog, fits, tagFor, type ModelTag } from "../shared/catalog.ts";
import type { GuideModel, ModelGuide } from "../shared/types.ts";
import type { LmsModel } from "../launcher.ts";
import type { Gpu } from "./gpu.ts";
import type { Provider } from "./providers/types.ts";
import { HttpError } from "./util.ts";

/** The part of the lms helper the app uses, so tests can give a pretend one. */
export interface LmsLike {
  /** With wake, LM Studio is asked even when it is closed, which starts it: for loading a model, which needs it. */
  onDisk(wake?: boolean): Promise<LmsModel[]>;
  loaded(): Promise<LmsModel[]>;
  load(key: string, contextLength?: number): Promise<{ code: number; out: string }>;
  unload(key: string): Promise<boolean>;
  /** What `lms link status` says. */
  linkStatus?(): Promise<string>;
}

const ORDER: Record<ModelTag, number> = { best: 0, fast: 1, good: 2, slow: 3, weak: 4 };
const GB = 1024 ** 3;

/** What a run on this computer says of a model, when it read enough to judge by: at least half the changes asked for. */
function testedHere(r: BenchResult, name: string, note: string): GuideModel["tested"] | undefined {
  const figures = { changes: r.changes, conflicts: r.conflicts, secondsPerReading: r.secondsPerReading, here: true, ...(r.changesWanted !== 32 || r.conflictsWanted !== 9 ? { changesWanted: r.changesWanted, conflictsWanted: r.conflictsWanted } : {}) };
  if (r.stopped === "slow") return { name, tag: "slow", note: "Too slow on this computer: its first readings ran past the time allowed, so it would hold up every reply.", ...figures };
  if (r.changesWanted < 16) return undefined;
  const when = new Date(r.at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  return { name, tag: tagFor(r), note: `Measured on this computer on ${when}${r.stopped ? `, ${r.read} of ${r.total} readings` : ""}.${note ? ` ${note}` : ""}`, ...figures };
}

export async function modelGuide(deps: { provider: Provider; lms?: LmsLike; gpu: ModelGuide["gpu"]; measured?: Record<string, BenchResult> }): Promise<Omit<ModelGuide, "canLoad">> {
  const [served, disk, inMemory] = await Promise.all([
    deps.provider.listModels().catch(() => []),
    deps.lms?.onDisk().catch(() => []) ?? [],
    deps.lms?.loaded().catch(() => []) ?? [],
  ]);
  const byId = new Map<string, GuideModel>();
  const get = (id: string) => byId.get(id) ?? byId.set(id, { id, loaded: false, onDisk: false, suggested: false }).get(id)!;
  for (const m of served) {
    const g = get(m.id);
    g.kind = m.kind;
    g.loaded = !!m.loaded;
    if (m.loaded && m.contextLength) g.contextLength = m.contextLength;
  }
  for (const m of disk) {
    const g = get(m.key);
    g.onDisk = true;
    if (m.sizeBytes) g.sizeGb = Math.round((m.sizeBytes / GB) * 10) / 10;
    g.kind ??= m.type === "embedding" ? "embeddings" : m.vision ? "vlm" : "llm";
  }
  for (const m of inMemory) {
    // Loaded under another name ("story" for story-12b, or "story-12b:2" for a second copy): it is the file's model that is loaded.
    const g = get(m.modelKey && byId.has(m.modelKey) ? m.modelKey : m.key);
    g.loaded = true;
    if (m.contextLength) g.contextLength = m.contextLength;
  }
  const gpuGb = deps.gpu?.memoryGb;
  for (const g of byId.values()) {
    const entry = findInCatalog(g.id);
    if (entry) g.tested = { name: entry.name, tag: entry.tag, note: entry.note, changes: entry.changes, conflicts: entry.conflicts, secondsPerReading: entry.secondsPerReading };
    // A run on this computer outranks BENCH.md: it is this card's speed, and it may be a model BENCH.md never measured.
    const here = deps.measured?.[g.id];
    if (here) {
      const { model: _m, at, read, total, stopped, changes, changesWanted, conflicts, conflictsWanted, secondsPerReading, failed } = here;
      g.measured = { at, read, total, ...(stopped ? { stopped } : {}), changes, changesWanted, conflicts, conflictsWanted, secondsPerReading, failed };
      g.tested = testedHere(here, entry?.name ?? g.id, entry?.note ?? "") ?? g.tested;
    }
    if (g.sizeGb && gpuGb) g.fits = fits(g.sizeGb, gpuGb);
    g.suggested = !!g.tested && SUGGESTED_TAGS.has(g.tested.tag) && g.fits !== "no" && g.kind !== "embeddings";
  }
  const models = [...byId.values()].sort(
    (a, b) =>
      Number(b.suggested) - Number(a.suggested) ||
      (a.tested ? ORDER[a.tested.tag] : 9) - (b.tested ? ORDER[b.tested.tag] : 9) ||
      Number(b.loaded) - Number(a.loaded) ||
      a.id.localeCompare(b.id),
  );
  const missing = CATALOG.filter((e) => SUGGESTED_TAGS.has(e.tag) && e.link && (!gpuGb || fits(e.fileGb, gpuGb) !== "no") && !models.some((m) => e.match.test(m.id))).map((e) => ({
    name: e.name,
    tag: e.tag,
    note: e.note,
    link: e.link,
    fileGb: e.fileGb,
  }));
  // Nothing measured to suggest: the starter, rather than an empty list. It is then not listed again among the missing.
  const have = models.find((m) => m.tested?.name === STARTER.name && m.onDisk)?.id;
  const starter = models.some((m) => m.suggested) ? undefined : { ...STARTER, ...(have ? { have } : {}) };
  return { gpu: deps.gpu, models, missing: starter ? missing.filter((m) => m.name !== STARTER.name) : missing, ...(starter ? { starter } : {}) };
}

/**
 * Loads a model on disk with a context length, first unloading the models named in `unload` that are loaded (the
 * one it takes over from, on a card with room for one). A model already loaded with that context is left as it is;
 * one loaded with another is loaded again.
 */
export async function loadModel(lms: LmsLike, input: { id: unknown; contextLength?: unknown; unload?: unknown }): Promise<void> {
  // Loading is asked for, so LM Studio is started if it is closed.
  const disk = await lms.onDisk(true);
  const id = typeof input.id === "string" ? input.id : "";
  if (!disk.some((m) => m.key === id)) throw new HttpError(404, `LM Studio has no model "${id}" on this computer`);
  const context = typeof input.contextLength === "number" && Number.isFinite(input.contextLength) ? Math.min(262144, Math.max(512, Math.round(input.contextLength))) : undefined;
  const loaded = await lms.loaded();
  const isOf = (m: LmsModel, key: string) => m.key === key || m.modelKey === key;
  const now = loaded.find((m) => isOf(m, id));
  if (now && (!context || now.contextLength === context)) return;
  const away = Array.isArray(input.unload) ? input.unload.filter((k): k is string => typeof k === "string" && k !== id) : [];
  for (const key of away) for (const m of loaded.filter((l) => isOf(l, key))) await lms.unload(m.key);
  if (now) await lms.unload(now.key);
  const { code, out } = await lms.load(id, context);
  if (code !== 0) {
    const why = out.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? "";
    throw new HttpError(502, `LM Studio could not load ${id}${why ? `: ${why}` : ""}. It may not fit beside what is loaded already.`);
  }
}

export async function unloadModel(lms: LmsLike, id: unknown): Promise<void> {
  const loaded = await lms.loaded();
  const found = loaded.filter((m) => typeof id === "string" && (m.key === id || m.modelKey === id));
  for (const m of found) if (!(await lms.unload(m.key))) throw new HttpError(502, `LM Studio could not unload ${String(id)}`);
}

export type { Gpu };
