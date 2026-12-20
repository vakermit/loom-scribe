import { describe, expect, test } from "bun:test";
import { cleanSampler, samplerParams } from "../src/server/store.ts";
import { sampleApp } from "./helpers.ts";

describe("sampler settings", () => {
  test("only numbers in range are kept", () => {
    expect(cleanSampler({ topP: 0.9, topK: 40, minP: 0.05, repeatPenalty: 1.1 })).toEqual({ topP: 0.9, topK: 40, minP: 0.05, repeatPenalty: 1.1 });
    expect(cleanSampler({ topP: 0, topK: 0, minP: -0.1, repeatPenalty: 3 })).toEqual({});
    expect(cleanSampler({ topP: 1.5, topK: 2.5, minP: "0.1", repeatPenalty: Number.NaN })).toEqual({});
    expect(cleanSampler({ topP: 1, topK: 1, minP: 0, repeatPenalty: 1, seed: 7 })).toEqual({ topP: 1, topK: 1, minP: 0, repeatPenalty: 1 });
    for (const junk of [undefined, null, "x", 4, []]) expect(cleanSampler(junk)).toEqual({});
  });

  test("only what is set is put in a request", () => {
    expect(samplerParams({})).toEqual({});
    expect(samplerParams({ minP: 0.1 })).toEqual({ min_p: 0.1 });
    expect(samplerParams({ topP: 0.9, topK: 40, minP: 0, repeatPenalty: 1.1 })).toEqual({ top_p: 0.9, top_k: 40, min_p: 0, repeat_penalty: 1.1 });
  });

  test("a world starts with none, and the narrator's request carries none", async () => {
    const t = await sampleApp();
    expect((await t.json("GET", `/api/worlds/${t.worldId}`)).world.settings.sampler).toEqual({});
    t.provider.narration.push("Mara Venn poured the tea.");
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I sit down." });
    const req = t.provider.streamCalls[0]!;
    expect(Object.keys(req).sort()).toEqual(["max_tokens", "messages", "model", "stop", "temperature"]);
  });

  test("what a world sets goes to the narrator and not to the reader", async () => {
    const t = await sampleApp();
    const saved = await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { sampler: { topP: 0.92, minP: 0.08, repeatPenalty: 1.1, topK: 0 } } });
    expect(saved.world.settings.sampler).toEqual({ topP: 0.92, minP: 0.08, repeatPenalty: 1.1 });
    t.provider.narration.push("Mara Venn poured the tea.");
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I sit down." });
    expect(t.provider.streamCalls[0]).toMatchObject({ temperature: 0.8, top_p: 0.92, min_p: 0.08, repeat_penalty: 1.1 });
    expect(t.provider.streamCalls[0]).not.toHaveProperty("top_k");
    expect(t.provider.chatCalls.length).toBeGreaterThan(0);
    for (const call of t.provider.chatCalls) for (const key of ["top_p", "top_k", "min_p", "repeat_penalty"]) expect(call).not.toHaveProperty(key);
    // Emptying a box takes the setting away again.
    const cleared = await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { sampler: {} } });
    expect(cleared.world.settings.sampler).toEqual({});
  });

  test("the settings travel with an exported world", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { sampler: { topK: 40 } } });
    const bundle = await (await t.call("GET", `/api/worlds/${t.worldId}/export`)).json();
    bundle.world.settings.sampler.repeatPenalty = 99;
    const copy = await t.json("POST", "/api/worlds/import", bundle);
    expect(copy.world.settings.sampler).toEqual({ topK: 40 });
  });
});
