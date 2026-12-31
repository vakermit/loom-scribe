import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type DoctorInput, Lms, clearState, diagnose, keepModels, keptPath, takeKept, takeOver, health, isLocalUrl, openCommand, printChecks, readState, statePath, writeState } from "../src/launcher.ts";

const root = join(import.meta.dir, "..");
const GB = 1e9;

/** A healthy LM Studio setup with the app stopped; each test changes what it is about. */
const found = (over: Partial<DoctorInput> = {}): DoctorInput => ({
  bunVersion: "1.3.14",
  depsInstalled: true,
  uiBuilt: true,
  dataWritable: true,
  port: 4747,
  portTaken: false,
  provider: "lmstudio",
  baseUrl: "http://localhost:1234/v1",
  chatModel: "story-12b",
  extractModel: "",
  served: ["story-12b"],
  lmsFound: true,
  onDisk: [{ key: "story-12b", type: "llm", name: "Story 12B", sizeBytes: 7 * GB }],
  loaded: [{ key: "story-12b", type: "llm", name: "Story 12B", sizeBytes: 7 * GB, contextLength: 8192 }],
  worldContext: 8192,
  ...over,
});
const levels = (d: DoctorInput) => diagnose(d).map((c) => c.level);
const line = (d: DoctorInput, part: string) => diagnose(d).find((c) => c.title.includes(part));

describe("doctor", () => {
  test("a working setup has nothing to fix", () => {
    expect(levels(found()).filter((l) => l === "fail" || l === "warn")).toEqual([]);
    expect(line(found(), "is loaded")?.title).toBe('Chat model "story-12b" is loaded (context 8192)');
  });

  test("an old Bun, missing dependencies, no build and a read-only data folder are each a failure with a fix", () => {
    for (const [over, part] of [
      [{ bunVersion: "1.2.9" }, "older than 1.3"],
      [{ depsInstalled: false }, "Dependencies are not installed"],
      [{ uiBuilt: false }, "has not been built"],
      [{ dataWritable: false }, "cannot be written"],
      [{ portTaken: true }, "in use by another program"],
    ] as const) {
      const c = line(found(over), part)!;
      expect(c.level).toBe("fail");
      expect(c.fix).toBeTruthy();
    }
  });

  test("LM Studio stopped between sessions is normal when start can bring it up", () => {
    const stopped = found({ served: undefined, loaded: [] });
    expect(levels(stopped)).not.toContain("fail");
    expect(line(stopped, "server is not running")?.fix).toBe("loom-scribe start will start it");
    expect(line(stopped, "on disk and not loaded")?.level).toBe("info");
    // With the app up and no model server behind it, nothing can be narrated: that is a failure.
    const up = { ...stopped, running: { ok: true, version: "0.2.0", pid: 1 } };
    expect(line(up, "No model server answers")?.level).toBe("fail");
    expect(line({ ...up, served: [] }, "is not loaded")?.level).toBe("warn");
  });

  test("LM Studio closed is not asked about models, and what it would say is not called missing", () => {
    const closed = found({ lmsClosed: true, served: undefined, onDisk: [], loaded: [], embedModel: "embed-small" });
    expect(levels(closed)).not.toContain("fail");
    expect(levels(closed)).not.toContain("warn");
    expect(line(closed, "LM Studio is not open")?.level).toBe("info");
    expect(line(closed, "LM Studio is not open")?.fix).toContain("Open LM Studio");
    expect(line(closed, "No chat model has been downloaded")).toBeUndefined();
    expect(line(closed, "is not available")).toBeUndefined();
    expect(line(closed, "Chat model: story-12b")?.level).toBe("info");
    expect(line(closed, "Recall model: embed-small")?.level).toBe("info");
  });

  test("LM Studio missing is a failure, unless a server answers anyway", () => {
    const none = found({ lmsFound: false, served: undefined, onDisk: [], loaded: [] });
    expect(line(none, "command-line tool (lms) was not found")?.level).toBe("fail");
    expect(line(none, "command-line tool")?.fix).toContain("https://lmstudio.ai");
    expect(line(found({ lmsFound: false, onDisk: [], loaded: [] }), "command-line tool")?.level).toBe("warn");
  });

  test("no model on disk, no model chosen, and a chosen model that is gone", () => {
    const empty = found({ onDisk: [], loaded: [], served: [], chatModel: "" });
    expect(line(empty, "No chat model has been downloaded")?.fix).toContain("lms get ");
    expect(line(empty, "No chat model has been chosen")?.level).toBe("fail");
    const unchosen = found({ chatModel: "" });
    expect(line(unchosen, "No chat model has been chosen")?.fix).toContain("story-12b (7.0 GB)");
    expect(line(found({ chatModel: "gone-7b" }), '"gone-7b" is not available')?.level).toBe("fail");
    // An embedding model on disk is not a chat model.
    expect(line(found({ onDisk: [{ key: "embed", type: "embedding", name: "E", sizeBytes: GB }], loaded: [], served: [], chatModel: "" }), "No chat model has been downloaded")).toBeDefined();
  });

  test("a model loaded with less context than a world expects is pointed out, and a separate reader model is checked too", () => {
    const small = found({ worldContext: 16384 });
    expect(line(small, "context of 8192 tokens, and a world is set to 16384")?.level).toBe("warn");
    const reader = found({ extractModel: "reader-9b" });
    expect(line(reader, 'reader model "reader-9b" is not available')?.level).toBe("fail");
  });

  test("another kind of server is only asked whether it answers and offers the model", () => {
    const other = found({ provider: "openai-compatible", baseUrl: "http://192.168.1.20:8080/v1", lmsFound: false, onDisk: [], loaded: [] });
    expect(levels(other)).not.toContain("fail");
    expect(diagnose(other).some((c) => c.title.includes("LM Studio"))).toBe(false);
    expect(line({ ...other, served: undefined }, "No model server answers")?.fix).toContain("correct the address in Settings");
  });

  test("the report says how many things need attention and whether any is a failure", () => {
    const lines: string[] = [];
    expect(printChecks(diagnose(found()), (l) => lines.push(l))).toBe(true);
    expect(lines.at(-1)).toBe("Everything is in place.");
    const bad: string[] = [];
    expect(printChecks(diagnose(found({ uiBuilt: false, worldContext: 16384 })), (l) => bad.push(l))).toBe(false);
    expect(bad.at(-1)).toBe("1 to fix, 1 to look at.");
    expect(bad).toContain("      Run: loom-scribe doctor --fix   (or: bun run build)");
  });
});

describe("launcher pieces", () => {
  test("what start did is written down, read back, and forgotten", () => {
    const dir = mkdtempSync(join(tmpdir(), "loom-run-"));
    try {
      expect(readState(dir)).toBeUndefined();
      writeState(dir, { pid: 4242, port: 4999, startedAt: "2026-01-01T00:00:00.000Z", lmsServerStarted: true, modelsLoaded: ["story-12b"] });
      expect(readState(dir)).toEqual({ pid: 4242, port: 4999, startedAt: "2026-01-01T00:00:00.000Z", lmsServerStarted: true, modelsLoaded: ["story-12b"] });
      writeFileSync(statePath(dir), "{ not json");
      expect(readState(dir)).toBeUndefined();
      clearState(dir);
      expect(existsSync(statePath(dir))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("opening a browser, and telling a local server from a remote one", () => {
    expect(openCommand("http://localhost:4747", "win32")).toEqual(["cmd", "/c", "start", "", "http://localhost:4747"]);
    expect(openCommand("http://localhost:4747", "darwin")).toEqual(["open", "http://localhost:4747"]);
    expect(openCommand("http://localhost:4747", "linux")).toEqual(["xdg-open", "http://localhost:4747"]);
    expect(isLocalUrl("http://localhost:1234/v1")).toBe(true);
    expect(isLocalUrl("http://127.0.0.1:1234/v1")).toBe(true);
    expect(isLocalUrl("https://api.example.com/v1")).toBe(false);
    expect(isLocalUrl("not a url")).toBe(false);
  });

  test("nothing listening is not Loom Scribe", async () => {
    expect(await health(9, 300)).toBeUndefined();
  });

  test("LM Studio's tool is asked in JSON, and its answers are read", async () => {
    const calls: string[][] = [];
    const lms = new Lms("lms", async (cmd) => {
      calls.push(cmd.slice(1));
      const sub = cmd.slice(1).join(" ");
      if (sub === "server status --json") return { code: 0, out: '{"running":true,"port":1234}' };
      if (sub === "ls --json") return { code: 0, out: 'A notice first.\n[{"type":"llm","modelKey":"story-12b","displayName":"Story 12B","sizeBytes":7000000000},{"type":"embedding","modelKey":"embed-small","sizeBytes":90000000}]' };
      if (sub === "ps --json") return { code: 0, out: '[{"type":"llm","modelKey":"story-12b","identifier":"story","contextLength":8192,"sizeBytes":7000000000}]' };
      return { code: 0, out: "" };
    });
    expect(await lms.serverRunning()).toBe(true);
    expect((await lms.onDisk()).map((m) => [m.key, m.type])).toEqual([["story-12b", "llm"], ["embed-small", "embedding"]]);
    // A loaded model is addressed by the identifier it was loaded under.
    expect(await lms.loaded()).toEqual([{ key: "story", type: "llm", name: "story-12b", sizeBytes: 7000000000, contextLength: 8192, vision: false, modelKey: "story-12b" }]);
    await lms.load("story-12b", 16384);
    expect(calls.at(-1)).toEqual(["load", "story-12b", "-c", "16384", "-y"]);
    // Closed, LM Studio is not asked anything only to look: any lms command would start it.
    const asked: string[] = [];
    let opens = 0;
    const closed = new Lms("lms", async (cmd) => (asked.push(cmd.slice(1).join(" ")), { code: 0, out: "[]" }), async () => (opens++, false));
    expect(await closed.serverRunning()).toBe(false);
    expect(await closed.onDisk()).toEqual([]);
    expect(await closed.loaded()).toEqual([]);
    expect(await closed.linkStatus()).toBe("");
    expect(await closed.unload("story")).toBe(true);
    expect(await closed.stopServer()).toBe(true);
    expect(asked).toEqual([]);
    expect(opens).toBe(1);
    // Loading is asked for, so it goes ahead and starts LM Studio.
    await closed.onDisk(true);
    await closed.load("story-12b");
    expect(asked).toEqual(["ls --json", "load story-12b -y"]);
    // Open, or when whether it is open cannot be told, it is asked as before.
    const open = new Lms("lms", async (cmd) => (asked.push(cmd.slice(1).join(" ")), { code: 0, out: '{"running":true}' }), async () => true);
    expect(await open.serverRunning()).toBe(true);
    const unsure = new Lms("lms", async () => ({ code: 0, out: '{"running":true}' }), async () => Promise.reject(new Error("no process list")));
    expect(await unsure.serverRunning()).toBe(true);
    const broken = new Lms("lms", async () => ({ code: 1, out: "lms: command failed" }));
    expect(await broken.serverRunning()).toBe(false);
    expect(await broken.onDisk()).toEqual([]);
  });
});

describe("start and stop", () => {
  const cli = (args: string[], data: string) => {
    const env = { ...process.env };
    delete env.LOOM_SCRIBE_DATA;
    delete env.LOOM_SCRIBE_PORT;
    const proc = Bun.spawn([process.execPath, join(root, "src", "cli.ts"), ...args, "--data", data], { cwd: root, env, stdout: "pipe", stderr: "pipe" });
    return Promise.all([new Response(proc.stdout).text(), proc.exited]).then(([out, code]) => ({ out, code }));
  };
  const freePort = () => {
    const s = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
    const port = s.port!;
    s.stop(true);
    return port;
  };

  // Needs the built web UI, which a fresh checkout does not have until `bun run build`.
  test.skipIf(!existsSync(join(root, "dist", "web", "index.html")))("start runs the app in the background, status finds it, stop ends it, and neither touches the model server when told not to", async () => {
    const data = mkdtempSync(join(tmpdir(), "loom-start-"));
    const port = String(freePort());
    try {
      expect((await cli(["status", "--port", port], data)).out).toContain("Loom Scribe is not running.");
      const started = await cli(["start", "--no-model", "--port", port], data);
      expect(started.out).toContain(`is running at http://localhost:${port}`);
      expect(started.code).toBe(0);
      const state = readState(data)!;
      expect(state.lmsServerStarted).toBe(false);
      expect(state.modelsLoaded).toEqual([]);
      const h = await health(Number(port));
      expect(h?.pid).toBe(state.pid);
      expect((await cli(["start", "--no-model", "--port", port], data)).out).toContain("already running");
      expect((await cli(["status"], data)).out).toContain(`process ${state.pid}`);

      const stopped = await cli(["stop"], data);
      expect(stopped.out).toContain("Loom Scribe stopped.");
      expect(await health(Number(port), 400)).toBeUndefined();
      expect(readState(data)).toBeUndefined();
      expect((await cli(["stop", "--port", port], data)).out).toContain("Loom Scribe is not running.");
    } finally {
      const left = readState(data);
      if (left) {
        try {
          process.kill(left.pid);
        } catch {
          // already gone
        }
      }
      await Bun.sleep(200);
      rmSync(data, { recursive: true, force: true });
    }
  }, 40000);

  test("asking a command for help prints the usage and does nothing else", async () => {
    const data = mkdtempSync(join(tmpdir(), "loom-help-"));
    try {
      for (const command of ["open", "start", "stop", "serve"]) {
        const { out, code } = await cli([command, "--help", "--port", "9"], data);
        expect(code).toBe(0);
        expect(out).toContain("Usage:");
        expect(out).not.toContain("is running at");
      }
      expect(readState(data)).toBeUndefined();
    } finally {
      rmSync(data, { recursive: true, force: true });
    }
  }, 20000);

  test("stop leaves alone a server it did not start", async () => {
    const data = mkdtempSync(join(tmpdir(), "loom-foreign-"));
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ ok: true, version: "9.9.9", pid: 1 }) });
    try {
      const out = (await cli(["stop", "--port", String(server.port)], data)).out;
      expect(out).toContain("was not started with `loom-scribe start`");
      expect((await health(server.port!))?.version).toBe("9.9.9");
    } finally {
      server.stop(true);
      rmSync(data, { recursive: true, force: true });
    }
  }, 20000);
});

describe("the doctor in the single-file program", () => {
  test("says what it is and leaves out the checks that only the source needs", () => {
    const base: any = { bunVersion: "1.3.14", depsInstalled: false, uiBuilt: false, dataWritable: true, port: 4747, portTaken: false, provider: "lmstudio", baseUrl: "http://localhost:1234/v1", chatModel: "", extractModel: "", lmsFound: true, onDisk: [], loaded: [], worldContext: 8192 };
    const titles = diagnose({ ...base, bundled: true }).map((c) => c.title);
    expect(titles[0]).toContain("Single-file program");
    expect(titles.some((t) => /Bun |Dependencies|web UI has not/i.test(t))).toBe(false);
    expect(diagnose(base).map((c) => c.title).some((t) => /Dependencies are not installed/.test(t))).toBe(true);
  });
});

describe("stop --keep-model, then start", () => {
  test("what start brought up is kept for the next start, and read only once", () => {
    const dir = mkdtempSync(join(tmpdir(), "loom-kept-"));
    try {
      keepModels(dir, { lmsServerStarted: true, modelsLoaded: ["mn-violet-lotus-12b"] });
      expect(takeKept(dir)).toEqual({ lmsServerStarted: true, modelsLoaded: ["mn-violet-lotus-12b"] });
      expect(existsSync(keptPath(dir))).toBe(false);
      expect(takeKept(dir)).toBeUndefined();
      // Nothing brought up, nothing to note.
      keepModels(dir, { lmsServerStarted: false, modelsLoaded: [] });
      expect(existsSync(keptPath(dir))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the next start takes over what is still running, and only that", () => {
    const kept = { lmsServerStarted: true, modelsLoaded: ["chat", "embed"] };
    const nothing = { lmsServerStarted: false, modelsLoaded: [] };
    // The restart found it all still up, so brought up nothing itself, and takes it all over.
    expect(takeOver(nothing, kept, { serverRunning: true, loaded: ["chat", "embed", "theirs"] })).toEqual({ lmsServerStarted: true, modelsLoaded: ["chat", "embed"] });
    // Someone unloaded one meanwhile and loaded their own: only ours that is still there.
    expect(takeOver(nothing, kept, { serverRunning: true, loaded: ["chat", "theirs"] })).toEqual({ lmsServerStarted: true, modelsLoaded: ["chat"] });
    // The server was stopped meanwhile and this start brought it back: its own doing either way.
    expect(takeOver({ lmsServerStarted: true, modelsLoaded: ["chat"] }, kept, { serverRunning: true, loaded: ["chat"] })).toEqual({ lmsServerStarted: true, modelsLoaded: ["chat"] });
    // With nothing kept, only what this start did.
    expect(takeOver({ lmsServerStarted: false, modelsLoaded: ["chat"] }, undefined, { serverRunning: true, loaded: ["chat"] })).toEqual({ lmsServerStarted: false, modelsLoaded: ["chat"] });
  });
});
