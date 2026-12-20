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

const template = getTemplate(SAMPLE_WORLD.templateId);

export function sampleWorld(): { world: World; entities: EntityMap } {
  const entities: EntityMap = new Map();
  const changes = seedChanges(template, SAMPLE_WORLD.entities);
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

function prepare(c: BenchCase) {
  const { world, entities } = sampleWorld();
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

export async function runBench(options: { provider: Provider; model: string; verbose?: boolean }): Promise<boolean> {
  if (!options.model) {
    console.error("No model chosen. Pick one in Settings, or pass --model <id>.");
    return false;
  }
  console.log(`Reading ${CORPUS.length} sample exchanges with ${options.model}\n`);
  let wanted = 0;
  let found = 0;
  let clashWanted = 0;
  let clashFound = 0;
  let extra = 0;
  let failed = 0;
  let quiet = 0;
  let quietClean = 0;
  let needlessRewrites = 0;
  let totalMs = 0;
  let longWanted = 0;
  let longFound = 0;

  for (const c of [...CORPUS, ...LONG]) {
    const long = LONG.includes(c);
    if (c === LONG[0]) console.log("\nLong replies from real play");
    const { world, entities } = prepare(c);
    const result = await runExtraction({ ...options, world, template, entities, userText: c.user, replyText: c.reply });
    if (!long) totalMs += result.ms;
    if (result.error) failed++;

    const hits = (c.expect ?? []).filter((exp) => satisfied(exp, result.events, entities));
    const clashHits = (c.clash ?? []).filter((want) =>
      result.clashes.some((got) => norm(got.entityName) === norm(want.entity) && got.field === template.types[byName(entities, want.entity)!.type]!.fields[want.field]!.label.toLowerCase()),
    );
    const surplus = Math.max(0, result.events.length - hits.length);
    const falseClashes = Math.max(0, result.clashes.length - clashHits.length);
    if (long) {
      longWanted += c.expect?.length ?? 0;
      longFound += hits.length;
    } else {
      wanted += c.expect?.length ?? 0;
      found += hits.length;
      clashWanted += c.clash?.length ?? 0;
      clashFound += clashHits.length;
      extra += surplus + falseClashes;
    }
    // The two mistakes that cost the player most: a quiet turn that moves someone or something, and a reply rewritten for nothing.
    const structural = result.events.filter(({ change, status }) => {
      const kind = change.field ? template.types[entities.get(change.entityId)?.type ?? ""]?.fields[change.field]?.kind : undefined;
      return status === "applied" && (change.op === "create" || kind === "ref" || kind === "enum" || kind === "flag");
    });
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
    console.log(`${ok ? "PASS" : "MISS"}  ${c.name.padEnd(36)} ${String(result.ms).padStart(6)} ms  ${notes.join(", ")}`);
    if (options.verbose || !ok) {
      for (const e of result.events) console.log(`        ${e.status === "pending" ? "held " : "saved"} ${JSON.stringify(e.change)}`);
      for (const k of result.clashes) console.log(`        clash ${k.entityName} ${k.field}: record "${k.known}", text "${k.stated}"`);
      for (const d of result.dropped) console.log(`        drop  ${d.reason}: ${JSON.stringify(d.item)}`);
    }
    if (options.verbose) console.log(`        raw   ${result.raw.replace(/\s+/g, " ")}`);
  }

  const pct = (a: number, b: number) => (b === 0 ? "n/a" : `${Math.round((100 * a) / b)}%`);
  console.log(`\nExpected changes found:   ${found}/${wanted} (${pct(found, wanted)})`);
  console.log(`Conflicts caught:         ${clashFound}/${clashWanted} (${pct(clashFound, clashWanted)})`);
  console.log(`Unasked-for proposals:    ${extra} across ${CORPUS.length} exchanges`);
  console.log(`Quiet turns left alone:   ${quietClean}/${quiet} (no false move, handover or arrival)`);
  console.log(`Needless rewrites:        ${needlessRewrites}`);
  console.log(`Average time per reading: ${Math.round(totalMs / CORPUS.length)} ms`);
  console.log(`In long replies:          ${longFound}/${longWanted} expected changes found (${pct(longFound, longWanted)})`);
  if (failed) console.log(`Readings that failed:     ${failed}`);
  console.log("\nExtra proposals are not always wrong; run with --verbose to read them.");
  return failed === 0;
}
