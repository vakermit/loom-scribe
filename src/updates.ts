import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { type Run, run as defaultRun } from "./launcher.ts";

/** Where a copy that is not a git checkout gets a newer version. */
export const RELEASES = "https://github.com/vakermit/loom-scribe/releases";

/** A version as a person reads it: the last tag, and how many commits came after it. "0.5.0", or "0.5.0+5". */
export function versionLabel(describe: string): string {
  // `git describe --tags --long` gives v0.5.0-5-g6b675a9; a tag name may itself hold dashes.
  const m = /^v?(.*)-(\d+)-g[0-9a-f]+$/.exec(describe.trim());
  if (!m) return describe.trim().replace(/^v/, "");
  return m[2] === "0" ? m[1]! : `${m[1]}+${m[2]}`;
}

export interface GitState {
  /** This folder is a git checkout with a branch that follows another. */
  ok: boolean;
  /** Why not, when it is not. */
  reason?: string;
  branch?: string;
  upstream?: string;
  /** This copy, as "0.5.0+5". */
  current?: string;
  head?: string;
  /** What is waiting on the branch it follows, as of the last fetch. */
  available?: string;
  /** Commits there that are not here, newest first: short hash and subject. */
  behind: { hash: string; subject: string }[];
  /** Commits here that are not there. */
  ahead: number;
  /** Tracked files changed in this folder. Data and builds are not tracked, so they never count. */
  changed: string[];
}

/** Runs git in a folder. Only the exit code and the output, never a prompt for a password. */
export function git(root: string, exec: Run = defaultRun) {
  return (...args: string[]) => exec(["git", "-C", root, ...args]);
}

/** Reads where this copy stands against the branch it follows. Fetches first only when asked. */
export async function gitState(root: string, options: { fetch?: boolean; exec?: Run } = {}): Promise<GitState & { fetchError?: string }> {
  const g = git(root, options.exec);
  const none = { ok: false, behind: [], ahead: 0, changed: [] };
  if (!existsSync(join(root, ".git"))) return { ...none, reason: "This copy of Loom Scribe is not a git checkout" };
  const inside = await g("rev-parse", "--is-inside-work-tree");
  if (inside.code !== 0) return { ...none, reason: inside.code === 127 ? "git is not installed" : "This folder is not a git checkout git can read" };
  const branch = (await g("rev-parse", "--abbrev-ref", "HEAD")).out.trim();
  const head = (await g("rev-parse", "--short", "HEAD")).out.trim();
  const current = versionLabel((await g("describe", "--tags", "--long", "HEAD")).out) || head;
  const changed = (await g("status", "--porcelain", "--untracked-files=no")).out.split("\n").map((l) => l.slice(3).trim()).filter(Boolean);
  const upstreamRun = await g("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}");
  if (branch === "HEAD" || upstreamRun.code !== 0)
    return { ...none, branch, head, current, changed, reason: branch === "HEAD" ? "No branch is checked out, so there is nothing to follow" : `The branch ${branch} does not follow one on GitHub` };
  const upstream = upstreamRun.out.trim();
  let fetchError: string | undefined;
  if (options.fetch) {
    const remote = upstream.split("/")[0]!;
    const fetched = await g("fetch", "--quiet", "--tags", remote);
    if (fetched.code !== 0) fetchError = fetched.out.trim().split("\n").at(-1) || "git fetch failed";
  }
  const log = (await g("log", "--format=%h %s", `HEAD..${upstream}`)).out.split("\n").filter(Boolean);
  const behind = log.map((l) => ({ hash: l.slice(0, l.indexOf(" ")), subject: l.slice(l.indexOf(" ") + 1) }));
  const ahead = Number((await g("rev-list", "--count", `${upstream}..HEAD`)).out.trim()) || 0;
  const available = behind.length ? versionLabel((await g("describe", "--tags", "--long", upstream)).out) : current;
  return { ok: true, branch, upstream, head, current, available, behind, ahead, changed, fetchError };
}

/** What `update` says, line by line. */
export function updateReport(s: GitState & { fetchError?: string }): string[] {
  if (!s.ok) return [`${s.reason}, so it cannot be checked for updates here.`, `Newer versions are at ${RELEASES}`];
  const out: string[] = [];
  if (s.fetchError) out.push(`Could not reach ${s.upstream}: ${s.fetchError}`, "What follows is as of the last time it could.");
  out.push(`This copy: ${s.current} (${s.head}, on ${s.branch})`);
  if (s.behind.length === 0) {
    out.push("It is up to date.");
    if (s.ahead) out.push(`It has ${s.ahead} commit${s.ahead === 1 ? "" : "s"} of its own that ${s.upstream} does not.`);
    return out;
  }
  const n = s.behind.length;
  out.push(`New version available: ${s.available}, ${n} new commit${n === 1 ? "" : "s"}:`);
  for (const c of s.behind.slice(0, 15)) out.push(`  ${c.hash}  ${c.subject}`);
  if (n > 15) out.push(`  ...and ${n - 15} more`);
  const blocker = upgradeBlocker(s);
  out.push(blocker ? `Before upgrading: ${blocker}` : "Get it with: loom-scribe upgrade");
  return out;
}

/** Why `upgrade` cannot pull safely, or undefined when it can. */
export function upgradeBlocker(s: GitState): string | undefined {
  if (!s.ok) return s.reason;
  if (s.changed.length)
    return `${s.changed.length} file${s.changed.length === 1 ? " has" : "s have"} been changed in this folder (${s.changed.slice(0, 5).join(", ")}${s.changed.length > 5 ? ", ..." : ""}). Commit or put those changes aside (git stash) first.`;
  if (s.ahead && s.behind.length) return `this copy has ${s.ahead} commit${s.ahead === 1 ? "" : "s"} of its own and ${s.upstream} has moved on too. Merge or rebase by hand.`;
  return undefined;
}

// ---- what doctor checks that the installer sets up ----

/** Dependencies missing from node_modules, or there at a version package.json does not accept. */
export function staleDependencies(root: string): string[] {
  let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  try {
    pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  } catch {
    return [];
  }
  const wanted = { ...pkg.dependencies, ...pkg.devDependencies };
  const out: string[] = [];
  for (const [name, range] of Object.entries(wanted)) {
    try {
      const have = (JSON.parse(readFileSync(join(root, "node_modules", name, "package.json"), "utf8")) as { version: string }).version;
      if (!Bun.semver.satisfies(have, range)) out.push(`${name} ${have} (wants ${range})`);
    } catch {
      out.push(`${name} (missing)`);
    }
  }
  return out;
}

const newest = (path: string): number => {
  if (!existsSync(path)) return 0;
  const st = statSync(path);
  if (!st.isDirectory()) return st.mtimeMs;
  return Math.max(0, ...readdirSync(path).map((name) => newest(join(path, name))));
};

/** The web UI was built before its source last changed, as after a pull. */
export function uiOutOfDate(root: string): boolean {
  const built = join(root, "dist", "web", "index.html");
  if (!existsSync(built)) return false;
  const source = Math.max(newest(join(root, "web")), newest(join(root, "src", "shared")), newest(join(root, "package.json")));
  // A second's slack for file systems that round times.
  return source > statSync(built).mtimeMs + 1000;
}

/** Where the `loom-scribe` command on the PATH leads, if there is one. */
export function findCommand(root: string, path = process.env.PATH ?? process.env.Path ?? ""): { found: boolean; here: boolean; where?: string } {
  const where = Bun.which("loom-scribe", { PATH: path }) ?? undefined;
  if (!where) return { found: false, here: false };
  let text = "";
  try {
    text = readFileSync(where, "utf8");
  } catch {
    // Unreadable is the same as pointing somewhere unknown.
  }
  const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
  return { found: true, here: norm(text).includes(norm(join(root, "src", "cli.ts"))), where };
}
