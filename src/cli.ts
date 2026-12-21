#!/usr/bin/env bun
import { accessSync, constants, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { runBench } from "./bench/run.ts";
import { runRecallBench } from "./bench/recall.ts";
import {
  type RunState,
  Lms,
  SUGGESTED_MODEL,
  clearState,
  diagnose,
  findLms,
  health,
  isLocalUrl,
  logPath,
  openCommand,
  printChecks,
  readState,
  serverModels,
  spawnServer,
  waitFor,
  writeState,
} from "./launcher.ts";
import { embedded } from "./embedded.ts";
import { backupDir, listBackups, makeBackup, restoreBackup } from "./server/backup.ts";
import { VERSION, createApp } from "./server/app.ts";
import { openDb } from "./server/db.ts";
import { createProvider } from "./server/providers/index.ts";
import { getProviderConfig, listWorlds, setProviderConfig } from "./server/store.ts";

// Run from source, everything is found beside this file. As a single-file program the UI is inside it, and the
// folder that matters is the one the program file sits in.
const bundled = embedded() !== undefined;
const root = bundled ? dirname(process.execPath) : join(import.meta.dir, "..");
const uiBuilt = () => bundled || existsSync(join(root, "dist", "web", "index.html"));
const [command = "serve", ...rest] = process.argv.slice(2);

function flag(name: string): string | undefined {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
}
const has = (name: string) => rest.includes(`--${name}`);

const dataDir = flag("data") ?? process.env.LOOM_SCRIBE_DATA ?? join(root, "data");
const dbPath = join(dataDir, "loom-scribe.db");
const wantedPort = () => Number(flag("port") ?? process.env.LOOM_SCRIBE_PORT ?? 4747);

const HELP = `Loom Scribe ${VERSION}

Usage:
  loom-scribe start  [--port 4747] [--data <dir>] [--no-model]
  loom-scribe stop   [--data <dir>] [--keep-model]
  loom-scribe status [--data <dir>]
  loom-scribe open   [--port 4747] [--data <dir>]
  loom-scribe doctor [--port 4747] [--data <dir>]
  loom-scribe setup  [--data <dir>] [--yes]
  loom-scribe serve  [--port 4747] [--data <dir>]
  loom-scribe backup [--data <dir>]
  loom-scribe restore <backup file> [--data <dir>]
  loom-scribe bench  [--model <id>] [--base-url <url>] [--verbose] [--time] [--clock] [--data <dir>]
                     [--only <words in a case's name>] [--read-limit <seconds>]
  loom-scribe bench  --recall [--model <embedding model id>]

start   Start the app in the background. With LM Studio, also start its server and load the
        chosen model if they are not already up (--no-model leaves the model server alone).
stop    Stop the app, and undo what start did: unload the models it loaded and stop LM Studio's
        server if start was what started it (--keep-model leaves them running).
status  Say whether the app is running, and where.
open    Open the app in your browser, starting it first if need be.
doctor  Check the installation, the model server and the models, and say what to fix.
setup   Walk through what doctor found: offer to download a model if there is none, and to
        choose the one that narrates. Asks before each step; --yes skips the questions and
        changes nothing that needs an answer.
serve   Run the app in this terminal until you press Ctrl+C.
backup  Copy the whole database into the data folder's backups folder now, and list the copies
        kept there. The app also makes one a day by itself and keeps the newest seven.
restore Put a backup in place of the database. Stop the app first. What was there is kept as a
        backup of its own, so a restore can be undone.
bench   Measure how well a model reads story text for changes, using the built-in sample world.
        Uses the model server saved in Settings unless --base-url and --model are given.`;

/** The largest context any world is set to, so a model is loaded with room for all of them. */
function worldContext(): number {
  try {
    return Math.max(8192, ...listWorlds(openDb(dbPath)).map((w) => w.settings.contextLength));
  } catch {
    return 8192;
  }
}

/** The app this data folder's `start` launched, if it is still the one answering. */
async function ours(): Promise<{ state: RunState; version: string } | undefined> {
  const state = readState(dataDir);
  if (!state) return undefined;
  const h = await health(state.port);
  return h && h.pid === state.pid ? { state, version: h.version } : undefined;
}

/** Brings up LM Studio's server and the chosen models when they are not up, and reports what it did. */
async function bringUpModels(): Promise<Pick<RunState, "lmsServerStarted" | "modelsLoaded">> {
  const done = { lmsServerStarted: false, modelsLoaded: [] as string[] };
  const config = getProviderConfig(openDb(dbPath));
  if (config.provider !== "lmstudio" || !isLocalUrl(config.baseUrl)) return done;
  const bin = findLms();
  if (!bin) {
    console.log("LM Studio's command-line tool was not found, so the model server is left as it is. Run `loom-scribe doctor` for details.");
    return done;
  }
  const lms = new Lms(bin);
  if (!(await lms.serverRunning())) {
    console.log("Starting LM Studio's server");
    if (await lms.startServer()) done.lmsServerStarted = true;
    else console.log("  It did not start. Open LM Studio and start the server there.");
  }
  const wanted = [...new Set([config.chatModel, config.extractModel].filter(Boolean))];
  if (wanted.length === 0) {
    console.log("No chat model is chosen yet: pick one in Settings once the app is open.");
    return done;
  }
  const loaded = new Set((await lms.loaded()).map((m) => m.key));
  const context = worldContext();
  for (const key of wanted) {
    if (loaded.has(key)) continue;
    console.log(`Loading ${key} with a context of ${context} tokens`);
    const result = await lms.load(key, context);
    if (result.code === 0) done.modelsLoaded.push(key);
    else console.log(`  It did not load: ${result.out.trim().split("\n").at(-1) ?? "no reason given"}`);
  }
  // The recall model is small and keeps its own context length.
  if (config.embedModel && !loaded.has(config.embedModel)) {
    console.log(`Loading ${config.embedModel} for recall`);
    const result = await lms.load(config.embedModel);
    if (result.code === 0) done.modelsLoaded.push(config.embedModel);
    else console.log(`  It did not load: ${result.out.trim().split("\n").at(-1) ?? "no reason given"}`);
  }
  return done;
}

async function start(): Promise<number> {
  const running = await ours();
  if (running) {
    console.log(`Loom Scribe ${running.version} is already running at http://localhost:${running.state.port}`);
    return running.state.port;
  }
  const port = wantedPort();
  const other = await health(port);
  if (other) {
    console.log(`Loom Scribe ${other.version} is already running at http://localhost:${port}, started some other way (process ${other.pid}).`);
    console.log("Stop it where it was started; `loom-scribe stop` only stops what `loom-scribe start` started.");
    return port;
  }
  if (!uiBuilt()) {
    console.error("The web UI has not been built. Run the installer, or: bun install && bun run build");
    process.exit(1);
  }
  mkdirSync(dataDir, { recursive: true });
  const models = has("no-model") ? { lmsServerStarted: false, modelsLoaded: [] } : await bringUpModels();
  const pid = spawnServer({ cli: bundled ? undefined : join(import.meta.dir, "cli.ts"), port, dataDir });
  const up = await waitFor(() => health(port, 500), (h) => h !== undefined, 15000);
  if (!up) {
    console.error(`The server did not come up on port ${port}. See ${logPath(dataDir)}`);
    try {
      process.kill(pid);
    } catch {
      // It had already exited, which is why it never answered.
    }
    process.exit(1);
  }
  writeState(dataDir, { pid: up.pid || pid, port, startedAt: new Date().toISOString(), ...models });
  console.log(`Loom Scribe ${up.version} is running at http://localhost:${port}`);
  console.log("Stop it with: loom-scribe stop");
  return port;
}

async function stop(): Promise<void> {
  const state = readState(dataDir);
  if (!state) {
    const other = await health(wantedPort());
    if (other) console.log(`Loom Scribe is running on port ${wantedPort()} (process ${other.pid}), but it was not started with \`loom-scribe start\`. Stop it where it was started.`);
    else console.log("Loom Scribe is not running.");
    return;
  }
  const h = await health(state.port);
  if (h && h.pid === state.pid) {
    process.kill(state.pid);
    const still = await waitFor(() => health(state.port, 400), (v) => v === undefined, 8000);
    if (still) {
      console.error(`Process ${state.pid} is still answering on port ${state.port}.`);
      process.exit(1);
    }
    console.log("Loom Scribe stopped.");
  } else console.log("Loom Scribe was not running any more.");

  if (!has("keep-model") && (state.modelsLoaded.length > 0 || state.lmsServerStarted)) {
    const bin = findLms();
    if (bin) {
      const lms = new Lms(bin);
      for (const key of state.modelsLoaded) console.log((await lms.unload(key)) ? `Unloaded ${key}` : `Could not unload ${key}`);
      if (state.lmsServerStarted) console.log((await lms.stopServer()) ? "Stopped LM Studio's server" : "Could not stop LM Studio's server");
    }
  }
  clearState(dataDir);
}

async function status(): Promise<void> {
  const running = await ours();
  if (running) console.log(`Loom Scribe ${running.version} is running at http://localhost:${running.state.port} (process ${running.state.pid}, since ${running.state.startedAt})`);
  else {
    const other = await health(wantedPort());
    console.log(other ? `Loom Scribe ${other.version} is running at http://localhost:${wantedPort()} (process ${other.pid}), not started with \`loom-scribe start\`.` : "Loom Scribe is not running.");
  }
}

async function doctor(): Promise<boolean> {
  const port = readState(dataDir)?.port ?? wantedPort();
  let dataWritable = true;
  try {
    mkdirSync(dataDir, { recursive: true });
    accessSync(dataDir, constants.W_OK);
  } catch {
    dataWritable = false;
  }
  const config = dataWritable ? getProviderConfig(openDb(dbPath)) : { provider: "lmstudio", baseUrl: "http://localhost:1234/v1", apiKey: "", chatModel: "", extractModel: "", embedModel: "" };
  const running = await health(port);
  let portTaken = false;
  if (!running) {
    try {
      Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response("") }).stop(true);
    } catch {
      portTaken = true;
    }
  }
  const bin = config.provider === "lmstudio" ? findLms() : undefined;
  const lms = bin ? new Lms(bin) : undefined;
  console.log(`Loom Scribe ${VERSION}\nData: ${dataDir}\n`);
  return printChecks(
    diagnose({
      bundled,
      bunVersion: Bun.version,
      depsInstalled: bundled || existsSync(join(root, "node_modules", "react")),
      uiBuilt: uiBuilt(),
      dataWritable,
      running,
      port,
      portTaken,
      provider: config.provider,
      baseUrl: config.baseUrl,
      chatModel: config.chatModel,
      extractModel: config.extractModel,
      embedModel: config.embedModel,
      served: await serverModels(config.baseUrl, config.apiKey),
      lmsFound: lms !== undefined,
      onDisk: lms ? await lms.onDisk() : [],
      loaded: lms ? await lms.loaded() : [],
      worldContext: worldContext(),
    }),
  );
}

/** A yes or no from the terminal. No terminal, or --yes, means "no": nothing is downloaded or changed unasked. */
function confirm(question: string): boolean {
  if (has("yes") || !process.stdin.isTTY) return false;
  return /^(y|yes)$/i.test((prompt(`${question} [y/N]`) ?? "").trim());
}

/** The interactive half of an install: LM Studio, a model on disk, and a model chosen. Ends with the doctor's report. */
async function setup(): Promise<boolean> {
  mkdirSync(dataDir, { recursive: true });
  const db = openDb(dbPath);
  const config = getProviderConfig(db);
  const bin = config.provider === "lmstudio" && isLocalUrl(config.baseUrl) ? findLms() : undefined;
  if (bin) {
    const lms = new Lms(bin);
    let llms = (await lms.onDisk()).filter((m) => m.type === "llm");
    if (llms.length === 0) {
      console.log("LM Studio has no chat model on disk yet.");
      if (confirm(`Download ${SUGGESTED_MODEL.name} (${SUGGESTED_MODEL.size}) now?`)) {
        // LM Studio's own downloader, with its progress shown as it comes.
        await Bun.spawn([bin, "get", SUGGESTED_MODEL.get, "--gguf", "-y"], { stdio: ["inherit", "inherit", "inherit"] }).exited;
        llms = (await lms.onDisk()).filter((m) => m.type === "llm");
      }
    }
    if (!config.chatModel && llms.length > 0 && !has("yes") && process.stdin.isTTY) {
      const list = [...llms].sort((a, b) => a.sizeBytes - b.sizeBytes);
      console.log("\nNo model is chosen to narrate yet. On disk:");
      list.forEach((m, i) => console.log(`  ${String(i + 1).padStart(2)}. ${m.key}  (${(m.sizeBytes / 1e9).toFixed(1)} GB)`));
      const pick = list[Number((prompt("Which one should narrate? Its number, or Enter to decide later in Settings:") ?? "").trim()) - 1];
      if (pick) {
        setProviderConfig(db, { chatModel: pick.key });
        console.log(`${pick.key} will narrate. Change it any time in Settings.`);
      }
    }
    console.log("");
  }
  return doctor();
}

// Asking for help never starts, stops or opens anything, whichever command it follows.
if (rest.includes("--help") || rest.includes("-h")) {
  console.log(HELP);
  process.exit(0);
}

if (command === "serve") {
  const port = wantedPort();
  const app = createApp({ db: openDb(dbPath), staticDir: join(root, "dist", "web"), assets: embedded(), dataDir });
  // A fault in one request must not end the session: say what happened and keep serving.
  process.on("uncaughtException", (err) => console.error("[loom-scribe] unexpected error, still running:", err));
  process.on("unhandledRejection", (err) => console.error("[loom-scribe] unexpected error, still running:", err));
  // Bound to loopback on purpose: stories stay on this machine.
  Bun.serve({ hostname: "127.0.0.1", port, idleTimeout: 255, fetch: app });
  console.log(`Loom Scribe ${VERSION} is running at http://localhost:${port}`);
  console.log(`Data: ${dataDir}`);
} else if (command === "start") {
  await start();
  process.exit(0);
} else if (command === "stop") {
  await stop();
  process.exit(0);
} else if (command === "status") {
  await status();
  process.exit(0);
} else if (command === "open") {
  const port = await start();
  const url = `http://localhost:${port}`;
  Bun.spawn(openCommand(url), { stdio: ["ignore", "ignore", "ignore"] }).unref();
  console.log(`Opening ${url}`);
  process.exit(0);
} else if (command === "backup") {
  if (!existsSync(dbPath)) {
    console.log(`There is no database in ${dataDir} yet.`);
    process.exit(1);
  }
  const made = makeBackup(openDb(dbPath), dataDir, "manual");
  console.log(`Saved ${made.name} (${(made.bytes / 1e6).toFixed(1)} MB) in ${backupDir(dataDir)}\n`);
  for (const b of listBackups(dataDir)) console.log(`  ${b.name}  ${b.at.slice(0, 16).replace("T", " ")} UTC  ${(b.bytes / 1e6).toFixed(1)} MB  ${b.kind}`);
  process.exit(0);
} else if (command === "restore") {
  const file = rest[0] && !rest[0].startsWith("--") ? rest[0] : undefined;
  if (!file) {
    console.log("Say which backup: loom-scribe restore <file>. `loom-scribe backup` lists them.");
    process.exit(1);
  }
  const port = readState(dataDir)?.port ?? wantedPort();
  if ((await ours()) || (await health(port))) {
    console.log("Loom Scribe is running. Stop it first (loom-scribe stop), then restore.");
    process.exit(1);
  }
  try {
    const kept = restoreBackup(dataDir, file, openDb);
    console.log(`Restored ${file}. What was there before is kept as ${kept.name}.`);
    process.exit(0);
  } catch (err) {
    console.log(`Nothing was changed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
} else if (command === "setup") {
  process.exit((await setup()) ? 0 : 1);
} else if (command === "doctor") {
  process.exit((await doctor()) ? 0 : 1);
} else if (command === "bench") {
  const saved = getProviderConfig(openDb(dbPath));
  const baseUrl = flag("base-url") ?? saved.baseUrl;
  const model = flag("model") || saved.extractModel || saved.chatModel;
  const provider = createProvider(flag("base-url") ? "openai-compatible" : saved.provider, { baseUrl, apiKey: saved.apiKey });
  if (has("recall")) process.exit((await runRecallBench({ provider, model: flag("model") ?? saved.embedModel })) ? 0 : 1);
  const ok = await runBench({ provider, model, verbose: rest.includes("--verbose"), clock: has("clock"), timeOnly: has("time"), only: flag("only"), limitMs: Number(flag("read-limit") ?? 0) * 1000 || undefined });
  process.exit(ok ? 0 : 1);
} else {
  console.log(command === "--version" || command === "version" ? `Loom Scribe ${VERSION}` : HELP);
  process.exit(["help", "--help", "-h", "--version", "version"].includes(command) ? 0 : 1);
}
