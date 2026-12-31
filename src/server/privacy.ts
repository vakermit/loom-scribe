/**
 * Where story text may be kept outside Loom Scribe: the model server's own logs and settings. LM Studio can write
 * every prompt (the whole world record, the history and what the player typed) to its log files, and LM Link can run
 * a model at localhost:1234 on another device. This reads LM Studio's settings and its log folder's size, never the
 * logs themselves, and says what to change. The one change it makes, and only when asked, is to turn LM Studio's
 * prompt logging off in its server settings file, with LM Studio quit and a copy of the file kept.
 */
import { copyFileSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Check } from "../launcher.ts";
import { isLocalUrl } from "../launcher.ts";

/** A setting read from LM Studio: true or false, or null when it could not be read (never taken to mean off). */
export type Known = boolean | null;

export interface LmLogging {
  /** The settings file was there and could be read. */
  found: boolean;
  /** Prompts and replies written to the log files. */
  logSensitiveData: Known;
  verbose: Known;
  /** Each token the model writes, logged as it comes. */
  logIncomingTokens: Known;
}

export interface PrivacyFacts {
  provider: string;
  baseUrl: string;
  /** LM Studio's folder, when LM Studio is installed. */
  lmStudio?: {
    logging: LmLogging;
    logs: LogFolder | null;
    link: "on" | "off" | "unknown";
  };
  /** OLLAMA_DEBUG is set, which makes Ollama log what it is sent. */
  ollamaDebug?: boolean;
}

export interface LogFolder {
  path: string;
  bytes: number;
  files: number;
}

export const lmStudioHome = (home = homedir()) => join(home, ".lmstudio");

export function readLmLogging(dir: string): LmLogging {
  const unknown: LmLogging = { found: false, logSensitiveData: null, verbose: null, logIncomingTokens: null };
  try {
    const config = JSON.parse(readFileSync(join(dir, ".internal", "http-server-config.json"), "utf8")) as Record<string, unknown>;
    const flag = (key: string): Known => (typeof config[key] === "boolean" ? (config[key] as boolean) : null);
    return { found: true, logSensitiveData: flag("logSensitiveData"), verbose: flag("verbose"), logIncomingTokens: flag("logIncomingTokens") };
  } catch {
    return unknown;
  }
}

/** The size of LM Studio's log folder, from file sizes alone. */
export function logFolder(dir: string): LogFolder | null {
  const path = join(dir, "server-logs");
  if (!existsSync(path)) return null;
  let bytes = 0;
  let files = 0;
  const walk = (p: string) => {
    for (const name of readdirSync(p)) {
      const full = join(p, name);
      try {
        const s = statSync(full);
        if (s.isDirectory()) walk(full);
        else (bytes += s.size), files++;
      } catch {
        // A file rotated away while counting.
      }
    }
  };
  try {
    walk(path);
  } catch {
    return null;
  }
  return { path, bytes, files };
}

/** `lms link status`. Off only when it says so: anything else may be routing prompts to another device. */
export function parseLinkStatus(out: string): "on" | "off" | "unknown" {
  const text = out.toLowerCase();
  if (!text.trim()) return "unknown";
  if (/not running|disabled|not enabled|is off/.test(text)) return "off";
  if (/running|enabled|connected|is on/.test(text)) return "on";
  return "unknown";
}

const configPath = (dir: string) => join(dir, ".internal", "http-server-config.json");

/** Whether LM Studio (the app or its background service) is running: it would write its settings back over a change. */
export async function lmStudioRunning(dir: string, platform = process.platform): Promise<boolean> {
  try {
    const pid = Number(readFileSync(join(dir, ".internal", "llmster-pid.lock"), "utf8").trim());
    if (pid > 0) {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        // Not running, or not ours to signal; the process list says.
      }
    }
  } catch {
    // No lock file.
  }
  try {
    const cmd = platform === "win32" ? ["tasklist", "/FO", "CSV", "/NH"] : ["ps", "-A", "-o", "comm="];
    const out = await new Response(Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore" }).stdout).text();
    return /lm[ -]?studio|llmster/i.test(out);
  } catch {
    return false;
  }
}

/**
 * Turns off LM Studio's logging of prompts, verbose output and incoming tokens, by its server settings file. Refused
 * while LM Studio runs. The file as it was is kept beside it, and the new one is written whole and renamed into place.
 */
export async function turnOffLmLogging(dir: string, running: (dir: string) => Promise<boolean> = lmStudioRunning): Promise<LmLogging> {
  const path = configPath(dir);
  if (!existsSync(path)) throw Object.assign(new Error("LM Studio's server settings file was not found, so there is nothing to change. Check its Developer settings instead."), { status: 404 });
  if (await running(dir)) throw Object.assign(new Error("Quit LM Studio fully first, from its window and from its icon by the clock, then try again. It writes its settings back when it closes."), { status: 409 });
  const config = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  copyFileSync(path, `${path}.before-loom-scribe`);
  const next = { ...config, logSensitiveData: false, verbose: false, logIncomingTokens: false };
  writeFileSync(`${path}.tmp`, JSON.stringify(next, null, 2));
  renameSync(`${path}.tmp`, path);
  return readLmLogging(dir);
}

/**
 * Deletes what is in LM Studio's log folder, the folder itself staying. Refused while LM Studio runs. Deleting is not
 * wiping: the files may stay in the recycle bin's reach, OneDrive or backups, and on an SSD in its spare blocks.
 */
export async function deleteLmLogs(dir: string, running: (dir: string) => Promise<boolean> = lmStudioRunning): Promise<LogFolder> {
  const folder = logFolder(dir);
  if (!folder) return { path: join(dir, "server-logs"), bytes: 0, files: 0 };
  if (await running(dir)) throw Object.assign(new Error("Quit LM Studio fully first, from its window and from its icon by the clock, then try again."), { status: 409 });
  for (const name of readdirSync(folder.path)) rmSync(join(folder.path, name), { recursive: true, force: true });
  return folder;
}

export async function privacyFacts(input: { provider: string; baseUrl: string; linkStatus?: () => Promise<string>; home?: string; env?: Record<string, string | undefined> }): Promise<PrivacyFacts> {
  const facts: PrivacyFacts = { provider: input.provider, baseUrl: input.baseUrl };
  const dir = lmStudioHome(input.home);
  if (input.provider === "lmstudio" && existsSync(dir)) {
    const link = input.linkStatus ? parseLinkStatus(await input.linkStatus().catch(() => "")) : "unknown";
    facts.lmStudio = { logging: readLmLogging(dir), logs: logFolder(dir), link };
  }
  const env = input.env ?? process.env;
  if (input.provider === "ollama") facts.ollamaDebug = !!env.OLLAMA_DEBUG && env.OLLAMA_DEBUG !== "0" && env.OLLAMA_DEBUG.toLowerCase() !== "false";
  return facts;
}

const mb = (bytes: number) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`);

/** What the facts mean for the story's privacy, in the doctor's terms. */
export function privacyChecks(f: PrivacyFacts): Check[] {
  const out: Check[] = [];
  let host = f.baseUrl;
  try {
    host = new URL(f.baseUrl).host;
  } catch {
    // Shown as typed.
  }
  if (f.baseUrl && !isLocalUrl(f.baseUrl))
    out.push({
      level: "warn",
      title: `The model server is at ${host}, not on this computer: every prompt, with the world and the story so far, goes there`,
      fix: "That is fine for a server of your own. If it is not yours, its owner can read and keep what you play.",
    });

  const lm = f.lmStudio;
  if (lm) {
    const { logging } = lm;
    const on = [logging.logSensitiveData && "prompts and replies", logging.verbose && "verbose logging", logging.logIncomingTokens && "each token the model writes"].filter(Boolean);
    if (!logging.found)
      out.push({ level: "info", title: "Could not read LM Studio's logging settings, so whether it logs your prompts is not known", fix: "In LM Studio's Developer section, check that logging of prompts (sensitive data) and verbose logging are off." });
    else if (on.length > 0)
      out.push({
        level: "warn",
        title: `LM Studio writes your prompts to its log files on disk (${on.join(", ")})`,
        fix: "Quit LM Studio fully (also from its icon by the clock) and run `loom-scribe privacy --lmstudio-logging off`, or use Turn it off on the Models page: it changes those three settings in LM Studio's server settings file and keeps a copy of the file. Or, in LM Studio, turn on Developer Mode (Settings, Developer) to find them in the server's settings. Restarting LM Studio also clears the lines it keeps in memory.",
      });
    else if (logging.logSensitiveData === false && logging.verbose === false)
      out.push({ level: "ok", title: "LM Studio does not log your prompts" });
    else out.push({ level: "info", title: "Some of LM Studio's logging settings could not be read", fix: "In LM Studio's Developer section, check that logging of prompts (sensitive data) and verbose logging are off." });

    if (lm.logs && lm.logs.files > 0)
      out.push({
        level: on.length > 0 ? "warn" : "info",
        title: `LM Studio's log folder holds ${mb(lm.logs.bytes)} in ${lm.logs.files} files: ${lm.logs.path}`,
        fix: "Logs written while prompts were logged hold your stories in plain text. If you no longer want them, quit LM Studio fully and delete what is in that folder. Deleting is not wiping: copies may stay in the recycle bin, OneDrive or backups.",
      });

    if (lm.link === "on")
      out.push({
        level: "warn",
        title: "LM Link is on: a model at localhost may run on another of your devices, and your prompts go there",
        fix: "Run `lms link status` to see the devices, or `lms link disable` to keep every prompt on this computer.",
      });
    else if (lm.link === "unknown") out.push({ level: "info", title: "Whether LM Link is on could not be told", fix: "Run `lms link status`. When it is on, a model at localhost may run on another device." });
  }

  if (f.ollamaDebug) out.push({ level: "warn", title: "OLLAMA_DEBUG is set, so Ollama logs what it is sent", fix: "Unset OLLAMA_DEBUG and restart Ollama." });
  if (f.provider === "koboldcpp") out.push({ level: "info", title: "KoboldCpp prints every prompt when started with --debugmode", fix: "Start it without --debugmode, and do not keep its console output." });
  return out;
}
