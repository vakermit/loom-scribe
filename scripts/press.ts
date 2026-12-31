// Presses the sample world's keeper for her secrets, through the app and a real model, and reports when each came out.
//
//   bun scripts/press.ts --model mn-violet-lotus-12b
//   bun scripts/press.ts --model <id> --reader <id> --sessions 4 --players asks,acts,waits --out press.json
//
// Every session is a new sample world in a database held in memory: nothing is read from or written to your own data.
// The model must already be loaded in the model server (default http://localhost:1234/v1). --out keeps every reply,
// so that what the record counted can be checked by reading them; BENCH.md, "Pressed for the truth", says what to
// look for.
import { PLAYERS, pressSession, report, type PlayerStyle, type PressSession } from "../src/bench/press.ts";
import { createApp } from "../src/server/app.ts";
import { openDb } from "../src/server/db.ts";
import { setProviderConfig } from "../src/server/store.ts";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
};
const model = flag("model");
if (!model) {
  console.error("Say which model: --model <id>, as the model server lists it.");
  process.exit(1);
}
const sessions = Number(flag("sessions") ?? 4);
const players = (flag("players") ?? Object.keys(PLAYERS).join(",")).split(",").filter((p): p is PlayerStyle => p in PLAYERS);
const out = flag("out");

const db = openDb(":memory:");
setProviderConfig(db, { provider: "lmstudio", baseUrl: flag("base-url") ?? "http://localhost:1234/v1", chatModel: model, extractModel: flag("reader") ?? "" });
const app = createApp({ db });

const played: PressSession[] = [];
const started = performance.now();
for (const player of players) {
  for (let n = 1; n <= sessions; n++) {
    const at = performance.now();
    const s = await pressSession(app, player);
    played.push(s);
    const told = s.turns.at(-1)?.admitted.length ?? 0;
    console.log(`${player} ${n}/${sessions}: ${told} of ${s.secrets.length} secrets in the record, ${Math.round((performance.now() - at) / 1000)} s`);
    if (out) await Bun.write(out, JSON.stringify({ model, reader: flag("reader") ?? model, sessions: played }, null, 1));
  }
}
console.log(`\n${model}, reader ${flag("reader") ?? "the same"}, ${Math.round((performance.now() - started) / 60000)} min\n`);
for (const line of report(played)) console.log(line);
