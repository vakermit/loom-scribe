import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type DoctorInput, diagnose } from "../src/launcher.ts";
import { findCommand, gitState, staleDependencies, uiOutOfDate, updateReport, upgradeBlocker, versionLabel } from "../src/updates.ts";

const made: string[] = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "loom-upd-"));
  made.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of made) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Git's read-only object files can refuse on Windows; the system's temp cleanup gets them.
    }
  }
});

/** git with a throwaway identity and no signing, so the tests run the same on any machine. */
function sh(cwd: string, ...args: string[]): string {
  const p = Bun.spawnSync(["git", "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", "-c", "init.defaultBranch=main", ...args], { cwd });
  if (p.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${p.stderr.toString()}`);
  return p.stdout.toString();
}
const commit = (dir: string, file: string, text: string, message: string) => {
  writeFileSync(join(dir, file), text);
  sh(dir, "add", file);
  sh(dir, "commit", "-q", "-m", message);
};

/** A repository standing in for GitHub, tagged v0.1.0, and a copy of it as a player would have cloned it. */
function origin(): { upstream: string; copy: string } {
  const upstream = temp();
  sh(upstream, "init", "-q");
  commit(upstream, "a.txt", "one", "First");
  sh(upstream, "tag", "v0.1.0");
  const parent = temp();
  sh(parent, "clone", "-q", upstream, "copy");
  return { upstream, copy: join(parent, "copy") };
}

describe("version labels", () => {
  test("the last tag, and the commits after it", () => {
    expect(versionLabel("v0.5.0-5-g6b675a9")).toBe("0.5.0+5");
    expect(versionLabel("v0.5.0-0-g6b675a9\n")).toBe("0.5.0");
    expect(versionLabel("v1.0.0-rc-1-2-gabc1234")).toBe("1.0.0-rc-1+2");
  });
});

describe("update and upgrade", () => {
  test("a folder that is not a checkout says where newer versions are", async () => {
    const s = await gitState(temp());
    expect(s.ok).toBe(false);
    expect(updateReport(s).join("\n")).toContain("github.com/vakermit/loom-scribe/releases");
    expect(upgradeBlocker(s)).toContain("not a git checkout");
  });

  test("a copy that is current says so", async () => {
    const { copy } = origin();
    const s = await gitState(copy, { fetch: true });
    expect(s).toMatchObject({ ok: true, current: "0.1.0", behind: [], ahead: 0, changed: [] });
    expect(updateReport(s)).toContain("It is up to date.");
  });

  test("new commits upstream are found only after a fetch, with the version they make", async () => {
    const { upstream, copy } = origin();
    commit(upstream, "b.txt", "two", "Second");
    sh(upstream, "tag", "v0.2.0");
    commit(upstream, "c.txt", "three", "Third");

    expect((await gitState(copy)).behind).toEqual([]);
    const s = await gitState(copy, { fetch: true });
    expect(s.current).toBe("0.1.0");
    expect(s.available).toBe("0.2.0+1");
    expect(s.behind.map((c) => c.subject)).toEqual(["Third", "Second"]);
    const report = updateReport(s);
    expect(report).toContain("New version available: 0.2.0+1, 2 new commits:");
    expect(report.at(-1)).toBe("Get it with: loom-scribe upgrade");
    expect(upgradeBlocker(s)).toBeUndefined();
  });

  test("changed files and commits of its own each stop an upgrade, and say why", async () => {
    const { upstream, copy } = origin();
    commit(upstream, "b.txt", "two", "Second");

    writeFileSync(join(copy, "a.txt"), "changed here");
    writeFileSync(join(copy, "untracked.txt"), "never counts");
    const dirty = await gitState(copy, { fetch: true });
    expect(dirty.changed).toEqual(["a.txt"]);
    expect(upgradeBlocker(dirty)).toContain("1 file has been changed in this folder (a.txt)");

    sh(copy, "commit", "-q", "-am", "Mine");
    const diverged = await gitState(copy);
    expect(diverged.ahead).toBe(1);
    expect(upgradeBlocker(diverged)).toContain("Merge or rebase by hand");
  });

  test("an unreachable upstream is reported, not taken for up to date", async () => {
    const { upstream, copy } = origin();
    rmSync(upstream, { recursive: true, force: true });
    const s = await gitState(copy, { fetch: true });
    expect(s.fetchError).toBeTruthy();
    expect(updateReport(s)[0]).toContain("Could not reach origin/main");
  });
});

describe("what doctor checks of the install", () => {
  test("dependencies missing or at a version package.json does not accept", () => {
    const dir = temp();
    writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: { good: "^1.2.0", old: "^2.0.0", gone: "1.0.0" } }));
    for (const [name, version] of [["good", "1.4.0"], ["old", "1.9.9"]]) {
      mkdirSync(join(dir, "node_modules", name!), { recursive: true });
      writeFileSync(join(dir, "node_modules", name!, "package.json"), JSON.stringify({ version }));
    }
    expect(staleDependencies(dir)).toEqual(["old 1.9.9 (wants ^2.0.0)", "gone (missing)"]);
  });

  test("a web UI built before its source changed is out of date", () => {
    const dir = temp();
    mkdirSync(join(dir, "dist", "web"), { recursive: true });
    mkdirSync(join(dir, "web", "src"), { recursive: true });
    writeFileSync(join(dir, "web", "src", "App.tsx"), "x");
    writeFileSync(join(dir, "dist", "web", "index.html"), "x");
    const old = new Date(Date.now() - 60_000);
    utimesSync(join(dir, "web", "src", "App.tsx"), old, old);
    expect(uiOutOfDate(dir)).toBe(false);
    utimesSync(join(dir, "dist", "web", "index.html"), new Date(old.getTime() - 60_000), new Date(old.getTime() - 60_000));
    expect(uiOutOfDate(dir)).toBe(true);
  });

  test("the loom-scribe command on the PATH, and whether it runs this copy", () => {
    const bin = temp();
    const name = process.platform === "win32" ? "loom-scribe.cmd" : "loom-scribe";
    expect(findCommand("/somewhere", bin).found).toBe(false);
    writeFileSync(join(bin, name), `bun "${join("/somewhere", "src", "cli.ts")}" %*`);
    chmodSync(join(bin, name), 0o755);
    expect(findCommand("/somewhere", bin)).toMatchObject({ found: true, here: true });
    expect(findCommand("/elsewhere", bin)).toMatchObject({ found: true, here: false });
  });

  const base: DoctorInput = {
    bunVersion: "1.3.14",
    depsInstalled: true,
    uiBuilt: true,
    dataWritable: true,
    port: 4747,
    portTaken: false,
    provider: "openai-compatible",
    baseUrl: "http://localhost:1234/v1",
    chatModel: "m",
    extractModel: "",
    served: ["m"],
    lmsFound: false,
    onDisk: [],
    loaded: [],
    worldContext: 8192,
  };
  const find = (over: Partial<DoctorInput>, part: string) => diagnose({ ...base, ...over }).find((c) => c.title.includes(part));

  test("findings for the version, stale dependencies, a stale build and the command", () => {
    const git = { ok: true, current: "0.5.0+5", head: "6b675a9", upstream: "origin/main", available: "0.6.0", behind: 3, changed: 0 };
    expect(find({ git }, "Version")?.title).toBe("Version 0.5.0+5 (6b675a9)");
    expect(find({ git }, "newer version")).toMatchObject({ level: "info", fix: "Get it with: loom-scribe upgrade" });
    expect(find({ git: { ...git, behind: 0, changed: 2 } }, "tracked files")?.level).toBe("info");
    expect(find({ git: { ok: false, reason: "This copy of Loom Scribe is not a git checkout", behind: 0, changed: 0 } }, "not a git checkout")?.level).toBe("info");
    expect(find({ staleDeps: ["react 19.0.0 (wants ^19.3.1)"] }, "out of date")).toMatchObject({ level: "fail" });
    expect(find({ uiStale: true }, "built before")?.level).toBe("warn");
    expect(find({ command: { found: true, here: false, where: "/x/loom-scribe" } }, "another copy")?.level).toBe("warn");
    expect(find({ command: { found: false, here: false } }, "no loom-scribe command")?.level).toBe("info");
    // The single-file program has none of these to check.
    expect(diagnose({ ...base, bundled: true, git, uiStale: true }).some((c) => c.title.includes("Version") || c.title.includes("built before"))).toBe(false);
  });
});
