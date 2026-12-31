#!/usr/bin/env bun
import { accessSync, constants, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { runBench } from "./bench/run.ts";
import { lmStudioHome, lmStudioRunning, privacyChecks, privacyFacts, turnOffLmLogging } from "./server/privacy.ts";
import { DEFAULT_TRIAL_MINUTES } from "./shared/catalog.ts";
import { runRecallBench } from "./bench/recall.ts";
import {
  type ModelsUp,
  type RunState,
  Lms,
  keepModels,
  takeKept,
  takeOver,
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
  run,
  serverModels,
  spawnServer,
  waitFor,
  writeState,
} from "./launcher.ts";
import { detectGpu } from "./server/gpu.ts";
import { embedded } from "./embedded.ts";
import { backupDir, listBackups, makeBackup, restoreBackup } from "./server/backup.ts";
import { VERSION, createApp, type RemoteListener } from "./server/app.ts";
import { openDb } from "./server/db.ts";
import { createProvider } from "./server/providers/index.ts";
import { getProviderConfig, listWorlds, setProviderConfig } from "./server/store.ts";
import { qrTerminal } from "./server/remote.ts";
import { RELEASES, findCommand, gitState, staleDependencies, uiOutOfDate, updateReport, upgradeBlocker } from "./updates.ts";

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
/** Whether LM Studio is running: commands that only look at it leave it closed when it is. */
const whenOpen = () => lmStudioRunning(lmStudioHome());
const wantedPort = () => Number(flag("port") ?? process.env.LOOM_SCRIBE_PORT ?? 4747);

const HELP = `Loom Scribe ${VERSION}

Usage:
  loom-scribe start  [--port 4747] [--data <dir>] [--no-model]
  loom-scribe stop   [--data <dir>] [--keep-model]
  loom-scribe status [--data <dir>]
  loom-scribe open   [--port 4747] [--data <dir>]
  loom-scribe doctor [--fix] [--port 4747] [--data <dir>]
  loom-scribe privacy [--lmstudio-logging off] [--data <dir>]
  loom-scribe update
  loom-scribe upgrade [--data <dir>]
  loom-scribe setup  [--data <dir>] [--yes]
  loom-scribe serve  [--port 4747] [--data <dir>]
  loom-scribe admin  [on | off | new] [--address <ip or https address>] [--remote-port <port>] [--data <dir>]
  loom-scribe backup [--data <dir>]
  loom-scribe restore <backup file> [--data <dir>]
  loom-scribe bench  [--model <id>] [--base-url <url>] [--verbose] [--time] [--clock] [--data <dir>]
                     [--only <words in a case's name>] [--read-limit <seconds>] [--trial <minutes>]
  loom-scribe bench  --recall [--model <embedding model id>]

start   Start the app in the background. With LM Studio, also start its server and load the
        chosen model if they are not already up (--no-model leaves the model server alone).
stop    Stop the app, and undo what start did: unload the models it loaded and stop LM Studio's
        server if start was what started it (--keep-model leaves them running).
status  Say whether the app is running, and where.
open    Open the app in your browser, starting it first if need be.
doctor  Check the installation, the model server and the models, and say what to fix. Changes
        nothing, so it is safe to run any time. --fix also does what the installer would for
        this folder, and only what is missing: install the dependencies, build the web UI.
privacy Say where the model server may keep your stories: LM Studio's prompt logs, LM Link, a server
        elsewhere. --lmstudio-logging off turns LM Studio's prompt logging off, with LM Studio quit.
update  Ask GitHub whether there is a newer version, and list what it brings. Changes nothing.
upgrade Get the newer version: back up the database, git pull, install the dependencies, build
        the web UI, then run doctor. Stop the app first. It will not pull over files you have
        changed in this folder.
setup   Walk through what doctor found: offer to download a model if there is none, and to
        choose the one that narrates. Asks before each step; --yes skips the questions and
        changes nothing that needs an answer.
serve   Run the app in this terminal until you press Ctrl+C.
admin   Remote access for one player: a phone or another computer plays here over the network,
        signed in by a link. Shows whether it is on, and when it is, the link and its QR code.
        on and off turn it on and off; new makes a new link and signs every device out. The same
        is at http://localhost:4747/admin on this computer. Starts the app first if need be.
backup  Copy the whole database into the data folder's backups folder now, and list the copies
        kept there. The app also makes one a day by itself and keeps the newest seven.
restore Put a backup in place of the database. Stop the app first. What was there is kept as a
        backup of its own, so a restore can be undone.
bench   Measure how well a model reads story text for changes, using the built-in sample world.
        Uses the model server saved in Settings unless --base-url and --model are given.
        Stops when the first 3 readings take over 8 minutes together (--trial sets the minutes, 0 for no limit).`;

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
  let models: ModelsUp = has("no-model") ? { lmsServerStarted: false, modelsLoaded: [] } : await bringUpModels();
  // What the last stop with --keep-model left running is this start's to put away again.
  const kept = has("no-model") ? undefined : takeKept(dataDir);
  const bin = kept ? findLms() : undefined;
  if (kept && bin) {
    const lms = new Lms(bin);
    models = takeOver(models, kept, { serverRunning: await lms.serverRunning(), loaded: (await lms.loaded()).map((m) => m.key) });
  }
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
    // Seals open private worlds to their files first: ending the process gives it no chance to.
    await fetch(`http://localhost:${state.port}/api/shelf/lock`, { method: "POST", signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
    process.kill(state.pid);
    const still = await waitFor(() => health(state.port, 400), (v) => v === undefined, 8000);
    if (still) {
      console.error(`Process ${state.pid} is still answering on port ${state.port}.`);
      process.exit(1);
    }
    console.log("Loom Scribe stopped.");
  } else console.log("Loom Scribe was not running any more.");

  if (has("keep-model")) keepModels(dataDir, state);
  else if (state.modelsLoaded.length > 0 || state.lmsServerStarted) {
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

/** Runs a step of the install in this folder, its output shown as it comes. */
async function step(title: string, cmd: string[]): Promise<boolean> {
  console.log(`\n== ${title}`);
  const code = await Bun.spawn(cmd, { cwd: root, stdio: ["inherit", "inherit", "inherit"] }).exited;
  if (code !== 0) console.log(`${title} failed (exit code ${code}).`);
  return code === 0;
}

/** The installer's steps for this folder that are not done or are out of date, and only those. */
async function repair(): Promise<boolean> {
  let ok = true;
  const depsMissing = !existsSync(join(root, "node_modules", "react")) || staleDependencies(root).length > 0;
  if (depsMissing) ok = (await step("Dependencies", [process.execPath, "install"])) && ok;
  if (ok && (!existsSync(join(root, "dist", "web", "index.html")) || uiOutOfDate(root))) ok = (await step("Web UI", [process.execPath, "run", "build"])) && ok;
  if (!depsMissing && ok) console.log("Nothing to repair in this folder.");
  console.log("");
  return ok;
}

async function doctor(): Promise<boolean> {
  if (has("fix") && !bundled) await repair();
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
  // Looking only: asking lms anything while LM Studio is closed would start it.
  const lms = bin ? new Lms(bin, run, whenOpen) : undefined;
  console.log(`Loom Scribe ${VERSION}\nData: ${dataDir}\n`);
  // Where the story may be kept outside Loom Scribe: the model server's logs and LM Link.
  const privacy = privacyChecks(await privacyFacts({ provider: config.provider, baseUrl: config.baseUrl, linkStatus: lms?.linkStatus }));
  return printChecks([
    ...diagnose({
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
      lmsClosed: lms ? !(await lms.open()) : false,
      onDisk: lms ? await lms.onDisk() : [],
      loaded: lms ? await lms.loaded() : [],
      worldContext: worldContext(),
      ...(bundled
        ? {}
        : {
            staleDeps: staleDependencies(root),
            uiStale: uiOutOfDate(root),
            command: findCommand(root),
            git: await gitState(root).then((g) => ({ ...g, behind: g.behind.length, changed: g.changed.length })),
          }),
    }),
    ...privacy,
  ]);
}

/** Never let git stop to ask for a password: a public repository needs none. */
function quietGit(): void {
  process.env.GIT_TERMINAL_PROMPT = "0";
  process.env.GCM_INTERACTIVE = "never";
}

async function update(): Promise<boolean> {
  if (bundled) {
    console.log(`This is the single-file program, version ${VERSION}. Newer versions are at ${RELEASES}`);
    return true;
  }
  quietGit();
  const s = await gitState(root, { fetch: true });
  for (const line of updateReport(s)) console.log(line);
  return s.ok && !s.fetchError;
}

async function upgrade(): Promise<boolean> {
  if (bundled) {
    console.log(`This is the single-file program. Download the newer one from ${RELEASES} and put it in place of this one.`);
    return false;
  }
  quietGit();
  const port = readState(dataDir)?.port ?? wantedPort();
  if (await health(port)) {
    console.log("Loom Scribe is running. Stop it first (loom-scribe stop), then upgrade.");
    return false;
  }
  const s = await gitState(root, { fetch: true });
  if (s.fetchError) {
    console.log(`Could not reach ${s.upstream}: ${s.fetchError}`);
    return false;
  }
  const blocker = upgradeBlocker(s);
  if (blocker) {
    console.log(`Nothing was changed: ${blocker}`);
    return false;
  }
  if (s.behind.length === 0) console.log(`This copy, ${s.current}, is up to date. Checking the install anyway.`);
  else {
    if (existsSync(dbPath)) {
      const db = openDb(dbPath);
      try {
        const made = makeBackup(db, dataDir, "upgrade");
        console.log(`Backed up the database as ${made.name}, in case the new version is not to your liking.`);
      } finally {
        db.close();
      }
    }
    if (!(await step(`Getting ${s.available} (${s.behind.length} new commit${s.behind.length === 1 ? "" : "s"})`, ["git", "-C", root, "pull", "--ff-only"]))) return false;
  }
  // From here on the new version's own steps and checks are the ones that run.
  if (!(await step("Dependencies", [process.execPath, "install"]))) return false;
  if (!(await step("Web UI", [process.execPath, "run", "build"]))) return false;
  const pass = ["--data", dataDir, ...(flag("port") ? ["--port", flag("port")!] : [])];
  console.log("\n== Checking the install");
  // doctor's own summary says what is left to fix, so its exit code needs no words of its own.
  const healthy = (await Bun.spawn([process.execPath, join(root, "src", "cli.ts"), "doctor", ...pass], { cwd: root, stdio: ["inherit", "inherit", "inherit"] }).exited) === 0;
  if (s.behind.length) console.log(`\nLoom Scribe is now ${s.available}. Start it with: loom-scribe open`);
  return healthy;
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

interface RemoteView {
  enabled: boolean;
  port: number;
  listening: boolean;
  error?: string;
  addresses: { address: string; kind: string; base: string }[];
  base: string | null;
  url: string | null;
  devices: { ip: string; lastSeen: string }[];
}

async function admin(): Promise<boolean> {
  const action = rest[0] && !rest[0].startsWith("--") ? rest[0] : "";
  if (action && !["on", "off", "new"].includes(action)) {
    console.log("loom-scribe admin takes on, off or new, or nothing to show how things stand.");
    return false;
  }
  const port = await start();
  const call = async (method: string, path: string, body?: unknown): Promise<RemoteView> => {
    const res = await fetch(`http://localhost:${port}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json()) as RemoteView & { error?: string };
    if (!res.ok) throw new Error(json.error ?? `The app answered ${res.status}`);
    return json;
  };
  let view: RemoteView;
  try {
    const patch: Record<string, unknown> = {};
    if (action === "on") patch.enabled = true;
    if (action === "off") patch.enabled = false;
    if (flag("remote-port")) patch.port = Number(flag("remote-port"));
    const address = flag("address");
    if (address !== undefined) {
      // A bare address is one of this machine's, on the remote port; "auto" goes back to the first one found.
      const remotePort = Number(flag("remote-port") ?? 0) || (await call("GET", "/api/remote")).port;
      patch.base = address === "auto" ? "" : /^[\d.]+$/.test(address) ? `http://${address}:${remotePort}` : address;
    }
    view = Object.keys(patch).length ? await call("PUT", "/api/remote", patch) : await call("GET", "/api/remote");
    if (action === "new") view = await call("POST", "/api/remote/token");
  } catch (err) {
    console.log(`Nothing was changed: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
  console.log("");
  if (!view.enabled) {
    console.log("Remote access is off. Turn it on with: loom-scribe admin on");
    console.log(`Or open http://localhost:${port}/admin on this computer.`);
    return true;
  }
  if (!view.listening) {
    console.log(`Remote access is on, but not listening: ${view.error ?? "the reason is not known"}`);
    console.log("Choose another port with: loom-scribe admin on --remote-port <port>");
    return false;
  }
  if (!view.url) {
    console.log(`Remote access is on, on port ${view.port}, but this computer has no network address another device could use.`);
    console.log("Give one with --address, such as a tunnel's https address.");
    return false;
  }
  console.log(`Remote access is on, on port ${view.port}. Open this link on your phone or other computer, or scan the code:\n`);
  console.log(`  ${view.url}\n`);
  if (process.stdout.isTTY && !process.env.NO_COLOR) console.log(`${qrTerminal(view.url)}\n`);
  const others = view.addresses.filter((a) => a.base !== view.base);
  if (others.length) console.log(`Other addresses this computer has: ${others.map((a) => `${a.address} (${a.kind})`).join(", ")}. Use one with --address.`);
  if (view.devices.length) console.log(`Seen since the app started: ${view.devices.map((d) => `${d.ip} at ${d.lastSeen.slice(11, 16)} UTC`).join(", ")}.`);
  console.log("Anyone with this link can read and change every story here. On your own Wi-Fi it travels unencrypted;");
  console.log("away from home, use Tailscale or similar rather than opening a port on your router.");
  console.log("loom-scribe admin new makes a new link and signs every device out. loom-scribe admin off turns it off.");
  return true;
}

// Asking for help never starts, stops or opens anything, whichever command it follows.
if (rest.includes("--help") || rest.includes("-h")) {
  console.log(HELP);
  process.exit(0);
}

if (command === "serve") {
  const port = wantedPort();
  // The second listener, for remote devices, is opened and closed by the app as remote access is turned on and off.
  let remoteServer: ReturnType<typeof Bun.serve> | undefined;
  const remote: RemoteListener = {
    start(remotePort) {
      try {
        remoteServer = Bun.serve({
          hostname: "0.0.0.0",
          port: remotePort,
          idleTimeout: 255,
          fetch: (req, server) => app(req, { remote: true, ip: server.requestIP(req)?.address }),
        });
        return undefined;
      } catch (err) {
        return `Could not listen on port ${remotePort} for remote access: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
    stop() {
      remoteServer?.stop();
      remoteServer = undefined;
    },
    listening: () => remoteServer?.port,
  };
  const lmsBin = findLms();
  const app = createApp({ db: openDb(dbPath), staticDir: join(root, "dist", "web"), assets: embedded(), dataDir, remote, localPort: port, lms: lmsBin ? new Lms(lmsBin, run, whenOpen) : undefined, gpu: () => detectGpu() });
  // A fault in one request must not end the session: say what happened and keep serving.
  process.on("uncaughtException", (err) => console.error("[loom-scribe] unexpected error, still running:", err));
  process.on("unhandledRejection", (err) => console.error("[loom-scribe] unexpected error, still running:", err));
  // Bound to loopback on purpose: stories stay on this machine.
  Bun.serve({ hostname: "127.0.0.1", port, idleTimeout: 255, fetch: (req) => app(req) });
  console.log(`Loom Scribe ${VERSION} is running at http://localhost:${port}`);
  const remotePort = remote.listening();
  // The link itself is never printed here: this output goes to the log file. `loom-scribe admin` shows it.
  if (remotePort) console.log(`Remote access is on, on port ${remotePort}. loom-scribe admin shows the link.`);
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
    if (kept.leftOut > 0) console.log(`${kept.leftOut} world${kept.leftOut === 1 ? " is" : "s are"} private now, so the plain copy in the backup was left out.`);
    process.exit(0);
  } catch (err) {
    console.log(`Nothing was changed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
} else if (command === "setup") {
  process.exit((await setup()) ? 0 : 1);
} else if (command === "admin" || command === "/admin") {
  process.exit((await admin()) ? 0 : 1);
} else if (command === "privacy") {
  const config = getProviderConfig(openDb(dbPath));
  if (flag("lmstudio-logging") === "off") {
    try {
      await turnOffLmLogging(lmStudioHome());
      console.log("LM Studio's logging of prompts, verbose output and incoming tokens is now off. The settings file as it was is kept beside it, ending in .before-loom-scribe.\n");
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  }
  const bin = config.provider === "lmstudio" ? findLms() : undefined;
  const checks = privacyChecks(await privacyFacts({ provider: config.provider, baseUrl: config.baseUrl, linkStatus: bin ? new Lms(bin, run, whenOpen).linkStatus : undefined }));
  process.exit(printChecks(checks.length ? checks : [{ level: "ok", title: "Nothing found that keeps your stories outside Loom Scribe" }]) ? 0 : 1);
} else if (command === "doctor") {
  process.exit((await doctor()) ? 0 : 1);
} else if (command === "update") {
  process.exit((await update()) ? 0 : 1);
} else if (command === "upgrade") {
  process.exit((await upgrade()) ? 0 : 1);
} else if (command === "bench") {
  const saved = getProviderConfig(openDb(dbPath));
  const baseUrl = flag("base-url") ?? saved.baseUrl;
  const model = flag("model") || saved.extractModel || saved.chatModel;
  const provider = createProvider(flag("base-url") ? "openai-compatible" : saved.provider, { baseUrl, apiKey: saved.apiKey });
  if (has("recall")) process.exit((await runRecallBench({ provider, model: flag("model") ?? saved.embedModel })) ? 0 : 1);
  const trial = flag("trial");
  const result = await runBench({
    provider,
    model,
    verbose: rest.includes("--verbose"),
    clock: has("clock"),
    timeOnly: has("time"),
    only: flag("only"),
    limitMs: Number(flag("read-limit") ?? 0) * 1000 || undefined,
    trialMinutes: trial === undefined ? DEFAULT_TRIAL_MINUTES : Number(trial) || 0,
  });
  process.exit(result && !result.stopped && result.failed === 0 ? 0 : 1);
} else {
  console.log(command === "--version" || command === "version" ? `Loom Scribe ${VERSION}` : HELP);
  process.exit(["help", "--help", "-h", "--version", "version"].includes(command) ? 0 : 1);
}
