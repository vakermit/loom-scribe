/**
 * The models measured in BENCH.md, so the model lists can say which are worth choosing. Each is matched by its
 * LM Studio key, which carries the model's name whatever the file. Add a model here when it is benchmarked, with the
 * figures from BENCH.md; nothing else decides what is suggested.
 */
export type ModelTag = "best" | "fast" | "good" | "slow" | "weak";

export interface CatalogEntry {
  /** Matched against the model's key, case ignored. */
  match: RegExp;
  name: string;
  tag: ModelTag;
  /** One plain line on what it is good for. */
  note: string;
  /** From BENCH.md's results table. */
  changes: number;
  conflicts: number;
  secondsPerReading: number;
  /** Where to get it, for a model not on this computer, where the model guide names a page. */
  link?: string;
  /** The size of the file that was measured or suggested. */
  fileGb: number;
}

export const TAG_LABEL: Record<ModelTag, string> = {
  best: "Best reader",
  fast: "Fastest",
  good: "Good",
  slow: "Slow",
  weak: "Reads poorly",
};

/** Tags worth suggesting. A slow or weak model is still listed under every model, with its figures. */
export const SUGGESTED_TAGS: ReadonlySet<ModelTag> = new Set(["best", "fast", "good"]);

export const CATALOG: CatalogEntry[] = [
  {
    match: /weirdcompound/i,
    name: "WeirdCompound v1.7 24B",
    tag: "best",
    note: "The best reader measured: every change and every conflict.",
    changes: 32,
    conflicts: 9,
    secondsPerReading: 14.4,
    link: "https://huggingface.co/mradermacher/WeirdCompound-v1.7-24b-i1-GGUF",
    fileGb: 13.5,
  },
  {
    match: /violet[-_ ]?lotus/i,
    name: "MN Violet Lotus 12B",
    tag: "fast",
    note: "Nearly as good, and more than three times quicker.",
    changes: 30,
    conflicts: 8,
    secondsPerReading: 4.0,
    link: "https://huggingface.co/mradermacher/MN-Violet-Lotus-12B-i1-GGUF",
    fileGb: 7.1,
  },
  {
    match: /violet[-_ ]?twilight/i,
    name: "Violet Twilight v0.2 12B",
    tag: "good",
    note: "Another Mistral Nemo 12B, with a different voice.",
    changes: 29,
    conflicts: 7,
    secondsPerReading: 6.1,
    link: "https://huggingface.co/Epiculous/Violet_Twilight-v0.2-GGUF",
    fileGb: 7.1,
  },
  {
    match: /qwen3-30b-a3b.*abliterat/i,
    name: "Qwen3 30B-A3B abliterated",
    tag: "good",
    note: "Catches every conflict and reads long replies best, but thinks first: 20 seconds a reading.",
    changes: 27,
    conflicts: 9,
    secondsPerReading: 20.6,
    link: "https://huggingface.co/mradermacher/Qwen3-30B-A3B-abliterated-erotic-i1-GGUF",
    fileGb: 18.6,
  },
  {
    match: /gemma-4-12b.*obliterat/i,
    name: "Gemma 4 12B obliterated",
    tag: "slow",
    note: "Reads well, but thinks for about a minute each time.",
    changes: 29,
    conflicts: 7,
    secondsPerReading: 62.7,
    fileGb: 7.3,
  },
  {
    match: /muse-glimmer/i,
    name: "Muse Glimmer 1.5 28B",
    tag: "slow",
    note: "Too slow on 16 GB: about five minutes a reading.",
    changes: 11,
    conflicts: 4,
    secondsPerReading: 290.9,
    fileGb: 17.4,
  },
  {
    match: /omega-arsenal-26b-a4b/i,
    name: "Omega Arsenal Final 26B-A4B",
    tag: "slow",
    note: "Thinks for over a minute, and a quarter of its readings come to nothing.",
    changes: 22,
    conflicts: 7,
    secondsPerReading: 85.7,
    fileGb: 14.2,
  },
  {
    match: /omega-arsenal-12b/i,
    name: "Omega Arsenal 12B",
    tag: "slow",
    note: "Thinks for about two minutes, and most of its readings come to nothing.",
    changes: 15,
    conflicts: 2,
    secondsPerReading: 127.3,
    fileGb: 7.0,
  },
  {
    match: /dark-craving-26b-a4b/i,
    name: "Dark Craving v3.0 26B-A4B",
    tag: "slow",
    note: "Thinks for about two minutes, and most of its readings come to nothing.",
    changes: 14,
    conflicts: 3,
    secondsPerReading: 130.5,
    fileGb: 13.7,
  },
  {
    match: /gemma-4-e4b.*obliterat/i,
    name: "Gemma 4 E4B obliterated",
    tag: "weak",
    note: "Small and quick, but misses about half of what changes.",
    changes: 17,
    conflicts: 5,
    secondsPerReading: 4.9,
    link: "https://huggingface.co/OBLITERATUS/gemma-4-E4B-it-OBLITERATED",
    fileGb: 5.3,
  },
  {
    match: /dolphin-2\.9-llama-?3/i,
    name: "Dolphin 2.9 Llama 3 8B",
    tag: "weak",
    note: "Misses most of what changes.",
    changes: 11,
    conflicts: 7,
    secondsPerReading: 4.6,
    fileGb: 4.9,
  },
  {
    match: /nous-hermes-2-mistral/i,
    name: "Nous Hermes 2 Mistral DPO 7B",
    tag: "weak",
    note: "Misses most of what changes, and rewrites what it should leave.",
    changes: 10,
    conflicts: 7,
    secondsPerReading: 1.2,
    fileGb: 4.4,
  },
];

/**
 * The model to start with when nothing on the computer has been measured: small, quick, and among the best readers
 * measured. It fits a 12 GB card at Q4, an 8 GB card as i1-IQ3_M, and runs on less with part of it in main memory.
 */
export const STARTER = {
  name: "MN Violet Lotus 12B",
  note: "Small, quick and one of the best readers measured. About 7 GB at Q4_K_S; on an 8 GB card take i1-IQ3_M (5.7 GB).",
  link: "https://huggingface.co/mradermacher/MN-Violet-Lotus-12B-i1-GGUF",
  get: "mradermacher/MN-Violet-Lotus-12B-GGUF",
  fileGb: 7.1,
};

/** Minutes the first readings of a benchmark run may take together before the model is called too slow. */
export const DEFAULT_TRIAL_MINUTES = 8;

/** A tag from benchmark figures, by the rules the catalog's own entries follow. */
export function tagFor(r: { changes: number; changesWanted: number; conflicts: number; conflictsWanted: number; secondsPerReading: number }): ModelTag {
  // Scaled to the full corpus of 32 changes and 9 conflicts, so a run cut short is judged on the same terms.
  const changes = (32 * r.changes) / Math.max(1, r.changesWanted);
  const conflicts = (9 * r.conflicts) / Math.max(1, r.conflictsWanted);
  // Too slow for play outweighs everything else: every reply would wait on it.
  if (r.secondsPerReading > 25) return "slow";
  if (!(changes >= 29 || (changes >= 27 && conflicts >= 9))) return "weak";
  if (changes >= 32 && conflicts >= 9 && r.secondsPerReading < 14.4) return "best";
  return changes >= 29 && r.secondsPerReading <= 6 ? "fast" : "good";
}

export const findInCatalog = (id: string): CatalogEntry | undefined => CATALOG.find((e) => e.match.test(id));

export type Fit = "yes" | "tight" | "no";

/**
 * Whether a model file fits the card with a context of this many tokens. The cache is reckoned at 1.25 GB for 8K,
 * as for the Mistral 12B and 24B models measured (docs/models.md), plus half a GB for LM Studio's own use. "tight" is
 * up to a GB and a half over: LM Studio keeps a few layers in main memory, and those run slower.
 */
export function fits(fileGb: number, gpuGb: number, contextLength = 8192): Fit {
  const need = fileGb + 1.25 * (contextLength / 8192) + 0.5;
  if (need <= gpuGb) return "yes";
  return need <= gpuGb + 1.5 ? "tight" : "no";
}
