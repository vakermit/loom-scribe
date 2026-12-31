import type { World } from "../shared/types.ts";
import { type EntityMap, type NewEvent, applyChange, displayValue } from "../server/events.ts";
import { runExtraction, sameFact } from "../server/extract.ts";
import type { Provider } from "../server/providers/types.ts";
import { BENCH_WORLD as SAMPLE_WORLD } from "./world.ts";
import { seedChanges } from "../server/seed.ts";
import { DEFAULT_WORLD_SETTINGS } from "../server/store.ts";
import { getTemplate } from "../server/templates.ts";
import { norm } from "../server/util.ts";
import { type BenchCase, CORPUS } from "./corpus.ts";
import { LONG } from "./long.ts";
import { TIME } from "./time.ts";
import { UNTUNED } from "./untuned.ts";

const template = getTemplate(SAMPLE_WORLD.templateId);

/** The benchmark's world. Its record has no Time entry unless `clock` asks for one: the corpus was written without it. */
export function sampleWorld(clock = false): { world: World; entities: EntityMap } {
  const entities: EntityMap = new Map();
  const changes = seedChanges(template, [...SAMPLE_WORLD.entities, ...(clock ? [{ type: "clock", name: "Now", data: { day: "Day 1", time_of_day: "afternoon" } }] : [])]);
  for (const c of changes) applyChange(entities, "bench", c, template);
  const world: World = {
    id: "bench",
    name: SAMPLE_WORLD.name,
    templateId: template.id,
    premise: SAMPLE_WORLD.premise,
    style: "",
    playerId: changes.find((c) => c.name === SAMPLE_WORLD.player)?.entityId ?? null,
    settings: DEFAULT_WORLD_SETTINGS,
    createdAt: "",
  };
  return { world, entities };
}

const byName = (entities: EntityMap, name: string) => [...entities.values()].find((e) => norm(e.name) === norm(name));

function prepare(c: BenchCase, clock: boolean) {
  const { world, entities } = sampleWorld(clock);
  for (const [name, field, raw] of c.setup ?? []) {
    const e = byName(entities, name);
    if (!e) throw new Error(`Bench case "${c.name}": unknown entity ${name}`);
    const def = template.types[e.type]!.fields[field]!;
    const value = def.kind === "ref" ? (byName(entities, raw)?.id ?? "") : raw;
    applyChange(entities, world.id, { op: "set", entityId: e.id, field, value }, template);
  }
  return { world, entities };
}

function satisfied(exp: NonNullable<BenchCase["expect"]>[number], events: NewEvent[], entities: EntityMap): boolean {
  return events.some(({ change }) => {
    if (exp.create) return change.op === "create" && norm(change.name ?? "").includes(norm(exp.entity));
    const e = entities.get(change.entityId);
    if (!e || !change.field || norm(e.name) !== norm(exp.entity) || change.field !== exp.field) return false;
    const def = template.types[e.type]!.fields[change.field]!;
    if (exp.key && change.key !== (def.keyRefType ? byName(entities, exp.key)?.id : norm(exp.key))) return false;
    if (!exp.value) return true;
    const shown = typeof change.value === "string" && def.kind === "ref" ? displayValue(def, change.value, entities) : String(change.value ?? "");
    return sameFact(shown, exp.value);
  });
}

/** What a run measured, for Loom Scribe to keep and to suggest models from. Counts cover the exchanges that were read. */
export interface BenchResult {
  model: string;
  /** When it was measured. */
  at: string;
  changes: number;
  changesWanted: number;
  conflicts: number;
  conflictsWanted: number;
  secondsPerReading: number;
  failed: number;
  /** Readings done, of how many. */
  read: number;
  total: number;
  /** Why it ended early: too slow in the trial, or stopped by hand. */
  stopped?: "slow" | "cancelled";
}

export interface BenchProgress {
  done: number;
  total: number;
  /** Time spent so far, in ms. */
  ms: number;
  /** In the trial readings, which decide whether the model is quick enough to go on. */
  trial: boolean;
}

/** How many readings open the run as its trial. */
export const TRIAL_READINGS = 3;

/**
 * `clock` puts the Time entry in the record for every exchange, to see what the two extra questions cost the rest of
 * the reading. `timeOnly` reads just the exchanges written for it.
 */
export async function runBench(options: {
  provider: Provider;
  model: string;
  verbose?: boolean;
  clock?: boolean;
  timeOnly?: boolean;
  only?: string;
  limitMs?: number;
  /**
   * The trial: the first readings must be done within this many minutes together, or the run stops there. A model that
   * slow would hold up every reply in play, and a full run of it would take hours. 0 or absent for no trial.
   */
  trialMinutes?: number;
  signal?: AbortSignal;
  onProgress?: (p: BenchProgress) => void;
  log?: (line: string) => void;
}): Promise<BenchResult | null> {
  const log = options.log ?? ((line: string) => console.log(line));
  if (!options.model) {
    log("No model chosen. Pick one in Settings, or pass --model <id>.");
    return null;
  }
  const started = Date.now();
  const trialMs = (options.trialMinutes ?? 0) * 60_000;
  let stopped: BenchResult["stopped"];
  let read = 0;
  log(`Reading ${options.timeOnly ? TIME.length : CORPUS.length} sample exchanges with ${options.model}${options.clock ? ", with the Time entry on record" : ""}\n`);
  let wanted = 0;
  let found = 0;
  let clashWanted = 0;
  let clashFound = 0;
  let extra = 0;
  let extraNewcomer = 0;
  let extraKnown = 0;
  let falseConflicts = 0;
  let failed = 0;
  let quiet = 0;
  let quietClean = 0;
  let needlessRewrites = 0;
  let totalMs = 0;
  let corpusRead = 0;
  let longWanted = 0;
  let longFound = 0;
  let untunedWanted = 0;
  let untunedFound = 0;
  let untunedWrong = 0;
  let untunedMs = 0;
  let timeWanted = 0;
  let timeFound = 0;
  let timeStill = 0;
  let timeMoved = 0;
  let timeExtra = 0;

  const wantedCase = (c: BenchCase) => !options.only || c.name.toLowerCase().includes(options.only.toLowerCase());
  const cases = (options.timeOnly ? TIME : [...CORPUS, ...LONG, ...UNTUNED, ...TIME]).filter(wantedCase);
  for (const c of cases) {
    if (options.signal?.aborted) {
      stopped = "cancelled";
      break;
    }
    const inTrial = trialMs > 0 && read < TRIAL_READINGS;
    const trialLeft = trialMs - (Date.now() - started);
    if (inTrial && trialLeft <= 0) {
      stopped = "slow";
      break;
    }
    options.onProgress?.({ done: read, total: cases.length, ms: Date.now() - started, trial: inTrial });
    const timed = TIME.includes(c);
    const untuned = UNTUNED.includes(c);
    const long = timed || untuned || LONG.includes(c);
    if (c === TIME[0]) log("\nDay and time of day");
    if (c === LONG[0]) log("\nLong replies from real play");
    if (c === UNTUNED[0]) log("\nLong replies the reader was never tuned on");
    const { world, entities } = prepare(c, timed || options.clock === true);
    // In the trial a reading may take only what is left of it, so a model that never answers is not waited on for long.
    const limitMs = inTrial ? Math.min(trialLeft, options.limitMs ?? Infinity) : options.limitMs;
    const result = await runExtraction({ ...options, limitMs, world, template, entities, userText: c.user, replyText: c.reply });
    if (options.signal?.aborted) {
      stopped = "cancelled";
      break;
    }
    if (inTrial && Date.now() - started >= trialMs) {
      stopped = "slow";
      break;
    }
    read++;
    if (!long) (totalMs += result.ms), corpusRead++;
    if (result.error) failed++;

    const hits = (c.expect ?? []).filter((exp) => satisfied(exp, result.events, entities));
    const clashHits = (c.clash ?? []).filter((want) =>
      result.clashes.some((got) => norm(got.entityName) === norm(want.entity) && got.field === template.types[byName(entities, want.entity)!.type]!.fields[want.field]!.label.toLowerCase()),
    );
    const surplus = Math.max(0, result.events.length - hits.length);
    // What nobody asked for is of two kinds. Details of someone or something the reply introduced are mostly fair
    // additions. A change to an entry already on record that was not expected is the kind worth reading.
    const unexpected = result.events.filter((ev) => !(c.expect ?? []).some((exp) => satisfied(exp, [ev], entities)));
    const newcomers = new Set(result.events.filter((ev) => ev.change.op === "create").map((ev) => ev.change.entityId));
    const falseClashes = Math.max(0, result.clashes.length - clashHits.length);
    if (timed) {
      // Only the clock is scored here. A quiet exchange that moves it is the mistake that matters: the narrator would be told the wrong hour.
      const onClock = result.events.filter((ev) => entities.get(ev.change.entityId)?.type === "clock");
      timeWanted += c.expect?.length ?? 0;
      timeFound += hits.length;
      if (!c.expect) {
        timeStill++;
        if (onClock.length > 0) timeMoved++;
      } else timeExtra += onClock.filter((ev) => !(c.expect ?? []).some((exp) => satisfied(exp, [ev], entities))).length;
    } else if (untuned) {
      untunedWanted += c.expect?.length ?? 0;
      untunedFound += hits.length;
      untunedMs += result.ms;
    } else if (long) {
      longWanted += c.expect?.length ?? 0;
      longFound += hits.length;
    } else {
      wanted += c.expect?.length ?? 0;
      found += hits.length;
      clashWanted += c.clash?.length ?? 0;
      clashFound += clashHits.length;
      extra += surplus + falseClashes;
      extraNewcomer += unexpected.filter((ev) => newcomers.has(ev.change.entityId)).length;
      extraKnown += unexpected.filter((ev) => !newcomers.has(ev.change.entityId)).length;
      falseConflicts += falseClashes;
    }
    // The two mistakes that cost the player most: a quiet turn that moves someone or something, and a reply rewritten for nothing.
    const structural = result.events.filter(({ change, status }) => {
      const kind = change.field ? template.types[entities.get(change.entityId)?.type ?? ""]?.fields[change.field]?.kind : undefined;
      return status === "applied" && (change.op === "create" || kind === "ref" || kind === "enum" || kind === "flag");
    });
    // In the untuned set every move, handover and arrival is listed, so a saved one that is not on the list is a mistake.
    // A character the reply names and the record lacks may fairly be added, and so may where that newcomer is.
    // The clock, when it is on record, is scored by its own exchanges and is neither a move nor a handover.
    if (untuned)
      untunedWrong += structural.filter(
        (ev) => ev.change.op !== "create" && entities.has(ev.change.entityId) && entities.get(ev.change.entityId)!.type !== "clock" && !(c.expect ?? []).some((exp) => satisfied(exp, [ev], entities)),
      ).length;
    if (!long && !c.expect && !c.clash) {
      quiet++;
      if (structural.length === 0) quietClean++;
    }
    if (!long) needlessRewrites += Math.max(0, result.clashes.filter((k) => k.policy === "regenerate").length - (c.clash?.length ?? 0));

    const ok = !result.error && hits.length === (c.expect?.length ?? 0) && clashHits.length === (c.clash?.length ?? 0);
    const notes = [
      result.error ? `error: ${result.error}` : "",
      surplus ? `${surplus} extra change${surplus > 1 ? "s" : ""}` : "",
      falseClashes ? `${falseClashes} false conflict${falseClashes > 1 ? "s" : ""}` : "",
    ].filter(Boolean);
    log(`${ok ? "PASS" : "MISS"}  ${c.name.padEnd(36)} ${String(result.ms).padStart(6)} ms  ${notes.join(", ")}`);
    if (options.verbose || !ok) {
      for (const e of result.events) log(`        ${e.status === "pending" ? "held " : unexpected.includes(e) ? "extra" : "saved"} ${JSON.stringify(e.change)}`);
      for (const k of result.clashes) log(`        clash ${k.entityName} ${k.field}: record "${k.known}", text "${k.stated}"`);
      for (const d of result.dropped) log(`        drop  ${d.reason}: ${JSON.stringify(d.item)}`);
    }
    if (options.verbose) log(`        raw   ${result.raw.replace(/\s+/g, " ")}`);
  }

  const result: BenchResult = {
    model: options.model,
    at: new Date().toISOString(),
    changes: found,
    changesWanted: wanted,
    conflicts: clashFound,
    conflictsWanted: clashWanted,
    secondsPerReading: Math.round(totalMs / Math.max(1, corpusRead) / 100) / 10,
    failed,
    read,
    total: cases.length,
    ...(stopped ? { stopped } : {}),
  };
  options.onProgress?.({ done: read, total: cases.length, ms: Date.now() - started, trial: false });
  if (stopped === "slow") {
    log(`\nStopped: the first ${TRIAL_READINGS} readings took longer than ${options.trialMinutes} minutes together. A model this slow would hold up every reply.`);
    return result;
  }
  if (stopped === "cancelled") log(`\nStopped by hand after ${read} of ${cases.length} readings. The figures below cover those.`);
  const pct = (a: number, b: number) => (b === 0 ? "n/a" : `${Math.round((100 * a) / b)}%`);
  const clockLine = `Day and time of day:      ${timeFound}/${timeWanted} changes found (${pct(timeFound, timeWanted)}), ${timeExtra} wrong changes to the clock, clock moved in ${timeMoved} of ${timeStill} exchanges where time is only spoken of`;
  if (options.timeOnly) {
    log(`\n${clockLine}`);
    return result;
  }
  log(`\nExpected changes found:   ${found}/${wanted} (${pct(found, wanted)})`);
  log(`Conflicts caught:         ${clashFound}/${clashWanted} (${pct(clashFound, clashWanted)})`);
  log(`Unasked-for proposals:    ${extra} across ${CORPUS.length} exchanges`);
  log(`  about a newcomer:       ${extraNewcomer} (someone or something the reply introduced, and its details)`);
  log(`  about a known entry:    ${extraKnown}`);
  log(`  false conflicts:        ${falseConflicts}`);
  log(`Quiet turns left alone:   ${quietClean}/${quiet} (no false move, handover or arrival)`);
  log(`Needless rewrites:        ${needlessRewrites}`);
  log(`Average time per reading: ${Math.round(totalMs / Math.max(1, corpusRead))} ms`);
  log(`In long replies:          ${longFound}/${longWanted} expected changes found (${pct(longFound, longWanted)})`);
  log(`In untuned long replies:  ${untunedFound}/${untunedWanted} expected changes found (${pct(untunedFound, untunedWanted)}), ${untunedWrong} wrong moves or handovers saved, ${Math.round(untunedMs / UNTUNED.length)} ms a reading`);
  log(clockLine);
  if (failed) log(`Readings that failed:     ${failed}`);
  log("\nExtra proposals are not always wrong; run with --verbose to read them.");
  return result;
}
