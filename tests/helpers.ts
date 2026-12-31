import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { routedDb, Shelf } from "../src/server/shelf.ts";
import { memoryStore } from "../src/server/vault.ts";
import type { LmsLike } from "../src/server/models.ts";
import type { Measurer } from "../src/server/measure.ts";
import type { Gpu } from "../src/server/gpu.ts";
import type { ModelInfo, TurnEvent } from "../src/shared/types.ts";
import { createApp } from "../src/server/app.ts";
import type { Fetch } from "../src/server/lookup.ts";
import { openDb } from "../src/server/db.ts";
import type { ChatRequest, Provider } from "../src/server/providers/types.ts";

type Script = { changes?: Record<string, any>[]; conflicts?: Record<string, any>[] };

/** Writes scripted changes and conflicts the way a model fills in the extraction checklist. */
export function checklist(script: Script): Record<string, unknown[]> {
  const out: Record<string, unknown[]> = {};
  const put = (key: string, item: unknown) => void (out[key] ??= []).push(item);
  for (const c of script.changes ?? []) {
    if (c.op === "create") put(`new_${c.entity_type}`, { name: c.entity, quote: c.evidence });
    else put(`${c.entity_type}_${c.field}`, { name: c.entity, key: c.key, value: c.value, quote: c.evidence });
  }
  for (const c of script.conflicts ?? []) put("contradictions", { name: c.entity, field: c.field, text_says: c.stated, quote: c.evidence });
  return out;
}

/** Stands in for a model server: narration and extraction replies are played back in the order given. */
export class ScriptedProvider implements Provider {
  id = "scripted";
  narration: string[] = [];
  /** Each entry is a script for `checklist()`, or a raw string sent back exactly as the model's answer. */
  extraction: unknown[] = [];
  summaries: string[] = [];
  /** Raw answers to the narrow follow-up question about who is where and who holds what. Empty means "nothing to add". */
  secondLooks: string[] = [];
  /** Answers to the question about the day and the time of day, asked when an exchange uses a word about time. Empty means "no change". */
  clock: { time_of_day?: string; day?: string; quote?: string }[] = [];
  /** When set, every summary call fails with this message. */
  summaryError?: string;
  /** Milliseconds to wait before each streamed piece, so a test can stop the reply part-way. */
  streamDelayMs = 0;
  /** When set, `forward` answers with this instead of a canned JSON reply. */
  forwardResponse?: (path: string, body: any) => Response;
  /** When set, the provider can embed: each text becomes whatever vector this returns. */
  embedding?: (text: string) => number[];
  /** When set, every embedding call fails with this message. */
  embedError?: string;
  embedCalls: string[][] = [];
  /** When set, every narration call fails with this message, as when the model server is down. */
  streamError?: string;
  /** Answers to the question about which hidden things a character has just said aloud, by slot ("fact_1"). Empty means "none". */
  admissions: Record<string, { quote: string; stance: "reveals" | "denies" | "neither" }>[] = [];
  /** Answers to a request to put an opening passage into the world's voice. Empty means the passage comes back unchanged. */
  voiced: string[] = [];
  /** Answers to the adventure builder, step by step: a JSON object, or a raw string sent back as it is. Empty means "{}" (or a short passage for the opening). */
  builder: { sketch: unknown[]; outline: unknown[]; entry: unknown[]; opening: string[] } = { sketch: [], outline: [], entry: [], opening: [] };
  /** Answers to reading a screenshot: a JSON object, or a raw string sent back as it is. Empty means no messages. */
  screens: unknown[] = [];
  /** When set, a request asking for structured output fails the way a server without it answers. */
  rejectSchema = false;
  /** The model's next-word choices, one list per request for them. Empty means the server gave none. */
  nextChoices: { text: string; logprob: number }[][] = [];
  nextCalls: ChatRequest[] = [];
  streamCalls: ChatRequest[] = [];
  chatCalls: ChatRequest[] = [];
  forwarded: { path: string; body: any }[] = [];

  async listModels(): Promise<ModelInfo[]> {
    return [{ id: "test-model" }];
  }

  async embed(_model: string, texts: string[]): Promise<number[][]> {
    this.embedCalls.push(texts);
    if (this.embedError) throw new Error(this.embedError);
    if (!this.embedding) throw new Error("No embedding model is loaded");
    return texts.map(this.embedding);
  }

  async chat(req: ChatRequest): Promise<string> {
    this.chatCalls.push(req);
    if (this.rejectSchema && req.response_format) throw new Error("Model server answered 400: response_format is not supported");
    const first = req.messages[0]?.content ?? "";
    if (first.startsWith("You copy a roleplay chat")) {
      const next = this.screens.shift() ?? { messages: [] };
      return typeof next === "string" ? next : JSON.stringify(next);
    }
    const step = first.startsWith("You help an author set up") ? "sketch" : first.startsWith("You plan an interactive story") ? "outline" : /^You write one [\w ]+ entry/.test(first) ? "entry" : first.startsWith("You write the first passage") ? "opening" : undefined;
    if (step === "opening") return this.builder.opening.shift() ?? "The kitchen was warm. Mara looked up from the table.\n\n\"Sit,\" she said.";
    if (step) {
      const next = this.builder[step as "sketch" | "outline" | "entry"].shift() ?? {};
      return typeof next === "string" ? next : JSON.stringify(next);
    }
    if (req.messages[0]?.content.startsWith("You keep the running summary")) {
      if (this.summaryError) throw new Error(this.summaryError);
      return this.summaries.shift() ?? "Earlier, things happened.";
    }
    if (req.messages[0]?.content.startsWith("You check a story's record")) return this.secondLooks.shift() ?? "{}";
    if (req.messages[0]?.content.startsWith("You keep the clock")) return JSON.stringify(this.clock.shift() ?? {});
    if (req.messages[0]?.content.startsWith("You check what a character in a story has said aloud")) return JSON.stringify(this.admissions.shift() ?? {});
    if (req.messages[0]?.content.startsWith("You put a passage of a story into a different grammatical voice")) return this.voiced.shift() ?? req.messages[1]!.content.split("\n\n").slice(1).join("\n\n");
    const next = this.extraction.shift() ?? {};
    return typeof next === "string" ? next : JSON.stringify(checklist(next as Script));
  }

  async nextWords(req: ChatRequest): Promise<{ text: string; logprob: number }[]> {
    this.nextCalls.push(req);
    return this.nextChoices.shift() ?? [];
  }

  async *chatStream(req: ChatRequest, signal?: AbortSignal): AsyncGenerator<string> {
    this.streamCalls.push(req);
    if (this.streamError) throw new Error(this.streamError);
    for (const piece of (this.narration.shift() ?? "Nothing happened.").split(/(?<= )/)) {
      if (this.streamDelayMs > 0) await Bun.sleep(this.streamDelayMs);
      // A real server's stream errors once the request is aborted.
      if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
      yield piece;
    }
  }

  async forward(path: string, init: { method: string; body?: string }): Promise<Response> {
    const body = init.body ? JSON.parse(init.body) : undefined;
    this.forwarded.push({ path, body });
    if (this.forwardResponse) return this.forwardResponse(path, body);
    return Response.json({ choices: [{ message: { role: "assistant", content: this.narration.shift() ?? "Nothing happened." } }] });
  }
}

/** `fetch` stands in for the internet, for the builder's lookups. */
/** A pretend home folder where LM Studio logs nothing, so private worlds may send to the scripted model. */
const CLEAN_HOME = (() => {
  const home = mkdtempSync(join(tmpdir(), "loom-home-"));
  mkdirSync(join(home, ".lmstudio", ".internal"), { recursive: true });
  writeFileSync(join(home, ".lmstudio", ".internal", "http-server-config.json"), JSON.stringify({ logSensitiveData: false, verbose: false, logIncomingTokens: false }));
  return home;
})();

export function testApp(options: { fetch?: Fetch; lms?: LmsLike; gpu?: () => Promise<Gpu | undefined>; measurer?: Measurer; home?: string; lmStudioRunning?: (dir: string) => Promise<boolean> } = {}) {
  const db = openDb(":memory:");
  const provider = new ScriptedProvider();
  // Private worlds sealed in memory, with a quick key setting so that unlocking takes milliseconds.
  const shelf = new Shelf(db, memoryStore(), { kdf: { N: 2 ** 14, r: 8, p: 1 } });
  const app = createApp({ db, provider, fetch: options.fetch, lms: options.lms, gpu: options.gpu, measurer: options.measurer, home: options.home ?? CLEAN_HOME, lmStudioRunning: options.lmStudioRunning, shelf, everyWorldPrivate: !!process.env.LOOM_TEST_ALL_PRIVATE });
  /** Sent with every request: a test that unlocks private worlds puts the unlock here. */
  const always: Record<string, string> = {};
  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    app(
      new Request(`http://localhost:4747${path}`, {
        method,
        headers: { host: "localhost:4747", "content-type": "application/json", ...always, ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  /** Sends a body as-is (bytes, text), optionally with an abort signal. */
  const send = (method: string, path: string, body?: BodyInit, headers: Record<string, string> = {}, signal?: AbortSignal) =>
    app(new Request(`http://localhost:4747${path}`, { method, headers: { host: "localhost:4747", ...always, ...headers }, body, signal }));
  const json = async (method: string, path: string, body?: unknown) => {
    const res = await call(method, path, body);
    const data = (await res.json()) as any;
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${data.error}`);
    return data;
  };
  const turn = async (path: string, body?: unknown): Promise<TurnEvent[]> => {
    const res = await call("POST", path, body ?? {});
    return (await res.text())
      .split("\n")
      .filter((l) => l.startsWith("data: "))
      .map((l) => JSON.parse(l.slice(6)) as TurnEvent);
  };
  // With every world private, what a test reads or writes directly lands in the (one) private world's database.
  const seen = process.env.LOOM_TEST_ALL_PRIVATE ? routedDb(db, () => shelf.openDbs()[0]?.db) : db;
  return { db: seen, provider, call, send, json, turn, shelf, always, app };
}

const enc = new TextEncoder();

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  new DataView(out.buffer).setUint32(0, data.length);
  out.set(enc.encode(type), 4);
  out.set(data, 8);
  return out; // CRC left as zeros
}

/** A minimal PNG carrying the given tEXt chunks, the way character cards are shipped. */
export function pngWithText(text: Record<string, string>): Uint8Array<ArrayBuffer> {
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk("IHDR", new Uint8Array(13))];
  for (const [key, value] of Object.entries(text)) parts.push(pngChunk("tEXt", enc.encode(`${key}\0${value}`)));
  parts.push(pngChunk("IEND", new Uint8Array(0)));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of parts) (out.set(p, pos), (pos += p.length));
  return out;
}

/** A sample world with a chat model chosen, ready for turns. */
export async function sampleApp(options: Parameters<typeof testApp>[0] = {}) {
  const t = testApp(options);
  await t.json("PUT", "/api/settings", { chatModel: "test-model" });
  const view = await t.json("POST", "/api/worlds", { sample: true });
  const id = (name: string) => view.entities.find((e: any) => e.name === name).id as string;
  return { ...t, view, worldId: view.world.id as string, sessionId: view.sessions[0].id as string, id };
}

export const change = (over: Record<string, unknown>) => ({
  op: "set",
  entity: "",
  entity_type: "character",
  field: "",
  key: "",
  value: "",
  confidence: 0.9,
  evidence: "",
  ...over,
});
