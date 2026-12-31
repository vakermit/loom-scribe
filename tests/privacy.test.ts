import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { logFolder, parseLinkStatus, privacyChecks, privacyFacts, readLmLogging, turnOffLmLogging, type PrivacyFacts } from "../src/server/privacy.ts";
import { testApp } from "./helpers.ts";

const homes: string[] = [];
/** A pretend home folder with an LM Studio folder in it: its server settings and some log files. */
function fakeHome(config?: Record<string, unknown> | string, logs: number[] = []): string {
  const home = mkdtempSync(join(tmpdir(), "loom-privacy-"));
  homes.push(home);
  const dir = join(home, ".lmstudio");
  mkdirSync(join(dir, ".internal"), { recursive: true });
  if (config !== undefined) writeFileSync(join(dir, ".internal", "http-server-config.json"), typeof config === "string" ? config : JSON.stringify(config));
  if (logs.length) {
    mkdirSync(join(dir, "server-logs", "2026-12"), { recursive: true });
    logs.forEach((size, i) => writeFileSync(join(dir, "server-logs", "2026-12", `2026-12-0${i + 1}.1.log`), "x".repeat(size)));
  }
  return home;
}
afterAll(() => homes.forEach((h) => rmSync(h, { recursive: true, force: true })));

const lmFacts = (over: Partial<NonNullable<PrivacyFacts["lmStudio"]>> = {}): PrivacyFacts => ({
  provider: "lmstudio",
  baseUrl: "http://localhost:1234/v1",
  lmStudio: { logging: { found: true, logSensitiveData: false, verbose: false, logIncomingTokens: false }, logs: null, link: "off", ...over },
});
const titles = (f: PrivacyFacts) => privacyChecks(f).map((c) => `${c.level}: ${c.title}`);

describe("LM Studio's settings and logs", () => {
  test("reads the logging switches; a missing or unreadable file or key is unknown, never off", () => {
    expect(readLmLogging(join(fakeHome({ logSensitiveData: true, verbose: true, logIncomingTokens: false, fileLoggingMode: "succinct" }), ".lmstudio"))).toEqual({
      found: true,
      logSensitiveData: true,
      verbose: true,
      logIncomingTokens: false,
    });
    expect(readLmLogging(join(fakeHome(), ".lmstudio")).found).toBe(false);
    expect(readLmLogging(join(fakeHome("not json"), ".lmstudio")).found).toBe(false);
    expect(readLmLogging(join(fakeHome({ verbose: false }), ".lmstudio")).logSensitiveData).toBeNull();
  });

  test("the log folder is measured by file sizes, without reading the files", () => {
    const home = fakeHome({}, [1000, 2500]);
    expect(logFolder(join(home, ".lmstudio"))).toMatchObject({ bytes: 3500, files: 2 });
    expect(logFolder(join(fakeHome({}), ".lmstudio"))).toBeNull();
  });

  test("LM Link counts as off only when it says so", () => {
    expect(parseLinkStatus("LM Link not running because you are not logged in. Use lms login to login.")).toBe("off");
    expect(parseLinkStatus("LM Link is disabled on this device")).toBe("off");
    expect(parseLinkStatus("LM Link is running. Preferred device: desk-pc")).toBe("on");
    expect(parseLinkStatus("")).toBe("unknown");
    expect(parseLinkStatus("something new")).toBe("unknown");
  });
});

describe("what the checks say", () => {
  test("logging prompts is a warning, with the steps to turn it off; the old logs are pointed out", () => {
    const checks = privacyChecks(lmFacts({ logging: { found: true, logSensitiveData: true, verbose: true, logIncomingTokens: false }, logs: { path: "/h/.lmstudio/server-logs", bytes: 121 * 1024 ** 2, files: 90 } }));
    expect(checks[0]).toMatchObject({ level: "warn", title: "LM Studio writes your prompts to its log files on disk (prompts and replies, verbose logging)" });
    expect(checks[0]!.fix).toContain("loom-scribe privacy --lmstudio-logging off");
    expect(checks[1]).toMatchObject({ level: "warn", title: "LM Studio's log folder holds 121 MB in 90 files: /h/.lmstudio/server-logs" });
    expect(checks[1]!.fix).toContain("Deleting is not wiping");
  });

  test("with logging off it says so, and old logs are only information", () => {
    expect(titles(lmFacts({ logs: { path: "/l", bytes: 5 * 1024 ** 2, files: 3 } }))).toEqual(["ok: LM Studio does not log your prompts", "info: LM Studio's log folder holds 5 MB in 3 files: /l"]);
  });

  test("settings that could not be read are not taken as off", () => {
    expect(titles(lmFacts({ logging: { found: false, logSensitiveData: null, verbose: null, logIncomingTokens: null } }))[0]).toStartWith("info: Could not read LM Studio's logging settings");
    expect(titles(lmFacts({ logging: { found: true, logSensitiveData: null, verbose: false, logIncomingTokens: false } }))[0]).toStartWith("info: Some of LM Studio's logging settings");
  });

  test("LM Link on, or not known, is said; off says nothing", () => {
    expect(titles(lmFacts({ link: "on" }))).toContain("warn: LM Link is on: a model at localhost may run on another of your devices, and your prompts go there");
    expect(titles(lmFacts({ link: "unknown" })).some((t) => t.startsWith("info: Whether LM Link is on"))).toBe(true);
    expect(titles(lmFacts()).some((t) => t.includes("LM Link"))).toBe(false);
  });

  test("a server off this computer, Ollama's debug log and KoboldCpp's debug mode", () => {
    expect(titles({ provider: "openai-compatible", baseUrl: "http://192.168.1.50:5001/v1" })).toEqual([
      "warn: The model server is at 192.168.1.50:5001, not on this computer: every prompt, with the world and the story so far, goes there",
    ]);
    expect(titles({ provider: "ollama", baseUrl: "http://localhost:11434/v1", ollamaDebug: true })).toEqual(["warn: OLLAMA_DEBUG is set, so Ollama logs what it is sent"]);
    expect(titles({ provider: "koboldcpp", baseUrl: "http://localhost:5001/v1" })[0]).toStartWith("info: KoboldCpp prints every prompt");
  });

  test("facts are gathered from the home folder and LM Link's answer", async () => {
    const home = fakeHome({ logSensitiveData: true, verbose: false, logIncomingTokens: false }, [10]);
    const f = await privacyFacts({ provider: "lmstudio", baseUrl: "http://localhost:1234/v1", home, linkStatus: async () => "LM Link not running" });
    expect(f.lmStudio).toMatchObject({ logging: { logSensitiveData: true }, logs: { files: 1 }, link: "off" });
    // Not LM Studio: its folder is not looked at.
    expect((await privacyFacts({ provider: "ollama", baseUrl: "http://localhost:11434/v1", home, env: { OLLAMA_DEBUG: "1" } })).lmStudio).toBeUndefined();
    expect((await privacyFacts({ provider: "ollama", baseUrl: "http://localhost:11434/v1", home, env: { OLLAMA_DEBUG: "false" } })).ollamaDebug).toBe(false);
  });
});

describe("the privacy route", () => {
  test("GET /api/privacy gives the checks for the model server in Settings", async () => {
    const t = testApp();
    await t.json("PUT", "/api/settings", { provider: "openai-compatible", baseUrl: "http://10.0.0.9:8080/v1" });
    const { checks } = await t.json("GET", "/api/privacy");
    expect(checks.map((c: { level: string }) => c.level)).toEqual(["warn"]);
  });
});

describe("turning LM Studio's prompt logging off", () => {
  test("refused while LM Studio runs; then the three switches go off, the rest stays, and the old file is kept", async () => {
    const home = fakeHome({ port: 1234, logSensitiveData: true, verbose: true, logIncomingTokens: true, fileLoggingMode: "succinct" });
    const dir = join(home, ".lmstudio");
    await expect(turnOffLmLogging(dir, async () => true)).rejects.toThrow("Quit LM Studio fully first");
    expect(readLmLogging(dir).logSensitiveData).toBe(true);
    expect(await turnOffLmLogging(dir, async () => false)).toEqual({ found: true, logSensitiveData: false, verbose: false, logIncomingTokens: false });
    const now = JSON.parse(readFileSync(join(dir, ".internal", "http-server-config.json"), "utf8"));
    expect(now).toMatchObject({ port: 1234, fileLoggingMode: "succinct" });
    expect(JSON.parse(readFileSync(join(dir, ".internal", "http-server-config.json.before-loom-scribe"), "utf8")).logSensitiveData).toBe(true);
  });

  test("by the route, with LM Studio quit", async () => {
    const home = fakeHome({ logSensitiveData: true, verbose: false, logIncomingTokens: false });
    let running = true;
    const t = testApp({ home, lmStudioRunning: async () => running });
    expect((await t.call("POST", "/api/privacy/lmstudio-logging-off")).status).toBe(409);
    running = false;
    const r = await t.json("POST", "/api/privacy/lmstudio-logging-off");
    expect(r.checks[0]).toMatchObject({ level: "ok", title: "LM Studio does not log your prompts" });
    expect((await t.call("POST", "/api/privacy/lmstudio-logging-off")).status).toBe(200);
  });
});
