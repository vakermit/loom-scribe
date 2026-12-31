import { describe, expect, test } from "bun:test";
import { fits, findInCatalog, CATALOG, tagFor } from "../src/shared/catalog.ts";
import { runBench, type BenchResult } from "../src/bench/run.ts";
import { Measurer, getMeasured } from "../src/server/measure.ts";
import type { Provider } from "../src/server/providers/types.ts";
import { macGpu, parseNvidiaSmi } from "../src/server/gpu.ts";
import { loadModel, type LmsLike } from "../src/server/models.ts";
import type { LmsModel } from "../src/launcher.ts";
import { exportTemplate } from "../src/server/share.ts";
import { getWorld } from "../src/server/store.ts";
import { sampleApp, testApp } from "./helpers.ts";

const GB = 1024 ** 3;

/** LM Studio's command line, pretend: what is on disk and loaded, and every load and unload asked of it. */
function fakeLms(disk: Partial<LmsModel>[], loaded: Partial<LmsModel>[] = []) {
  const calls: string[] = [];
  const full = (m: Partial<LmsModel>): LmsModel => ({ key: "", type: "llm", name: "", sizeBytes: 0, ...m });
  let inMemory = loaded.map(full);
  const lms: LmsLike = {
    onDisk: async () => disk.map(full),
    loaded: async () => inMemory,
    load: async (key, contextLength) => {
      calls.push(`load ${key} ${contextLength ?? ""}`.trim());
      if (key === "too-big") return { code: 1, out: "Loading…\nError: not enough memory" };
      inMemory = [...inMemory, full({ key, modelKey: key, contextLength })];
      return { code: 0, out: "" };
    },
    unload: async (key) => {
      calls.push(`unload ${key}`);
      inMemory = inMemory.filter((m) => m.key !== key);
      return true;
    },
  };
  return { lms, calls };
}

describe("the card and what fits on it", () => {
  test("nvidia-smi's answer, the card with the most memory; a Mac's share of its memory", () => {
    expect(parseNvidiaSmi("NVIDIA GeForce RTX 4070 Ti SUPER, 16376\r\n")).toEqual({ name: "NVIDIA GeForce RTX 4070 Ti SUPER", memoryGb: 16 });
    expect(parseNvidiaSmi("NVIDIA GeForce GTX 1650, 4096\nNVIDIA GeForce RTX 3090, 24576\n")?.memoryGb).toBe(24);
    expect(parseNvidiaSmi("NVIDIA-SMI has failed")).toBeUndefined();
    expect(macGpu(32 * GB)?.memoryGb).toBe(21.1);
    expect(macGpu(64 * GB)?.memoryGb).toBe(48);
  });

  test("a model fits with room for 8K of cache; a little over is tight", () => {
    expect(fits(13.5, 16)).toBe("yes");
    expect(fits(14.2, 16)).toBe("yes");
    expect(fits(15, 16)).toBe("tight");
    expect(fits(18.7, 16)).toBe("no");
    expect(fits(7.1, 8)).toBe("tight");
    expect(fits(7.1, 16, 32768)).toBe("yes");
  });

  test("the measured models are found by their LM Studio keys", async () => {
    expect(findInCatalog("mn-violet-lotus-12b")?.tag).toBe("fast");
    expect(findInCatalog("weirdcompound-v1.7-24b-i1")?.tag).toBe("best");
    expect(findInCatalog("gemma-4-e4b-it-obliterated")?.tag).toBe("weak");
    expect(findInCatalog("some-new-model")).toBeUndefined();
    // Every link is one the model guide already gives.
    const guide = await Bun.file("docs/models.md").text();
    for (const e of CATALOG) if (e.link) expect(guide).toContain(e.link);
  });
});

describe("the model guide", () => {
  const disk = [
    { key: "mn-violet-lotus-12b", modelKey: "mn-violet-lotus-12b", sizeBytes: 7.1 * GB },
    { key: "omega-arsenal-31b-final", modelKey: "omega-arsenal-31b-final", sizeBytes: 18.7 * GB },
    { key: "gemma-4-e4b-it-obliterated", modelKey: "gemma-4-e4b-it-obliterated", sizeBytes: 5.3 * GB, vision: true },
    { key: "nomic-embed", modelKey: "nomic-embed", type: "embedding" as const, sizeBytes: 0.1 * GB },
  ];

  test("suggests the measured models that fit, and lists the rest after them", async () => {
    const { lms } = fakeLms(disk, [{ key: "mn-violet-lotus-12b", modelKey: "mn-violet-lotus-12b", contextLength: 8192 }]);
    const t = testApp({ lms, gpu: async () => ({ name: "Test card", memoryGb: 16 }) });
    const guide = await t.json("GET", "/api/models/guide");
    expect(guide.gpu).toEqual({ name: "Test card", memoryGb: 16, source: "detected" });
    // The settings start as LM Studio on this computer, so it can load.
    expect(guide.canLoad).toBe(true);
    const ids = guide.models.map((m: any) => m.id);
    expect(ids[0]).toBe("mn-violet-lotus-12b");
    const lotus = guide.models[0];
    expect(lotus).toMatchObject({ suggested: true, loaded: true, contextLength: 8192, onDisk: true, sizeGb: 7.1, fits: "yes", tested: { tag: "fast" } });
    const big = guide.models.find((m: any) => m.id === "omega-arsenal-31b-final");
    expect(big).toMatchObject({ suggested: false, fits: "no" });
    expect(big.tested).toBeUndefined();
    expect(guide.models.find((m: any) => m.id === "gemma-4-e4b-it-obliterated")).toMatchObject({ suggested: false, kind: "vlm" });
    expect(guide.models.find((m: any) => m.id === "nomic-embed")).toMatchObject({ suggested: false, kind: "embeddings" });
    // The server's own list is there too.
    expect(ids).toContain("test-model");
    // The best reader is not on this computer and would fit: it is offered, with where to get it. Qwen3 at 18.6 GB would not.
    expect(guide.missing.map((m: any) => m.name)).toContain("WeirdCompound v1.7 24B");
    expect(guide.missing.map((m: any) => m.name)).not.toContain("Qwen3 30B-A3B abliterated");
  });

  test("with nothing measured on the computer, the starter is offered instead of an empty list", async () => {
    const { lms } = fakeLms([{ key: "omega-arsenal-31b-final", modelKey: "omega-arsenal-31b-final", sizeBytes: 18.7 * GB }]);
    const t = testApp({ lms, gpu: async () => ({ name: "Test card", memoryGb: 8 }) });
    t.provider.listModels = async () => [];
    const guide = await t.json("GET", "/api/models/guide");
    expect(guide.models.some((m: any) => m.suggested)).toBe(false);
    expect(guide.starter).toMatchObject({ name: "MN Violet Lotus 12B", get: "mradermacher/MN-Violet-Lotus-12B-GGUF" });
    expect(guide.missing.map((m: any) => m.name)).not.toContain("MN Violet Lotus 12B");
    // Once a measured model is there, it is suggested and the starter goes.
    const { lms: withLotus } = fakeLms([{ key: "mn-violet-lotus-12b", modelKey: "mn-violet-lotus-12b", sizeBytes: 7.1 * GB }]);
    const t2 = testApp({ lms: withLotus, gpu: async () => ({ name: "Test card", memoryGb: 12 }) });
    expect((await t2.json("GET", "/api/models/guide")).starter).toBeUndefined();
    // On a card too small for it, it is still the starter, and the guide says it is here already.
    const t3 = testApp({ lms: withLotus, gpu: async () => ({ name: "Test card", memoryGb: 4 }) });
    expect((await t3.json("GET", "/api/models/guide")).starter.have).toBe("mn-violet-lotus-12b");
  });

  test("a size set in Settings wins over the card", async () => {
    const t = testApp({ gpu: async () => ({ name: "Test card", memoryGb: 16 }) });
    await t.json("PUT", "/api/settings", { gpuMemoryGb: 24 });
    expect((await t.json("GET", "/api/models/guide")).gpu).toEqual({ name: "Set in Settings", memoryGb: 24, source: "set" });
    expect((await t.json("GET", "/api/settings")).gpuMemoryGb).toBe(24);
  });

  test("loading is refused unless it is LM Studio on this computer", async () => {
    const { lms, calls } = fakeLms(disk);
    const t = testApp({ lms });
    await t.json("PUT", "/api/settings", { baseUrl: "http://192.168.1.50:1234/v1" });
    expect((await t.json("GET", "/api/models/guide")).canLoad).toBe(false);
    const res = await t.call("POST", "/api/models/load", { id: "mn-violet-lotus-12b" });
    expect(res.status).toBe(400);
    expect(calls).toEqual([]);
  });
});

describe("loading a model", () => {
  const disk = [{ key: "a-12b" }, { key: "b-24b" }, { key: "too-big" }];

  test("unloads the one it takes over from, and loads with the context asked for", async () => {
    const { lms, calls } = fakeLms(disk, [{ key: "a-12b", modelKey: "a-12b", contextLength: 8192 }]);
    await loadModel(lms, { id: "b-24b", contextLength: 16384, unload: ["a-12b", "not-loaded"] });
    expect(calls).toEqual(["unload a-12b", "load b-24b 16384"]);
  });

  test("leaves one loaded at that context alone, and loads again one loaded at another", async () => {
    const { lms, calls } = fakeLms(disk, [{ key: "a-12b", modelKey: "a-12b", contextLength: 8192 }]);
    await loadModel(lms, { id: "a-12b", contextLength: 8192 });
    expect(calls).toEqual([]);
    await loadModel(lms, { id: "a-12b", contextLength: 4096 });
    expect(calls).toEqual(["unload a-12b", "load a-12b 4096"]);
  });

  test("a model loaded under another name is found by its key", async () => {
    const { lms, calls } = fakeLms(disk, [{ key: "a-12b:2", modelKey: "a-12b", contextLength: 4096 }]);
    await loadModel(lms, { id: "b-24b", unload: ["a-12b"] });
    expect(calls).toEqual(["unload a-12b:2", "load b-24b"]);
  });

  test("says why it could not, and refuses a model not on disk", async () => {
    const { lms } = fakeLms(disk);
    await expect(loadModel(lms, { id: "too-big" })).rejects.toThrow("could not load too-big: Error: not enough memory");
    await expect(loadModel(lms, { id: "../../evil" })).rejects.toThrow("no model");
  });
});

describe("a world remembers its models", () => {
  test("playing records the narrator and reader on the world, and the narrator on the reply", async () => {
    const t = await sampleApp();
    await t.json("PUT", "/api/settings", { extractModel: "reader-model" });
    expect(t.view.world.settings.models).toEqual({ chat: "", extract: "" });
    t.provider.narration = ["Mara looked up from the ledger."];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait." });
    expect(getWorld(t.db, t.worldId).settings.models).toEqual({ chat: "test-model", extract: "reader-model" });
    const story = await t.json("GET", `/api/sessions/${t.sessionId}`);
    const last = (story.messages ?? story).at(-1);
    expect(last.debug.model).toBe("test-model");
  });

  test("the author can set them, a settings form cannot undo them, and a template leaves them out", async () => {
    const t = await sampleApp();
    const { world } = await t.json("PUT", `/api/worlds/${t.worldId}/models`, { chat: "big-model", extract: "" });
    expect(world.settings.models).toEqual({ chat: "big-model", extract: "" });
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { ...world.settings, temperature: 0.9, models: { chat: "old", extract: "old" } } });
    const after = getWorld(t.db, t.worldId);
    expect(after.settings.temperature).toBe(0.9);
    expect(after.settings.models.chat).toBe("big-model");
    expect("models" in exportTemplate(after).settings).toBe(false);
  });
});

describe("measuring a model", () => {
  const result = (r: Partial<BenchResult>): BenchResult => ({ model: "m", at: "2026-12-31T23:00:00Z", changes: 30, changesWanted: 32, conflicts: 8, conflictsWanted: 9, secondsPerReading: 4, failed: 0, read: 80, total: 80, ...r });

  test("the tag rule gives the catalog's own entries their tags", () => {
    for (const e of CATALOG.filter((e) => e.changes > 0 && e.tag !== "best")) expect(tagFor({ ...e, changesWanted: 32, conflictsWanted: 9 })).toBe(e.tag);
    expect(tagFor({ changes: 32, changesWanted: 32, conflicts: 9, conflictsWanted: 9, secondsPerReading: 9 })).toBe("best");
    // A run cut short is judged on the same scale: 15 of 16 is 30 of 32.
    expect(tagFor({ changes: 15, changesWanted: 16, conflicts: 4, conflictsWanted: 5, secondsPerReading: 5 })).toBe("fast");
    expect(tagFor({ changes: 20, changesWanted: 32, conflicts: 9, conflictsWanted: 9, secondsPerReading: 5 })).toBe("weak");
  });

  test("a model slower than the trial allows is stopped after its first readings", async () => {
    let asked = 0;
    const slow: Provider = {
      id: "slow",
      listModels: async () => [],
      chat: (_req, signal) =>
        new Promise((resolve, reject) => {
          asked++;
          const t = setTimeout(() => resolve("{}"), 80);
          signal?.addEventListener("abort", () => (clearTimeout(t), reject(new Error("aborted"))));
        }),
      chatStream: async function* () {},
      forward: async () => new Response(null, { status: 501 }),
    };
    // 0.002 minutes is 120 ms: one reading of 80 ms fits, the second runs past it.
    const r = await runBench({ provider: slow, model: "slow-model", trialMinutes: 0.002, log: () => {} });
    expect(r?.stopped).toBe("slow");
    expect(r!.read).toBeLessThan(3);
    expect(asked).toBeLessThan(8);
  });

  test("Measure it loads the model alone, keeps the result, and puts back what was loaded", async () => {
    const { lms, calls } = fakeLms(
      [{ key: "omega-12b", modelKey: "omega-12b", sizeBytes: 7 * GB }, { key: "story-12b", modelKey: "story-12b", sizeBytes: 7 * GB }],
      [{ key: "story-12b", modelKey: "story-12b", contextLength: 16384 }],
    );
    let seen: { trialMinutes?: number } = {};
    const measurer = new Measurer(async (o) => {
      seen = o;
      o.onProgress?.({ done: 40, total: 80, ms: 1000, trial: false });
      return result({ model: o.model, changes: 31, conflicts: 9, secondsPerReading: 5 });
    });
    const t = testApp({ lms, measurer, gpu: async () => ({ name: "Test card", memoryGb: 16 }) });
    const started = await t.json("POST", "/api/models/measure", { id: "omega-12b" });
    expect(started.job).toMatchObject({ model: "omega-12b", state: "loading", trialMinutes: 8 });
    expect((await t.call("POST", "/api/models/measure", { id: "story-12b" })).status).toBe(409);
    await measurer.running;
    expect(seen.trialMinutes).toBe(8);
    expect(calls).toEqual(["unload story-12b", "load omega-12b 8192", "unload omega-12b", "load story-12b 16384"]);
    const { job } = await t.json("GET", "/api/models/measure");
    expect(job).toMatchObject({ state: "done", done: 40, result: { changes: 31 } });
    expect(Object.keys(getMeasured(t.db))).toEqual(["omega-12b"]);
    // The guide now suggests it, from this computer's figures.
    const guide = await t.json("GET", "/api/models/guide");
    const omega = guide.models.find((m: any) => m.id === "omega-12b");
    expect(omega.tested).toMatchObject({ tag: "fast", here: true, changes: 31 });
    expect(omega.suggested).toBe(true);
    expect(omega.measured.read).toBe(80);
  });

  test("a model stopped in the trial is marked slow; one stopped by hand early is not judged", async () => {
    const { lms } = fakeLms([{ key: "a-31b", modelKey: "a-31b", sizeBytes: 12 * GB }, { key: "b-12b", modelKey: "b-12b", sizeBytes: 7 * GB }]);
    let next: Partial<BenchResult> = { stopped: "slow", read: 1, changes: 1, changesWanted: 1, conflicts: 0, conflictsWanted: 0, secondsPerReading: 300 };
    const measurer = new Measurer(async (o) => result({ model: o.model, ...next }));
    const t = testApp({ lms, measurer, gpu: async () => ({ name: "Test card", memoryGb: 16 }) });
    await t.json("POST", "/api/models/measure", { id: "a-31b", trialMinutes: 5 });
    await measurer.running;
    next = { stopped: "cancelled", read: 6, changes: 5, changesWanted: 6, conflicts: 1, conflictsWanted: 1 };
    await t.json("POST", "/api/models/measure", { id: "b-12b" });
    await measurer.running;
    const guide = await t.json("GET", "/api/models/guide");
    const a = guide.models.find((m: any) => m.id === "a-31b");
    const b = guide.models.find((m: any) => m.id === "b-12b");
    expect(a.tested).toMatchObject({ tag: "slow", here: true });
    expect(a.suggested).toBe(false);
    expect(b.tested).toBeUndefined();
    expect(b.measured).toMatchObject({ stopped: "cancelled", read: 6 });
    expect((await t.json("GET", "/api/models/measure")).job.state).toBe("cancelled");
  });

  test("stopping a run by hand", async () => {
    const measurer = new Measurer(async (o) => {
      await new Promise((r) => o.signal?.addEventListener("abort", r));
      return result({ model: o.model, stopped: "cancelled", read: 2 });
    });
    const t = testApp({ measurer });
    await t.json("POST", "/api/models/measure", { id: "test-model" });
    expect((await t.json("DELETE", "/api/models/measure")).job.model).toBe("test-model");
    await measurer.running;
    expect(measurer.job?.state).toBe("cancelled");
  });
});
