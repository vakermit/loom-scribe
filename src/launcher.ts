import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { STARTER } from "./shared/catalog.ts";

/** What `start` did, so that `stop` can undo exactly that and nothing it did not do. */
export interface RunState {
  pid: number;
  port: number;
  startedAt: string;
  /** `start` started LM Studio's server because it was not running. */
  lmsServerStarted: boolean;
  /** Models `start` loaded because they were not in memory. */
  modelsLoaded: string[];
}

export interface Health {
  ok: boolean;
  version: string;
  pid: number;
}

export const statePath = (dataDir: string) => join(dataDir, "loom-scribe.run.json");
export const logPath = (dataDir: string) => join(dataDir, "loom-scribe.log");

export function readState(dataDir: string): RunState | undefined {
  try {
    const s = JSON.parse(readFileSync(statePath(dataDir), "utf8")) as RunState;
    return typeof s.pid === "number" && typeof s.port === "number" ? { ...s, modelsLoaded: s.modelsLoaded ?? [], lmsServerStarted: Boolean(s.lmsServerStarted) } : undefined;
  } catch {
    return undefined;
  }
}

export function writeState(dataDir: string, state: RunState): void {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(statePath(dataDir), JSON.stringify(state, null, 2));
}

export function clearState(dataDir: string): void {
  rmSync(statePath(dataDir), { force: true });
}

/** What `start` brought up for the models: LM Studio's server, and the models it loaded. */
export type ModelsUp = Pick<RunState, "lmsServerStarted" | "modelsLoaded">;

/**
 * `stop --keep-model` leaves LM Studio as it is, for a quick restart. What `start` had brought up is noted here, so
 * that the next `start` takes it over and a later `stop` still puts it away. Without this, a restart would find the
 * model already loaded, think it was none of its doing, and leave it loaded for good.
 */
export const keptPath = (dataDir: string) => join(dataDir, "loom-scribe.kept.json");

export function keepModels(dataDir: string, up: ModelsUp): void {
  if (!up.lmsServerStarted && up.modelsLoaded.length === 0) return;
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(keptPath(dataDir), JSON.stringify({ lmsServerStarted: up.lmsServerStarted, modelsLoaded: up.modelsLoaded }, null, 2));
}

/** What a stop with --keep-model left running, read once: the file is gone afterwards. */
export function takeKept(dataDir: string): ModelsUp | undefined {
  try {
    const k = JSON.parse(readFileSync(keptPath(dataDir), "utf8")) as Partial<ModelsUp>;
    rmSync(keptPath(dataDir), { force: true });
    return { lmsServerStarted: Boolean(k.lmsServerStarted), modelsLoaded: Array.isArray(k.modelsLoaded) ? k.modelsLoaded.filter((m): m is string => typeof m === "string") : [] };
  } catch {
    return undefined;
  }
}

/**
 * What this `start` is answerable for: what it brought up itself, and what a stop with --keep-model left running
 * that is running still. A model since unloaded, or a server since stopped, by someone else is none of its business.
 */
export function takeOver(started: ModelsUp, kept: ModelsUp | undefined, now: { serverRunning: boolean; loaded: string[] }): ModelsUp {
  if (!kept) return started;
  return {
    lmsServerStarted: started.lmsServerStarted || (kept.lmsServerStarted && now.serverRunning),
    modelsLoaded: [...new Set([...started.modelsLoaded, ...kept.modelsLoaded.filter((m) => now.loaded.includes(m))])],
  };
}

/** Asks whatever listens on the port whether it is Loom Scribe. Anything else, or nothing, is `undefined`. */
export async function health(port: number, timeoutMs = 1500): Promise<Health | undefined> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    const body = (await res.json()) as Partial<Health>;
    return res.ok && body.ok === true && typeof body.version === "string" ? { ok: true, version: body.version, pid: Number(body.pid) || 0 } : undefined;
  } catch {
    return undefined;
  }
}

export async function waitFor<T>(probe: () => Promise<T | undefined>, want: (v: T | undefined) => boolean, timeoutMs: number, everyMs = 200): Promise<T | undefined> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const v = await probe();
    if (want(v) || Date.now() >= until) return v;
    await Bun.sleep(everyMs);
  }
}

/**
 * Starts the server as a process of its own that outlives this command. Its output goes to the log file.
 * `cli` is the script to run; the single-file program has none and runs itself.
 */
export function spawnServer(options: { cli?: string; port: number; dataDir: string }): number {
  mkdirSync(options.dataDir, { recursive: true });
  const log = openSync(logPath(options.dataDir), "a");
  const child = Bun.spawn([process.execPath, ...(options.cli ? [options.cli] : []), "serve", "--port", String(options.port), "--data", options.dataDir], {
    stdio: ["ignore", log, log],
    detached: true,
    windowsHide: true,
  });
  child.unref();
  return child.pid;
}

/** The command that opens a URL in the default browser on this system. */
export function openCommand(url: string, platform: string = process.platform): string[] {
  if (platform === "win32") return ["cmd", "/c", "start", "", url];
  if (platform === "darwin") return ["open", url];
  return ["xdg-open", url];
}

// ---- LM Studio ----

export interface LmsModel {
  /** The key the model is loaded and addressed by. */
  key: string;
  type: "llm" | "embedding";
  name: string;
  sizeBytes: number;
  /** Loaded models only. */
  contextLength?: number;
  /** LM Studio says it reads images. */
  vision?: boolean;
  /** The model's own key. For a loaded model `key` is what it was loaded as, which can differ. */
  modelKey?: string;
}

export type Run = (cmd: string[]) => Promise<{ code: number; out: string }>;

export const run: Run = async (cmd) => {
  try {
    const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { code, out: out + err };
  } catch (err) {
    return { code: 127, out: String(err) };
  }
};

/** LM Studio's command-line tool: on the PATH, or where LM Studio puts it. */
export function findLms(env: Record<string, string | undefined> = process.env, home = homedir()): string | undefined {
  const exe = process.platform === "win32" ? "lms.exe" : "lms";
  const onPath = Bun.which("lms", { PATH: env.PATH ?? env.Path ?? "" });
  if (onPath) return onPath;
  const bundled = join(home, ".lmstudio", "bin", exe);
  return existsSync(bundled) ? bundled : undefined;
}

const parseModels = (text: string): LmsModel[] => {
  try {
    const list = JSON.parse(text.slice(text.indexOf("["))) as Record<string, unknown>[];
    return list.map((m) => ({
      key: String(m.identifier ?? m.modelKey ?? ""),
      type: m.type === "embedding" ? "embedding" : "llm",
      name: String(m.displayName ?? m.modelKey ?? ""),
      sizeBytes: Number(m.sizeBytes) || 0,
      contextLength: typeof m.contextLength === "number" ? m.contextLength : undefined,
      vision: m.vision === true,
      modelKey: String(m.modelKey ?? m.identifier ?? ""),
    }));
  } catch {
    return [];
  }
};

/**
 * LM Studio's command-line tool. Any lms command starts LM Studio in the background when it is not running, so with
 * isOpen given, the calls that only look (server status, ls, ps, link status) and the ones with nothing to do while it
 * is closed (unload, server stop) are not made then. Starting the server and loading a model still start it: that is
 * what they are asked for.
 */
export class Lms {
  private seen?: { at: number; open: Promise<boolean> };

  constructor(
    readonly bin: string,
    private readonly exec: Run = run,
    private readonly isOpen?: () => Promise<boolean>,
  ) {}

  /** Whether LM Studio is running, so that asking lms will not start it. Looked at once every few seconds. */
  async open(): Promise<boolean> {
    if (!this.isOpen) return true;
    if (!this.seen || Date.now() - this.seen.at > 3000) this.seen = { at: Date.now(), open: this.isOpen().catch(() => true) };
    return this.seen.open;
  }

  async serverRunning(): Promise<boolean> {
    if (!(await this.open())) return false;
    const { out } = await this.exec([this.bin, "server", "status", "--json"]);
    try {
      return (JSON.parse(out.slice(out.indexOf("{"))) as { running?: boolean }).running === true;
    } catch {
      return false;
    }
  }
  startServer = async () => (await this.exec([this.bin, "server", "start"])).code === 0;
  stopServer = async () => !(await this.open()) || (await this.exec([this.bin, "server", "stop"])).code === 0;
  /** Models downloaded to this machine, or none listed while LM Studio is closed, unless wake says to start it. */
  onDisk = async (wake = false) => (wake || (await this.open()) ? parseModels((await this.exec([this.bin, "ls", "--json"])).out) : []);
  /** Models in memory right now: none while LM Studio is closed. */
  loaded = async () => ((await this.open()) ? parseModels((await this.exec([this.bin, "ps", "--json"])).out) : []);
  load = async (key: string, contextLength?: number) =>
    this.exec([this.bin, "load", key, ...(contextLength ? ["-c", String(contextLength)] : []), "-y"]);
  /** A closed LM Studio holds no model, so there is nothing to unload. */
  unload = async (key: string) => !(await this.open()) || (await this.exec([this.bin, "unload", key])).code === 0;
  /** What `lms link status` says, as text: nothing while LM Studio is closed. */
  linkStatus = async () => {
    if (!(await this.open())) return "";
    const r = await this.exec([this.bin, "link", "status"]);
    return r.out;
  };
}

/** True for a model server on this machine, which is the only kind `start` and `stop` will touch. */
export function isLocalUrl(baseUrl: string): boolean {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

/** Whether a model server answers at the address, and which models it offers. */
export async function serverModels(baseUrl: string, apiKey = "", timeoutMs = 2500): Promise<string[] | undefined> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/models`, {
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return undefined;
    const body = (await res.json()) as { data?: { id: string }[] };
    return (body.data ?? []).map((m) => m.id);
  } catch {
    return undefined;
  }
}

// ---- doctor ----

export type Level = "ok" | "warn" | "fail" | "info";

export interface Check {
  level: Level;
  title: string;
  /** What to do about it, when there is something to do. */
  fix?: string;
}

export interface DoctorInput {
  bunVersion: string;
  depsInstalled: boolean;
  uiBuilt: boolean;
  dataWritable: boolean;
  running?: Health;
  /** Running as the single-file program, which has no Bun, dependencies or UI build of its own to check. */
  bundled?: boolean;
  port: number;
  /** Something other than Loom Scribe is listening on the port. */
  portTaken: boolean;
  provider: string;
  baseUrl: string;
  chatModel: string;
  extractModel: string;
  /** The embedding model for recall by meaning, or empty. */
  embedModel?: string;
  /** Model ids the server offers, or undefined when it does not answer. */
  served?: string[];
  lmsFound: boolean;
  /** LM Studio is not running, so it was not asked which models it has: asking would have started it. */
  lmsClosed?: boolean;
  onDisk: LmsModel[];
  loaded: LmsModel[];
  /** The largest context length any world is set to. */
  worldContext: number;
  /** Dependencies missing or at a version package.json does not accept, when that was looked at. */
  staleDeps?: string[];
  /** The web UI was built before its source last changed. */
  uiStale?: boolean;
  /** The `loom-scribe` command on the PATH, when that was looked at. */
  command?: { found: boolean; here: boolean; where?: string };
  /** Where this copy stands in git, when it is a checkout. */
  git?: { ok: boolean; reason?: string; current?: string; head?: string; upstream?: string; available?: string; behind: number; changed: number };
}

const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

/** A model the benchmark in BENCH.md was developed against, offered when nothing is on disk yet. */
export const SUGGESTED_MODEL = { get: STARTER.get, name: STARTER.name, size: "about 7 GB at Q4" };

/** Turns what was found on the machine into a list of findings. No side effects, so it can be tested as a table. */
export function diagnose(d: DoctorInput): Check[] {
  const out: Check[] = [];
  const [major = 0, minor = 0] = d.bunVersion.split(".").map(Number);
  // The single-file program carries its runtime, its libraries and the web UI: there is nothing to install or build.
  if (d.bundled) out.push({ level: "ok", title: "Single-file program, with its runtime and web UI inside" });
  else out.push(
    major > 1 || (major === 1 && minor >= 3)
      ? { level: "ok", title: `Bun ${d.bunVersion}` }
      : { level: "fail", title: `Bun ${d.bunVersion} is older than 1.3`, fix: "Update with: bun upgrade" },
  );
  if (!d.bundled) {
    if (d.git?.ok) {
      const g = d.git;
      out.push({ level: "ok", title: `Version ${g.current} (${g.head})` });
      if (g.behind > 0) out.push({ level: "info", title: `A newer version, ${g.available}, was found on ${g.upstream} the last time it was checked`, fix: "Get it with: loom-scribe upgrade" });
      if (g.changed > 0) out.push({ level: "info", title: `${g.changed} tracked file${g.changed === 1 ? " has" : "s have"} been changed in this folder`, fix: "loom-scribe upgrade will not pull over them: commit them or put them aside with git stash first" });
    } else if (d.git) out.push({ level: "info", title: `${d.git.reason}, so loom-scribe update and upgrade cannot be used here` });
    if (!d.depsInstalled) out.push({ level: "fail", title: "Dependencies are not installed", fix: "Run: loom-scribe doctor --fix   (or: bun install)" });
    else if (d.staleDeps?.length) out.push({ level: "fail", title: `Dependencies are out of date: ${d.staleDeps.slice(0, 4).join(", ")}${d.staleDeps.length > 4 ? ", ..." : ""}`, fix: "Run: loom-scribe doctor --fix   (or: bun install)" });
    else out.push({ level: "ok", title: "Dependencies installed" });
    if (!d.uiBuilt) out.push({ level: "fail", title: "The web UI has not been built", fix: "Run: loom-scribe doctor --fix   (or: bun run build)" });
    else if (d.uiStale) out.push({ level: "warn", title: "The web UI was built before its source last changed", fix: "Run: loom-scribe doctor --fix   (or: bun run build)" });
    else out.push({ level: "ok", title: "Web UI built" });
    if (d.command && !d.command.found) out.push({ level: "info", title: "There is no loom-scribe command on the PATH", fix: "Run the installer again (install.ps1 or install.sh) to add it, or run: bun src/cli.ts <command>" });
    else if (d.command && !d.command.here) out.push({ level: "warn", title: `The loom-scribe command on the PATH (${d.command.where}) runs another copy`, fix: "Run this folder's installer to point it here" });
    else if (d.command) out.push({ level: "ok", title: "The loom-scribe command runs this copy" });
  }
  out.push(d.dataWritable ? { level: "ok", title: "Data folder is writable" } : { level: "fail", title: "The data folder cannot be written to", fix: "Check its permissions, or choose another with --data <dir>" });
  if (d.running) out.push({ level: "ok", title: `Loom Scribe ${d.running.version} is running at http://localhost:${d.port}` });
  else if (d.portTaken) out.push({ level: "fail", title: `Port ${d.port} is in use by another program`, fix: "Stop that program, or start with --port <number>" });
  else out.push({ level: "info", title: `Loom Scribe is not running (port ${d.port} is free)`, fix: "Start it with: loom-scribe start" });

  const lmStudio = d.provider === "lmstudio";
  const local = isLocalUrl(d.baseUrl);
  if (lmStudio && local) {
    out.push(
      d.lmsFound
        ? d.lmsClosed
          ? { level: "info", title: "LM Studio is not open, so its models were not listed (asking would start it)", fix: "Open LM Studio and run this again to check the models, or run: loom-scribe start" }
          : { level: "ok", title: "LM Studio command-line tool found" }
        : {
            level: d.served ? "warn" : "fail",
            title: "LM Studio's command-line tool (lms) was not found",
            fix: "Install LM Studio from https://lmstudio.ai and open it once. Without lms, start its server and load models from the LM Studio window.",
          },
    );
  }
  // With LM Studio's tool at hand, a server that is down between sessions is the normal state: start brings it up.
  const canBringUp = lmStudio && local && d.lmsFound;
  if (d.served) out.push({ level: "ok", title: `Model server answers at ${d.baseUrl}` });
  else if (canBringUp && !d.running) out.push({ level: "info", title: "LM Studio's server is not running", fix: "loom-scribe start will start it" });
  else
    out.push({
      level: "fail",
      title: `No model server answers at ${d.baseUrl}`,
      fix: canBringUp
        ? "Run: lms server start"
        : d.provider === "ollama"
          ? "Start Ollama (open the Ollama app, or run: ollama serve), or correct the address in Settings"
          : d.provider === "koboldcpp"
            ? "Start KoboldCpp with a model loaded, or correct the address in Settings"
            : "Start your model server, or correct the address in Settings",
    });

  const llms = d.onDisk.filter((m) => m.type === "llm");
  // A closed LM Studio was not asked what it has, so what is on disk is not known.
  const listed = d.lmsFound && !d.lmsClosed;
  if (lmStudio && local && listed) {
    out.push(
      llms.length > 0
        ? { level: "ok", title: `${llms.length} chat ${llms.length === 1 ? "model" : "models"} on disk` }
        : {
            level: "fail",
            title: "No chat model has been downloaded",
            fix: `Download one in LM Studio, or run: lms get ${SUGGESTED_MODEL.get}  (${SUGGESTED_MODEL.name}, ${SUGGESTED_MODEL.size}). BENCH.md compares several.`,
          },
    );
  }

  const known = (id: string) => d.onDisk.some((m) => m.key === id) || d.loaded.some((m) => m.key === id) || (d.served ?? []).includes(id);
  const checkModel = (role: string, id: string, sized = true) => {
    const canList = d.served !== undefined || (lmStudio && listed);
    if (canList && !known(id)) {
      out.push({ level: "fail", title: `The ${role} model "${id}" is not available`, fix: d.provider === "ollama" ? `Choose another in Settings, or fetch it with: ollama pull ${id}` : d.provider === "koboldcpp" ? "KoboldCpp serves the one model it was started with: choose that one in Settings" : lmStudio ? "Choose another in Settings, or download it in LM Studio" : "Choose another in Settings" });
      return;
    }
    const mem = d.loaded.find((m) => m.key === id);
    if (!lmStudio || !listed) out.push({ level: canList ? "ok" : "info", title: `${role[0]!.toUpperCase()}${role.slice(1)} model: ${id}` });
    else if (!mem && !d.running) out.push({ level: "info", title: `The ${role} model "${id}" is on disk and not loaded`, fix: "loom-scribe start will load it" });
    else if (!mem) out.push({ level: "warn", title: `The ${role} model "${id}" is not loaded`, fix: sized ? `Run: lms load ${id} -c ${d.worldContext}` : `Run: lms load ${id}` });
    else if (sized && mem.contextLength !== undefined && mem.contextLength < d.worldContext)
      out.push({
        level: "warn",
        title: `The ${role} model is loaded with a context of ${mem.contextLength} tokens, and a world is set to ${d.worldContext}`,
        fix: `Reload it with: lms load ${id} -c ${d.worldContext}   or lower the world's context length in Settings`,
      });
    else out.push({ level: "ok", title: `${role[0]!.toUpperCase()}${role.slice(1)} model "${id}" is loaded${sized && mem.contextLength ? ` (context ${mem.contextLength})` : ""}` });
  };
  if (!d.chatModel) {
    const pick = llms[0];
    out.push({
      level: "fail",
      title: "No chat model has been chosen",
      fix: pick ? `Open Settings in the app and choose one. On disk: ${llms.slice(0, 5).map((m) => `${m.key} (${gb(m.sizeBytes)})`).join(", ")}` : "Open Settings in the app once a model is available",
    });
  } else checkModel("chat", d.chatModel);
  if (d.extractModel && d.extractModel !== d.chatModel) checkModel("reader", d.extractModel);
  if (d.embedModel) checkModel("recall", d.embedModel, false);
  else if (lmStudio && listed) {
    const have = d.onDisk.filter((m) => m.type === "embedding");
    out.push({
      level: "info",
      title: "No recall model is chosen, so earlier scenes are recalled by matching words only",
      fix: have.length > 0 ? `To recall by meaning too, choose one in Settings. On disk: ${have.map((m) => m.key).join(", ")}` : "To recall by meaning too, download an embedding model in LM Studio (nomic-embed-text is small) and choose it in Settings",
    });
  }
  return out;
}

const MARK: Record<Level, string> = { ok: "ok  ", warn: "WARN", fail: "FAIL", info: "-   " };

export function printChecks(checks: Check[], write: (line: string) => void = console.log): boolean {
  for (const c of checks) {
    write(`${MARK[c.level]}  ${c.title}`);
    if (c.fix && c.level !== "ok") write(`      ${c.fix}`);
  }
  const fails = checks.filter((c) => c.level === "fail").length;
  const warns = checks.filter((c) => c.level === "warn").length;
  write("");
  write(fails === 0 && warns === 0 ? "Everything is in place." : `${fails} to fix, ${warns} to look at.`);
  return fails === 0;
}
