import { afterAll, describe, expect, test } from "bun:test";
import { createApp } from "../src/server/app.ts";
import { openDb } from "../src/server/db.ts";
import { createProvider } from "../src/server/providers/index.ts";
import { holdTail, thinkingIn } from "../src/server/proxy.ts";

const servers: { stop: (force?: boolean) => unknown }[] = [];
afterAll(() => {
  for (const s of servers) s.stop(true);
});

const enc = new TextEncoder();
const sse = (chunks: unknown[]) => chunks.map((c) => `data: ${typeof c === "string" ? c : JSON.stringify(c)}\n\n`).join("");
const THOUGHT = "Let me think about who is in the room and what they want. ".repeat(12); // about 210 tokens

/**
 * Loom Scribe in front of a made-up model server. Its "thinker" model spends 300 tokens thinking before it answers,
 * so a request limited to less than that comes back as thinking and nothing else. "plain" never thinks.
 */
function stack(inline = false) {
  const seen: any[] = [];
  const model = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const body = (await req.json()) as any;
      seen.push(body);
      // The reader of the story asks at temperature 0 and gets an empty checklist.
      if (body.temperature === 0) return Response.json({ choices: [{ message: { content: "{}" } }] });
      const thinks = String(body.model).startsWith("thinker");
      const limit = body.max_tokens ?? body.max_completion_tokens ?? Infinity;
      const answered = !thinks || limit >= 300;
      const content = answered ? "Mara Venn set the lamp on the sill." : "";
      const finish = answered ? "stop" : "length";
      if (body.stream) {
        const chunks: unknown[] = [];
        if (thinks && inline) chunks.push({ choices: [{ delta: { content: `<think>${THOUGHT}${answered ? "</think>" : ""}` } }] });
        else if (thinks) chunks.push({ choices: [{ delta: { reasoning_content: THOUGHT.slice(0, 300) } }] }, { choices: [{ delta: { reasoning_content: THOUGHT.slice(300) } }] });
        for (const word of content.split(/(?<= )/).filter(Boolean)) chunks.push({ choices: [{ delta: { content: word } }] });
        chunks.push({ choices: [{ delta: {}, finish_reason: finish }] }, "[DONE]");
        return new Response(sse(chunks), { headers: { "content-type": "text/event-stream" } });
      }
      const message = thinks && inline ? { content: `<think>${THOUGHT}${answered ? "</think>" : ""}${content}` } : { content, ...(thinks ? { reasoning_content: THOUGHT } : {}) };
      return Response.json({ choices: [{ message, finish_reason: finish }] });
    },
  });
  const app = createApp({ db: openDb(":memory:"), provider: createProvider("openai-compatible", { baseUrl: `http://127.0.0.1:${model.port}/v1`, apiKey: "" }) });
  const loom = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req) => app(req) });
  servers.push(model, loom);
  const base = `http://127.0.0.1:${loom.port}`;
  const post = (path: string, body: unknown) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const narrated = () => seen.filter((b) => b.temperature !== 0);
  return { post, seen, narrated };
}

const messages = [{ role: "user", content: "I knock at the lighthouse door." }];

describe("a thinking model behind the proxy", () => {
  test("a reply that was all thinking is asked for again with room, and the client gets the answer", async () => {
    const t = stack();
    const res = await t.post("/v1/chat/completions", { model: "thinker-a", max_tokens: 120, messages });
    const body = (await res.json()) as any;
    expect(body.choices[0].message.content).toBe("Mara Venn set the lamp on the sill.");
    // About 210 tokens of thinking were seen, and half as much again plus 100 is kept for it.
    const roomy = t.seen[1].max_tokens;
    expect(t.seen.map((b) => b.max_tokens)).toEqual([120, roomy]);
    expect(roomy).toBeGreaterThan(420);
    expect(roomy).toBeLessThan(700);

    // What was learned stays: the next request has the room from the start.
    const next = (await (await t.post("/v1/chat/completions", { model: "thinker-a", max_tokens: 120, messages })).json()) as any;
    expect(next.choices[0].message.content).toBe("Mara Venn set the lamp on the sill.");
    expect(t.seen.map((b) => b.max_tokens)).toEqual([120, roomy, roomy]);
  });

  test("streamed, the client sees one reply: the thinking, then the answer, and one ending", async () => {
    const t = stack();
    const res = await t.post("/v1/chat/completions", { model: "thinker-b", stream: true, max_completion_tokens: 150, messages });
    const text = await res.text();
    const events = text.split("\n\n").filter(Boolean).map((e) => e.replace(/^data: /, ""));
    expect(events.filter((e) => e === "[DONE]")).toHaveLength(1);
    expect(events.at(-1)).toBe("[DONE]");
    const chunks = events.filter((e) => e !== "[DONE]").map((e) => JSON.parse(e).choices[0]);
    expect(chunks.filter((c) => c.finish_reason).map((c) => c.finish_reason)).toEqual(["stop"]);
    expect(chunks.map((c) => c.delta.content ?? "").join("")).toBe("Mara Venn set the lamp on the sill.");
    // Both tries' thinking was passed on as it came.
    expect(chunks.map((c) => c.delta.reasoning_content ?? "").join("")).toBe(THOUGHT + THOUGHT);
    expect(t.seen).toHaveLength(2);
    expect(t.seen[0].max_completion_tokens).toBe(150);
    expect(t.seen[1].max_completion_tokens).toBeGreaterThan(450);
  });

  test("thinking written into the answer between <think> tags is counted the same way", async () => {
    const t = stack(true);
    const res = await t.post("/v1/chat/completions", { model: "thinker-c", max_tokens: 100, messages });
    expect(((await res.json()) as any).choices[0].message.content).toEndWith("</think>Mara Venn set the lamp on the sill.");
    expect(t.seen).toHaveLength(2);
    const streamed = await (await t.post("/v1/chat/completions", { model: "thinker-c2", stream: true, max_tokens: 100, messages })).text();
    expect(streamed).toContain("Mara ");
    expect(streamed.match(/\[DONE\]/g)).toHaveLength(1);
  });

  test("a reply with enough room teaches the allowance without a second request", async () => {
    const t = stack();
    await (await t.post("/v1/chat/completions", { model: "thinker-d", max_tokens: 400, messages })).text();
    await (await t.post("/v1/chat/completions", { model: "thinker-d", max_tokens: 100, messages })).text();
    expect(t.seen).toHaveLength(2);
    expect(t.seen[0].max_tokens).toBe(400);
    expect(t.seen[1].max_tokens).toBeGreaterThan(400);
    expect(t.seen[1].max_tokens).toBeLessThan(700);
  });

  test("a model that does not think is passed through untouched", async () => {
    const t = stack();
    const res = await t.post("/v1/chat/completions", { model: "plain", stream: true, max_tokens: 50, messages });
    expect(await res.text()).toBe(
      sse([
        ...["Mara ", "Venn ", "set ", "the ", "lamp ", "on ", "the ", "sill."].map((w) => ({ choices: [{ delta: { content: w } }] })),
        { choices: [{ delta: {}, finish_reason: "stop" }] },
        "[DONE]",
      ]),
    );
    expect(t.seen.map((b) => b.max_tokens)).toEqual([50]);
  });

  test("with no limit from the client there is nothing to make room in, and no second request", async () => {
    const t = stack();
    await (await t.post("/v1/chat/completions", { model: "thinker-e", messages })).text();
    expect(t.seen).toHaveLength(1);
    expect(t.seen[0]).not.toHaveProperty("max_tokens");
  });

  test("with a world, only the reply the client received is read for changes", async () => {
    const t = stack();
    await t.post("/api/worlds", { sample: true });
    const body = (await (await t.post("/v1/chat/completions", { model: "thinker-f", max_tokens: 120, messages })).json()) as any;
    expect(body.choices[0].message.content).toBe("Mara Venn set the lamp on the sill.");
    await Bun.sleep(150);
    expect(t.narrated()).toHaveLength(2);
    // One reading (its checklist, and any narrow follow-up), all of it for the reply that had an answer.
    const readings = t.seen.filter((b) => b.temperature === 0);
    expect(readings.length).toBeGreaterThan(0);
    for (const r of readings) expect(JSON.stringify(r.messages)).toContain("Mara Venn set the lamp on the sill.");
  });
});

describe("the pieces", () => {
  test("thinking is found wherever a server puts it", () => {
    expect(thinkingIn(JSON.stringify({ choices: [{ message: { content: "", reasoning_content: THOUGHT } }] }), false)).toEqual({ thought: expect.any(Number), answered: false });
    expect(thinkingIn(JSON.stringify({ choices: [{ message: { content: "Hello.", reasoning: THOUGHT } }] }), false).answered).toBe(true);
    expect(thinkingIn(JSON.stringify({ choices: [{ message: { content: "<think>hm" } }] }), false)).toMatchObject({ answered: false });
    expect(thinkingIn(JSON.stringify({ choices: [{ message: { content: "" } }], usage: { completion_tokens_details: { reasoning_tokens: 512 } } }), false)).toEqual({ thought: 512, answered: false });
    expect(thinkingIn(JSON.stringify({ choices: [{ message: { content: "Hello." } }] }), false)).toEqual({ thought: 0, answered: true });
    expect(thinkingIn(sse([{ choices: [{ delta: { reasoning_content: "a b c d e f" } }] }, { choices: [{ delta: { content: "Hi" } }] }, "[DONE]"]), true)).toMatchObject({ answered: true });
    // Something that is not a reply at all is left alone.
    expect(thinkingIn("upstream error page", false)).toEqual({ thought: 0, answered: true });
  });

  test("holding the ending back changes nothing when the reply stands, however the bytes were cut up", async () => {
    const whole = sse([{ choices: [{ delta: { content: "One " } }] }, { choices: [{ delta: { content: "two." } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }, { usage: { total_tokens: 9 }, choices: [] }, "[DONE]"]);
    for (const size of [1, 7, 64, 10_000]) {
      const bytes = enc.encode(whole);
      const source = new ReadableStream<Uint8Array>({
        start(c) {
          for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size));
          c.close();
        },
      });
      let shown = "";
      const out = await new Response(holdTail(source, async (raw) => ((shown = raw), undefined))).text();
      expect(out).toBe(whole);
      expect(shown).toBe(whole);
    }
  });

  test("a stream handed over takes the place of the ending", async () => {
    const first = sse([{ choices: [{ delta: { reasoning_content: "hm" } }] }, { choices: [{ delta: {}, finish_reason: "length" }] }, "[DONE]"]);
    const second = sse([{ choices: [{ delta: { content: "Answer." } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }, "[DONE]"]);
    const stream = (text: string) => new Response(text).body!;
    const out = await new Response(holdTail(stream(first), async () => stream(second))).text();
    expect(out).toBe(sse([{ choices: [{ delta: { reasoning_content: "hm" } }] }]) + second);
  });
});
