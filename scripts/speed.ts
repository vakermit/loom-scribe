// How long the app itself takes on a large world, with the model taken out of it.
//
//   bun run speed            three sizes: 100, 1,000 and 5,000 entries
//   bun run speed 20000      one size of your choosing
//
// Everything runs in memory against a scripted stand-in for the model server, so the figures are the app's own work:
// putting the prompt together, reading the reply's changes into the record, and the pages that list things. A real
// turn adds the model's time on top, which is seconds to minutes and does not depend on any of this.
import { testApp } from "../tests/helpers.ts";

const MESSAGES = 400;
const sizes = process.argv.slice(2).map(Number).filter((n) => n > 0);

const PLACES = ["quay", "mill", "chapel", "ferry", "market", "tannery", "orchard", "watchtower", "cistern", "archive"];
const TRADES = ["cooper", "pilot", "clerk", "midwife", "smith", "chandler", "drover", "glazier", "tallyman", "bellringer"];
const THINGS = ["ledger", "lantern", "seal", "compass", "key", "letter", "knife", "chart", "bell", "coin"];
const pick = (list: string[], i: number) => list[i % list.length]!;

async function timed<T>(fn: () => Promise<T>): Promise<[number, T]> {
  const start = performance.now();
  const out = await fn();
  return [performance.now() - start, out];
}

/** The middle of five runs, so one slow start does not set the figure. */
async function median(fn: () => Promise<unknown>): Promise<number> {
  const runs: number[] = [];
  for (let i = 0; i < 5; i++) runs.push((await timed(fn))[0]);
  return runs.sort((a, b) => a - b)[2]!;
}

async function measure(entries: number) {
  const t = testApp();
  await t.json("PUT", "/api/settings", { chatModel: "test-model" });
  const made = await t.json("POST", "/api/worlds", { name: `Speed ${entries}`, templateId: "full-rpg", premise: "A harbour town with more going on than anyone admits." });
  const worldId = made.world.id as string;
  const sessionId = made.sessions[0].id as string;

  // A tenth places, three tenths people, two tenths things, four tenths lore: roughly how a long-running world fills up.
  const specs: { type: string; name: string; data: Record<string, unknown> }[] = [];
  for (let i = 0; i < entries; i++) {
    const kind = i % 10;
    if (kind === 0) specs.push({ type: "location", name: `The ${pick(PLACES, i)} ${i}`, data: { description: `A ${pick(PLACES, i + 3)} by the water, number ${i}.` } });
    else if (kind <= 3) specs.push({ type: "character", name: `${pick(TRADES, i)} Number${i}`, data: { description: `The town's ${pick(TRADES, i)}, who keeps to the ${pick(PLACES, i)}.`, mood: "wary", personality: ["dry", "watchful"], wants: `To get the ${pick(THINGS, i)} back.` } });
    else if (kind <= 5) specs.push({ type: "item", name: `${pick(THINGS, i)} ${i}`, data: { description: `A ${pick(THINGS, i)} with the mark of the ${pick(PLACES, i)}.` } });
    else specs.push({ type: "lore", name: `Custom ${i}`, data: { text: `In this town the ${pick(TRADES, i)} never crosses the ${pick(PLACES, i)} after dark, and everyone knows why.`, keywords: [`${pick(PLACES, i)}${i}`, pick(TRADES, i)] } });
  }
  const places: string[] = [];
  const [build] = await timed(async () => {
    for (let i = 0; i < specs.length; i += 200) {
      const batch = specs.slice(i, i + 200);
      const created = await t.json("POST", `/api/worlds/${worldId}/changes`, { changes: batch.map((s) => ({ op: "create", entityId: "", type: s.type, name: s.name })) });
      const ids = created.events.slice(-batch.length).map((e: any) => e.change.entityId as string);
      batch.forEach((s, n) => s.type === "location" && places.push(ids[n]!));
      // People and things are spread over the places, as they are in a world that has been played: a scene holds a few of them.
      batch.forEach((s, n) => {
        if (s.type === "character") s.data.location = places[(i + n) % places.length];
        if (s.type === "item") s.data.location = places[(i + n + 1) % places.length];
      });
      const sets = batch.flatMap((s, n) => Object.entries(s.data).map(([field, value]) => ({ op: "set", entityId: ids[n], field, value })));
      await t.json("POST", `/api/worlds/${worldId}/changes`, { changes: sets });
    }
  });

  const all = (await t.json("GET", `/api/worlds/${worldId}`)).entities as { id: string; type: string }[];
  if (all.length < entries) throw new Error(`Only ${all.length} of ${entries} entries were made`);
  // Somebody has to be the player: a scene is whoever shares a place with them. With no player, everyone counts as present.
  await t.json("PATCH", `/api/worlds/${worldId}`, { playerId: all.find((e) => e.type === "character")!.id });

  const say = (i: number) => `I ask the ${pick(TRADES, i)} about the ${pick(THINGS, i)} at the ${pick(PLACES, i)}.`;
  const reply = (i: number) => `The ${pick(TRADES, i)} looked up from the ${pick(THINGS, i + 1)}. "Not here," he said. "Try the ${pick(PLACES, i + 2)}." Outside, the ${pick(PLACES, i)} bell rang twice.`;
  const [story] = await timed(async () => {
    for (let i = 0; i < MESSAGES / 2; i++) {
      t.provider.narration = [reply(i)];
      await t.turn(`/api/sessions/${sessionId}/turn`, { text: say(i) });
    }
  });

  const turn = await median(async () => {
    t.provider.narration = [reply(7)];
    await t.turn(`/api/sessions/${sessionId}/turn`, { text: say(7) });
  });
  const view = await median(() => t.json("GET", `/api/worlds/${worldId}`));
  const session = await median(() => t.json("GET", `/api/sessions/${sessionId}`));
  const find = await median(() => t.json("GET", `/api/worlds/${worldId}/search?q=${pick(TRADES, 3)}`));
  const days = await median(() => t.json("GET", `/api/worlds/${worldId}/timeline`));
  const [save] = await timed(() => t.json("POST", `/api/worlds/${worldId}/checkpoints`, { name: "speed" }));
  const [out, file] = await timed(async () => (await t.call("GET", `/api/worlds/${worldId}/export`)).text());
  return { entries, build, story, turn, view, session, find, days, save, out, size: file.length };
}

const ms = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${n < 10 ? n.toFixed(1) : Math.round(n)} ms`);
console.log(`Bun ${Bun.version}, ${process.platform} ${process.arch}. ${MESSAGES} messages of story in each world; the middle of five runs unless it says once.\n`);
console.log("| Entries | One turn, model aside | Open the world | Open the session | Find | Log by story day | Save a checkpoint (once) | Export (once) | Export size |");
console.log("| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
for (const n of sizes.length > 0 ? sizes : [100, 1000, 5000]) {
  const r = await measure(n);
  console.log(`| ${n.toLocaleString("en")} | ${ms(r.turn)} | ${ms(r.view)} | ${ms(r.session)} | ${ms(r.find)} | ${ms(r.days)} | ${ms(r.save)} | ${ms(r.out)} | ${(r.size / 1_048_576).toFixed(1)} MB |`);
  console.error(`  (${n}: building the entries took ${ms(r.build)}, playing ${MESSAGES / 2} turns ${ms(r.story)})`);
}
