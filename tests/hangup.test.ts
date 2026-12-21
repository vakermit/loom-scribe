import { afterEach, expect, test } from "bun:test";
import { createApp } from "../src/server/app.ts";
import { openDb } from "../src/server/db.ts";
import { createProvider } from "../src/server/providers/index.ts";

const servers: { stop(force?: boolean): unknown }[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.stop(true);
});

/** Loom Scribe on a real port, in front of a stand-in model server that streams a long reply slowly. */
function stack(words: number) {
  const state = { requests: 0, cancelled: 0 };
  const enc = new TextEncoder();
  const model = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      state.requests++;
      const body = (await req.json()) as { stream?: boolean };
      if (!body.stream) return Response.json({ choices: [{ message: { content: "{}" } }] });
      let timer: ReturnType<typeof setInterval>;
      // However the runtime reports it, the caller going away counts once.
      let over = false;
      const hungUp = () => {
        if (over) return;
        over = true;
        state.cancelled++;
        clearInterval(timer);
      };
      req.signal.addEventListener("abort", hungUp, { once: true });
      return new Response(
        new ReadableStream({
          start(c) {
            let n = 0;
            timer = setInterval(() => {
              if (n++ >= words) {
                over = true;
                clearInterval(timer);
                c.enqueue(enc.encode("data: [DONE]\n\n"));
                c.close();
              } else c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "word " } }] })}\n\n`));
            }, 10);
          },
          cancel() {
            hungUp();
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  const app = createApp({ db: openDb(":memory:"), provider: createProvider("openai-compatible", { baseUrl: `http://127.0.0.1:${model.port}/v1`, apiKey: "" }) });
  const loom = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req) => app(req) });
  servers.push(model, loom);
  const base = `http://127.0.0.1:${loom.port}`;
  const json = async (method: string, path: string, body?: unknown) =>
    (await fetch(base + path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<any>;
  return { base, json, state };
}

const ask = { model: "m", stream: true, messages: [{ role: "user", content: "Describe the lighthouse at length." }] };

test("a client that hangs up in the middle of a proxied stream does not take the server down", async () => {
  const { base, json, state } = stack(300);
  await json("POST", "/api/worlds", { sample: true });
  const ctl = new AbortController();
  const res = await fetch(`${base}/v1/chat/completions`, { method: "POST", signal: ctl.signal, headers: { "content-type": "application/json" }, body: JSON.stringify(ask) });
  const reader = res.body!.getReader();
  const first = await reader.read();
  expect(new TextDecoder().decode(first.value)).toContain("word");
  ctl.abort();
  await Bun.sleep(300);

  // The server is still there, the model server was told to stop, and a reply nobody received is not read for changes.
  expect((await json("GET", "/api/worlds")).length).toBe(1);
  expect(state.cancelled).toBe(1);
  expect(state.requests).toBe(1);
});

test("a proxied stream that runs to its end reaches the client whole and is then read for changes", async () => {
  const { base, json, state } = stack(40);
  await json("POST", "/api/worlds", { sample: true });
  const res = await fetch(`${base}/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ask) });
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const text = await res.text();
  expect(text.match(/"content":"word "/g)).toHaveLength(40);
  expect(text).toEndWith("data: [DONE]\n\n");
  await Bun.sleep(200);
  // One request for the reply, then the reader's own.
  expect(state.requests).toBeGreaterThanOrEqual(2);
  expect(state.cancelled).toBe(0);
});

test("the same holds with reading turned off, and with no world to add", async () => {
  for (const setup of ["off", "no world"] as const) {
    const { base, json, state } = stack(300);
    if (setup === "off") {
      const view = await json("POST", "/api/worlds", { sample: true });
      await json("PATCH", `/api/worlds/${view.world.id}`, { settings: { extraction: "off" } });
    }
    const ctl = new AbortController();
    const res = await fetch(`${base}/v1/chat/completions`, { method: "POST", signal: ctl.signal, headers: { "content-type": "application/json" }, body: JSON.stringify(ask) });
    await res.body!.getReader().read();
    ctl.abort();
    await Bun.sleep(300);
    expect((await json("GET", "/api/worlds")).length).toBe(setup === "off" ? 1 : 0);
    expect(state.cancelled).toBe(1);
    expect(state.requests).toBe(1);
  }
});

test("stopping a reply in Loom Scribe's own chat, with a real connection on both sides, leaves the server up", async () => {
  const { base, json, state } = stack(300);
  const view = await json("POST", "/api/worlds", { sample: true });
  await json("PATCH", `/api/worlds/${view.world.id}`, { settings: { extraction: "off" } });
  await json("PUT", "/api/settings", { chatModel: "m" });
  for (let round = 0; round < 3; round++) {
    const before = state.cancelled;
    const ctl = new AbortController();
    const res = await fetch(`${base}/api/sessions/${view.sessions[0].id}/turn`, {
      method: "POST",
      signal: ctl.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "I wait." }),
    });
    const reader = res.body!.getReader();
    let seen = "";
    while (!seen.includes('"type":"token"')) seen += new TextDecoder().decode((await reader.read()).value);
    ctl.abort();
    await Bun.sleep(300);
    expect((await json("GET", "/api/worlds")).length).toBe(1);
    expect(state.cancelled).toBe(before + 1);
  }
  // What had arrived before each stop was kept as that reply.
  const { messages } = await json("GET", `/api/sessions/${view.sessions[0].id}`);
  expect(messages.filter((m: any) => m.role === "assistant").every((m: any) => m.content.startsWith("word"))).toBe(true);
});
