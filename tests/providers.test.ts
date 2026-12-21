import { afterEach, describe, expect, test } from "bun:test";
import { sampleWorld } from "../src/bench/run.ts";
import { runExtraction } from "../src/server/extract.ts";
import { createProvider, listProviders, registerProvider } from "../src/server/providers/index.ts";
import type { Provider } from "../src/server/providers/types.ts";
import { getTemplate } from "../src/server/templates.ts";
import { HttpError } from "../src/server/util.ts";
import { change, checklist } from "./helpers.ts";

type Handler = (req: Request, url: URL) => Response | Promise<Response>;
const servers: { stop(force?: boolean): unknown }[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.stop(true);
});

/** A stand-in model server on a free loopback port. */
function fakeServer(handler: Handler) {
  const seen: { path: string; body: any }[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const url = new URL(req.url);
      const text = req.method === "POST" ? await req.text() : "";
      seen.push({ path: url.pathname, body: text ? JSON.parse(text) : undefined });
      return handler(new Request(req.url, { method: req.method, headers: req.headers, body: text || undefined }), url);
    },
  });
  servers.push(server);
  return { baseUrl: `http://127.0.0.1:${server.port}/v1`, seen };
}

describe("providers", () => {
  test("LM Studio's model list comes from its own API, with each model's loaded state", async () => {
    const { baseUrl, seen } = fakeServer((_req, url) =>
      url.pathname === "/api/v0/models"
        ? Response.json({
            data: [
              { id: "qwen-7b", type: "llm", state: "loaded", max_context_length: 32768, loaded_context_length: 8192 },
              { id: "llama-3b", type: "llm", state: "not-loaded", max_context_length: 131072 },
            ],
          })
        : new Response("nope", { status: 404 }),
    );
    const models = await createProvider("lmstudio", { baseUrl, apiKey: "" }).listModels();
    expect(models).toEqual([
      { id: "qwen-7b", kind: "llm", loaded: true, contextLength: 8192 },
      { id: "llama-3b", kind: "llm", loaded: false, contextLength: 131072 },
    ]);
    expect(seen.map((s) => s.path)).toEqual(["/api/v0/models"]);
  });

  test("without LM Studio's API the standard /v1/models list is used", async () => {
    const { baseUrl, seen } = fakeServer((_req, url) =>
      url.pathname === "/v1/models" ? Response.json({ data: [{ id: "plain-model" }] }) : new Response("not found", { status: 404 }),
    );
    expect(await createProvider("lmstudio", { baseUrl, apiKey: "" }).listModels()).toEqual([{ id: "plain-model" }]);
    expect(seen.map((s) => s.path)).toEqual(["/api/v0/models", "/v1/models"]);
    expect(await createProvider("openai-compatible", { baseUrl, apiKey: "" }).listModels()).toEqual([{ id: "plain-model" }]);
  });

  test("a server that rejects response_format gets one plain retry and the changes still come through", async () => {
    const answer = checklist({ changes: [change({ entity: "Mara Venn", field: "mood", value: "amused", evidence: "Mara laughed" })] });
    const { baseUrl, seen } = fakeServer(async (req) => {
      const body = (await req.json()) as any;
      if (body.response_format) return new Response('{"error":"response_format is not supported"}', { status: 400 });
      return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] });
    });
    const { world, entities } = sampleWorld();
    const result = await runExtraction({
      provider: createProvider("openai-compatible", { baseUrl, apiKey: "" }),
      model: "m",
      world,
      template: getTemplate("full-rpg"),
      entities,
      userText: "I tell a joke.",
      replyText: "Mara laughed.",
    });
    expect(result.error).toBeUndefined();
    expect(seen).toHaveLength(2);
    expect(seen[0]!.body.response_format).toBeDefined();
    expect(seen[1]!.body.response_format).toBeUndefined();
    expect(seen[1]!.body.messages.at(-1).content).toStartWith("Answer with one JSON object and nothing else.");
    expect(result.events).toHaveLength(1);
    expect(result.events[0]!.change).toMatchObject({ op: "set", field: "mood", value: "amused" });
  });

  test("an unreachable model server is a 502 that names the base URL", async () => {
    const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
    const baseUrl = `http://127.0.0.1:${probe.port}/v1`;
    probe.stop(true);
    const provider = createProvider("openai-compatible", { baseUrl, apiKey: "" });
    for (const attempt of [() => provider.listModels(), () => provider.chat({ model: "m", messages: [] })]) {
      const err = await attempt().then(
        () => undefined,
        (e) => e,
      );
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(502);
      expect((err as HttpError).message).toContain(baseUrl);
    }
  });

  test("a provider module added with registerProvider can be created by id", async () => {
    const made: string[] = [];
    // Taken away at the end, so the list other test files see is the built-in one whatever order they run in.
    const remove = registerProvider({
      id: "test-only-backend",
      label: "Test backend",
      defaultBaseUrl: "http://127.0.0.1:1/v1",
      create: (options): Provider => {
        made.push(options.baseUrl);
        return {
          id: "test-only-backend",
          listModels: async () => [{ id: "from-test-backend" }],
          chat: async () => "",
          chatStream: async function* () {},
          forward: async () => new Response(""),
        };
      },
    });
    const p = createProvider("test-only-backend", { baseUrl: "http://127.0.0.1:2/v1", apiKey: "" });
    expect(p.id).toBe("test-only-backend");
    expect(await p.listModels()).toEqual([{ id: "from-test-backend" }]);
    expect(made).toEqual(["http://127.0.0.1:2/v1"]);
    expect(listProviders().some((x) => x.id === "test-only-backend")).toBe(true);
    expect(() => createProvider("no-such-backend", { baseUrl: "", apiKey: "" })).toThrow("Unknown provider: no-such-backend");
    remove();
    expect(listProviders().some((x) => x.id === "test-only-backend")).toBe(false);
  });
});

describe("a model that thinks before it answers", () => {
  const sse = (deltas: Record<string, string>[]) =>
    new Response([...deltas.map((delta) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`), "data: [DONE]\n\n"].join(""), { headers: { "content-type": "text/event-stream" } });
  const collect = async (provider: Provider, model: string) => {
    let out = "";
    for await (const piece of provider.chatStream({ model, messages: [{ role: "user", content: "Go on." }], max_tokens: 500 })) out += piece;
    return out;
  };

  test("thinking sent apart from the answer is not passed on, and later requests leave room for it", async () => {
    const thinkingText = "Let me consider the scene. ".repeat(40);
    const { baseUrl, seen } = fakeServer(() => sse([{ reasoning_content: thinkingText }, { content: "Mara " }, { content: "looked up." }]));
    const provider = createProvider("openai-compatible", { baseUrl, apiKey: "" });
    expect(provider.reasoningAllowance!("thinker")).toBe(0);
    expect(await collect(provider, "thinker")).toBe("Mara looked up.");
    const allowance = provider.reasoningAllowance!("thinker");
    expect(allowance).toBeGreaterThan(400);
    expect(seen[0]!.body.max_tokens).toBe(500);
    await collect(provider, "thinker");
    expect(seen[1]!.body.max_tokens).toBe(500 + allowance);
    // What one model needs is not charged to another.
    expect(provider.reasoningAllowance!("plain")).toBe(0);
  });

  test("a reply that was all thinking is asked for once more with the room it needs", async () => {
    let calls = 0;
    const { baseUrl, seen } = fakeServer(() => (++calls === 1 ? sse([{ reasoning_content: "Thinking it through. ".repeat(80) }]) : sse([{ reasoning_content: "Briefly. " }, { content: "The lamp was out." }])));
    const provider = createProvider("openai-compatible", { baseUrl, apiKey: "" });
    expect(await collect(provider, "thinker-2")).toBe("The lamp was out.");
    expect(calls).toBe(2);
    expect(seen[1]!.body.max_tokens).toBeGreaterThan(seen[0]!.body.max_tokens);
  });

  test("an answer cut off by the thinking is asked for once more, with room for both", async () => {
    let calls = 0;
    const { baseUrl, seen } = fakeServer(() =>
      ++calls === 1
        ? Response.json({ choices: [{ finish_reason: "length", message: { content: '{"character_mood": [', reasoning_content: "Reading the exchange. ".repeat(60) } }], usage: { completion_tokens_details: { reasoning_tokens: 900 } } })
        : Response.json({ choices: [{ finish_reason: "stop", message: { content: '{"character_mood": []}', reasoning_content: "Short." } }] }),
    );
    const provider = createProvider("openai-compatible", { baseUrl, apiKey: "" });
    expect(await provider.chat({ model: "reader", messages: [{ role: "user", content: "Read." }], max_tokens: 2500 })).toBe('{"character_mood": []}');
    expect(calls).toBe(2);
    expect(seen[1]!.body.max_tokens).toBe(2500 + provider.reasoningAllowance!("reader"));
    expect(provider.reasoningAllowance!("reader")).toBeGreaterThanOrEqual(1450);

    // An answer that was cut without any thinking is the caller's to deal with: asking again would change nothing.
    const plain = fakeServer(() => Response.json({ choices: [{ finish_reason: "length", message: { content: "{" } }] }));
    expect(await createProvider("openai-compatible", { baseUrl: plain.baseUrl, apiKey: "" }).chat({ model: "m", messages: [], max_tokens: 10 })).toBe("{");
    expect(plain.seen).toHaveLength(1);
    // Inline thinking is taken off a plain answer too.
    const inline = fakeServer(() => Response.json({ choices: [{ finish_reason: "stop", message: { content: "<think>Hmm.</think>\n{}" } }] }));
    expect(await createProvider("openai-compatible", { baseUrl: inline.baseUrl, apiKey: "" }).chat({ model: "m2", messages: [] })).toBe("{}");
  });

  test("thinking written at the head of the answer between <think> tags is dropped as well", async () => {
    const { baseUrl } = fakeServer(() => sse([{ content: "<th" }, { content: "ink>She would lie " }, { content: "here.</think>\n\n" }, { content: "Mara said nothing." }]));
    const provider = createProvider("openai-compatible", { baseUrl, apiKey: "" });
    expect(await collect(provider, "inline")).toBe("Mara said nothing.");
    expect(provider.reasoningAllowance!("inline")).toBeGreaterThan(0);

    const plain = fakeServer(() => sse([{ content: "<" }, { content: "em>Hush,</em> she said." }]));
    expect(await collect(createProvider("openai-compatible", { baseUrl: plain.baseUrl, apiKey: "" }), "plain")).toBe("<em>Hush,</em> she said.");
  });
});
