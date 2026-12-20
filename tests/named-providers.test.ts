import { afterAll, describe, expect, test } from "bun:test";
import { createProvider, listProviders } from "../src/server/providers/index.ts";
import { diagnose, type DoctorInput } from "../src/launcher.ts";

const servers: { stop: (force?: boolean) => unknown }[] = [];
afterAll(() => {
  for (const s of servers) s.stop(true);
});

/** A stand-in server answering the given paths with JSON; anything else is a 404. */
function serve(routes: Record<string, (body: any) => unknown>) {
  const hits: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const path = new URL(req.url).pathname;
      hits.push(`${req.method} ${path}`);
      const route = routes[path];
      if (!route) return new Response("not found", { status: 404 });
      return Response.json(route(req.method === "POST" ? await req.json() : undefined));
    },
  });
  servers.push(server);
  return { url: `http://127.0.0.1:${server.port}/v1`, hits };
}

test("both are offered by name, with the address each listens on by default", () => {
  const byId = Object.fromEntries(listProviders().map((p) => [p.id, p]));
  expect(byId.ollama).toEqual({ id: "ollama", label: "Ollama", defaultBaseUrl: "http://localhost:11434/v1" });
  expect(byId.koboldcpp).toEqual({ id: "koboldcpp", label: "KoboldCpp", defaultBaseUrl: "http://localhost:5001/v1" });
  expect(listProviders().map((p) => p.id)).toEqual(["lmstudio", "ollama", "koboldcpp", "openai-compatible"]);
});

describe("Ollama", () => {
  const tags = {
    models: [
      { name: "llama3.2:3b", model: "llama3.2:3b", capabilities: ["completion", "tools"], details: { family: "llama" } },
      { name: "qwen2.5:14b", model: "qwen2.5:14b", capabilities: ["completion"], details: { family: "qwen2" } },
      { name: "nomic-embed-text:latest", model: "nomic-embed-text:latest", capabilities: ["embedding"], details: { family: "nomic-bert" } },
    ],
  };

  test("the list says what is in memory, what is an embedding model, and the context each is served with", async () => {
    const s = serve({
      "/api/tags": () => tags,
      "/api/ps": () => ({ models: [{ name: "llama3.2:3b", model: "llama3.2:3b", context_length: 8192 }] }),
      "/api/show": (body) => ({ serving_context_length: body.model === "qwen2.5:14b" ? 4096 : 999 }),
    });
    expect(await createProvider("ollama", { baseUrl: s.url, apiKey: "" }).listModels()).toEqual([
      { id: "llama3.2:3b", kind: "llm", loaded: true, contextLength: 8192 },
      { id: "qwen2.5:14b", kind: "llm", loaded: false, contextLength: 4096 },
      { id: "nomic-embed-text:latest", kind: "embedding", loaded: false, contextLength: undefined },
    ]);
    // Only the chat model that is not in memory was asked about.
    expect(s.hits.filter((h) => h === "POST /api/show")).toHaveLength(1);
  });

  test("an older Ollama, with no capabilities and no served context, still lists its models", async () => {
    const s = serve({ "/api/tags": () => ({ models: tags.models.map(({ capabilities: _c, ...m }) => m) }), "/api/ps": () => ({ models: [] }), "/api/show": () => ({ details: {} }) });
    expect(await createProvider("ollama", { baseUrl: s.url, apiKey: "" }).listModels()).toEqual([
      { id: "llama3.2:3b", kind: "llm", loaded: false, contextLength: undefined },
      { id: "qwen2.5:14b", kind: "llm", loaded: false, contextLength: undefined },
      { id: "nomic-embed-text:latest", kind: "embedding", loaded: false, contextLength: undefined },
    ]);
  });

  test("a server that only speaks the OpenAI routes falls back to the plain list", async () => {
    const s = serve({ "/v1/models": () => ({ data: [{ id: "some-model" }] }) });
    expect(await createProvider("ollama", { baseUrl: s.url, apiKey: "" }).listModels()).toEqual([{ id: "some-model" }]);
  });

  test("chat goes to the OpenAI-compatible route", async () => {
    let got: any;
    const s = serve({ "/v1/chat/completions": (body) => ((got = body), { choices: [{ message: { content: "Blue." }, finish_reason: "stop" }] }) });
    expect(await createProvider("ollama", { baseUrl: s.url, apiKey: "" }).chat({ model: "llama3.2:3b", messages: [{ role: "user", content: "Sky?" }], top_k: 40 })).toBe("Blue.");
    expect(got).toMatchObject({ model: "llama3.2:3b", top_k: 40, stream: false });
  });
});

describe("KoboldCpp", () => {
  test("the one model it serves is shown as loaded, with the context it was started with", async () => {
    const s = serve({ "/v1/models": () => ({ object: "list", data: [{ id: "koboldcpp/MN-Violet-Lotus-12B" }] }), "/api/extra/true_max_context_length": () => ({ value: 16384 }) });
    expect(await createProvider("koboldcpp", { baseUrl: s.url, apiKey: "" }).listModels()).toEqual([{ id: "koboldcpp/MN-Violet-Lotus-12B", kind: "llm", loaded: true, contextLength: 16384 }]);
  });

  test("its own route names the model when the OpenAI list is missing or empty", async () => {
    const s = serve({ "/api/v1/model": () => ({ result: "koboldcpp/some-model" }) });
    expect(await createProvider("koboldcpp", { baseUrl: s.url, apiKey: "" }).listModels()).toEqual([{ id: "koboldcpp/some-model", kind: "llm", loaded: true, contextLength: undefined }]);
    const empty = serve({ "/v1/models": () => ({ data: [] }), "/api/v1/model": () => ({ result: "inactive" }) });
    expect(await createProvider("koboldcpp", { baseUrl: empty.url, apiKey: "" }).listModels()).toEqual([]);
  });

  test("a server that is not there is an error, not an empty list", async () => {
    await expect(createProvider("koboldcpp", { baseUrl: "http://127.0.0.1:9/v1", apiKey: "" }).listModels()).rejects.toThrow("Could not reach the model server");
  });
});

describe("the doctor's advice", () => {
  const base: DoctorInput = {
    bunVersion: "1.3.14", depsInstalled: true, uiBuilt: true, dataWritable: true, port: 4747, portTaken: false,
    provider: "ollama", baseUrl: "http://localhost:11434/v1", chatModel: "llama3.2:3b", extractModel: "", lmsFound: false, onDisk: [], loaded: [], worldContext: 8192,
  };
  const fixes = (d: DoctorInput) => diagnose(d).filter((c) => c.level === "fail").map((c) => c.fix);

  test("names the server in use", () => {
    expect(fixes(base)).toEqual(["Start Ollama (open the Ollama app, or run: ollama serve), or correct the address in Settings"]);
    expect(fixes({ ...base, served: ["qwen2.5:14b"] })).toEqual(["Choose another in Settings, or fetch it with: ollama pull llama3.2:3b"]);
    expect(fixes({ ...base, provider: "koboldcpp", baseUrl: "http://localhost:5001/v1" })).toEqual(["Start KoboldCpp with a model loaded, or correct the address in Settings"]);
    expect(fixes({ ...base, provider: "koboldcpp", served: ["koboldcpp/other"] })).toEqual(["KoboldCpp serves the one model it was started with: choose that one in Settings"]);
    expect(diagnose({ ...base, served: ["llama3.2:3b"] }).filter((c) => c.level === "fail")).toEqual([]);
    // Nothing about LM Studio is said to someone who does not use it.
    expect(JSON.stringify(diagnose(base))).not.toContain("LM Studio");
  });
});
