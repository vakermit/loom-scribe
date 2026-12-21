import { describe, expect, test } from "bun:test";
import { openDb } from "../src/server/db.ts";
import { embeddingCount, similarities } from "../src/server/embeddings.ts";
import { diagnose } from "../src/launcher.ts";
import { OpenAICompatProvider } from "../src/server/providers/openai-compat.ts";
import { MIN_FOR_MEANING, allPieces, recall } from "../src/server/recall.ts";
import { purgeWorld } from "../src/server/store.ts";
import { ScriptedProvider, sampleApp } from "./helpers.ts";

/**
 * A stand-in for an embedding model: a text points along the axis of each subject it mentions, in whatever words.
 * "bed" and "cot" land on the same axis, which is the one thing matching words cannot do.
 */
const SUBJECTS = [/\b(cot|bed|sleep|slept|blanket)\b/i, /\b(bees?|hive|honey)\b/i, /\b(wreck|sank|sunk|went down|collier)\b/i, /\b(wick|lamp|oil)\b/i, /\b(tide|sea|wind|gull)\b/i];
const toy = (text: string) => [...SUBJECTS.map((s) => (s.test(text) ? 1 : 0)), 0.05];

const cot = "In the corner of the lamp room stood a narrow cot, made neat, and beside it a tin mug and a novel of adventure.";
const hive = "Mara spoke of her father, who kept a hive painted blue behind the oil store.";
const filler = (n: number) => `Evening number ${n} on the rock. The tide came in, the gulls went quiet, and the wind kept on from the west.`;
const older = [cot, hive, ...Array.from({ length: 10 }, (_, i) => filler(i + 1))];

describe("recall by meaning", () => {
  test("a passage about the same thing in other words comes back, which matching words cannot do", () => {
    const query = "Did anyone sleep up there? Was there a bed?";
    expect(recall(older, query, { maxTokens: 350 })).toEqual([]);
    const pieces = allPieces(older);
    const q = toy(query);
    const similarity = pieces.map((p) => dot(toy(p), q));
    const found = recall(older, query, { maxTokens: 350, similarity });
    expect(found.map((f) => f.text)).toEqual([cot]);
    expect(found[0]!.by).toBe("meaning");
  });

  test("shared rare words still bring a passage back, and both together are marked so", () => {
    const query = "What colour was the hive your father kept the bees in?";
    const q = toy(query);
    const found = recall(older, query, { maxTokens: 350, similarity: allPieces(older).map((p) => dot(toy(p), q)) });
    expect(found.map((f) => [f.text, f.by])).toEqual([[hive, "both"]]);
  });

  test("when no passage stands out from the rest, nothing comes back", () => {
    const query = "What do you think of the new king?";
    const q = toy(query);
    expect(recall(older, query, { maxTokens: 350, similarity: allPieces(older).map((p) => dot(toy(p), q)) })).toEqual([]);
  });

  test("with too few passages to compare, or a list that does not line up, words alone decide", () => {
    const few = older.slice(0, MIN_FOR_MEANING - 2);
    const query = "Was there a bed?";
    expect(recall(few, query, { maxTokens: 350, similarity: allPieces(few).map((p) => dot(toy(p), toy(query))) })).toEqual([]);
    expect(recall(older, "the hive painted blue", { maxTokens: 350, similarity: [1, 0] }).map((f) => [f.text, f.by])).toEqual([[hive, undefined]]);
  });
});

const dot = (a: number[], b: number[]) => {
  const n = (v: number[]) => Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return a.reduce((s, x, i) => s + x * b[i]!, 0) / (n(a) * n(b));
};

describe("the embedding cache", () => {
  const setup = () => {
    const db = openDb(":memory:");
    db.query("INSERT INTO worlds (id, name, template_id, settings, created_at) VALUES ('w', 'W', 'full-rpg', '{}', '')").run();
    const provider = new ScriptedProvider();
    provider.embedding = toy;
    return { db, provider };
  };

  test("each passage is embedded once; later turns embed only the new message", async () => {
    const { db, provider } = setup();
    const pieces = [cot, hive, filler(1)];
    const first = await similarities({ db, provider, model: "m", worldId: "w", pieces, query: "Was there a bed?" });
    expect(first[0]).toBeGreaterThan(0.7);
    expect(first[1]).toBeLessThan(0.1);
    expect(provider.embedCalls).toEqual([[cot, hive, filler(1), "Was there a bed?"]]);
    expect(embeddingCount(db, "w")).toBe(3);

    await similarities({ db, provider, model: "m", worldId: "w", pieces: [...pieces, filler(2)], query: "And the bees?" });
    expect(provider.embedCalls[1]).toEqual([filler(2), "And the bees?"]);

    // An edited passage is new text, so it is embedded again; another model keeps its own vectors.
    await similarities({ db, provider, model: "m", worldId: "w", pieces: [`${cot} It was cold.`], query: "x" });
    expect(provider.embedCalls[2]).toEqual([`${cot} It was cold.`, "x"]);
    await similarities({ db, provider, model: "other", worldId: "w", pieces: [cot], query: "x" });
    expect(provider.embedCalls[3]).toEqual([cot, "x"]);
  });

  test("the same passage twice is embedded once, and vectors of another length are made again", async () => {
    const { db, provider } = setup();
    const sims = await similarities({ db, provider, model: "m", worldId: "w", pieces: [cot, cot], query: "a bed" });
    expect(provider.embedCalls[0]).toEqual([cot, "a bed"]);
    expect(sims[0]).toBe(sims[1]!);

    provider.embedding = (text) => [...toy(text), 0, 0];
    const again = await similarities({ db, provider, model: "m", worldId: "w", pieces: [cot], query: "a bed" });
    expect(provider.embedCalls.slice(1)).toEqual([["a bed"], [cot]]);
    expect(again[0]).toBeGreaterThan(0.7);
  });

  test("a failing model server is the caller's to handle, and removing a world for good removes its vectors", async () => {
    const { db, provider } = setup();
    await similarities({ db, provider, model: "m", worldId: "w", pieces: [cot], query: "a bed" });
    provider.embedError = "nothing loaded";
    expect(similarities({ db, provider, model: "m", worldId: "w", pieces: [hive], query: "bees" })).rejects.toThrow("nothing loaded");
    purgeWorld(db, "w");
    expect(embeddingCount(db, "w")).toBe(0);
  });
});

describe("a turn with a recall model chosen", () => {
  const play = async () => {
    const t = await sampleApp();
    await t.json("PUT", "/api/settings", { embedModel: "toy-embed" });
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { contextLength: 2200, summarize: "off", extraction: "off" } });
    const say = async (reply: string, text = "I wait and say nothing.") => {
      t.provider.narration.push(reply);
      await t.turn(`/api/sessions/${t.sessionId}/turn`, { text });
    };
    await say(cot, "I climb to the lamp room and look around.");
    for (let i = 1; i <= 14; i++) await say(`${filler(i)} ${"Mara trimmed the wick and filled the lamp, as she did every night. ".repeat(4)}`);
    return { t, say };
  };

  test("a scene the player speaks of in other words is put back in front of the narrator", async () => {
    const { t, say } = await play();
    t.provider.embedding = toy;
    expect((await t.json("GET", "/api/settings")).embedModel).toBe("toy-embed");
    const before = t.provider.streamCalls.length;
    await say("Mara nodded slowly.", "Did anyone sleep up there? Was there a bed?");
    expect(t.provider.streamCalls[before]!.messages[0]!.content).toContain("a narrow cot, made neat");
    const { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages.at(-1).debug.recalled).toEqual([{ text: cot, score: expect.any(Number), by: "meaning" }]);
    expect(messages.at(-1).debug.recallNote).toBeUndefined();
  });

  test("when the model server cannot embed, the turn goes on with words alone and says so in the debug view", async () => {
    const { t, say } = await play();
    t.provider.embedError = "No embedding model is loaded";
    const before = t.provider.streamCalls.length;
    await say("Mara nodded slowly.", "I ask about the narrow cot and the tin mug.");
    expect(t.provider.streamCalls[before]!.messages[0]!.content).toContain("a narrow cot, made neat");
    const { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages.at(-1).content).toBe("Mara nodded slowly.");
    expect(messages.at(-1).debug.recalled[0].by).toBeUndefined();
    expect(messages.at(-1).debug.recallNote).toBe("Recall matched words only: No embedding model is loaded");
  });
});

describe("asking a model server for embeddings", () => {
  const serve = (answer: (body: any) => Response) => {
    const seen: any[] = [];
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: async (req) => {
        const body = await req.json();
        seen.push({ path: new URL(req.url).pathname, body });
        return answer(body);
      },
    });
    return { seen, server, provider: new OpenAICompatProvider({ baseUrl: `http://127.0.0.1:${server.port}/v1`, apiKey: "" }) };
  };

  test("texts go out in batches and come back in the order they were sent", async () => {
    const { seen, server, provider } = serve((body) =>
      // Answered back to front, as a server is free to do.
      Response.json({ data: body.input.map((text: string, index: number) => ({ index, embedding: [text.length, 1] })).reverse() }),
    );
    try {
      const texts = Array.from({ length: 40 }, (_, i) => "x".repeat(i + 1));
      const vectors = await provider.embed("embedder", texts);
      expect(vectors.map((v) => v[0])).toEqual(texts.map((t) => t.length));
      expect(seen.map((s) => [s.path, s.body.model, s.body.input.length])).toEqual([["/v1/embeddings", "embedder", 32], ["/v1/embeddings", "embedder", 8]]);
    } finally {
      server.stop(true);
    }
  });

  test("a model that cannot embed gives a plain error", async () => {
    const refused = serve(() => new Response("model is not an embedding model", { status: 400 }));
    const empty = serve(() => Response.json({ data: [] }));
    try {
      expect(refused.provider.embed("chat-model", ["a"])).rejects.toThrow("Model server answered 400 when asked for embeddings");
      expect(empty.provider.embed("chat-model", ["a"])).rejects.toThrow("Is it an embedding model?");
    } finally {
      refused.server.stop(true);
      empty.server.stop(true);
    }
  });
});

describe("the doctor and the recall model", () => {
  const base = {
    bunVersion: "1.3.0", depsInstalled: true, uiBuilt: true, dataWritable: true, port: 4747, portTaken: false, provider: "lmstudio",
    baseUrl: "http://localhost:1234/v1", chatModel: "writer", extractModel: "", served: ["writer"], lmsFound: true, worldContext: 8192,
    onDisk: [{ key: "writer", type: "llm", sizeBytes: 7e9 }, { key: "embedder", type: "embedding", sizeBytes: 8e7 }],
    loaded: [{ key: "writer", type: "llm", sizeBytes: 7e9, contextLength: 8192 }],
  } as unknown as Parameters<typeof diagnose>[0];
  const line = (checks: ReturnType<typeof diagnose>, about: string) => checks.find((c) => c.title.includes(about));

  test("with none chosen it says what is missed and names one that is on disk", () => {
    const c = line(diagnose(base), "No recall model");
    expect(c?.level).toBe("info");
    expect(c?.fix).toContain("embedder");
  });

  test("a chosen one is checked like the others, without a context length", () => {
    expect(line(diagnose({ ...base, embedModel: "embedder" }), "recall model")).toMatchObject({ level: "info", fix: "loom-scribe start will load it" });
    const up = { ...base, embedModel: "embedder", loaded: [...base.loaded, { key: "embedder", name: "embedder", type: "embedding", sizeBytes: 8e7, contextLength: 2048 }] } as typeof base;
    expect(line(diagnose(up), "Recall model")).toMatchObject({ level: "ok", title: 'Recall model "embedder" is loaded' });
    expect(line(diagnose({ ...base, embedModel: "gone" }), "recall model")).toMatchObject({ level: "fail" });
  });
});
