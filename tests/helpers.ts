import type { ModelInfo, TurnEvent } from "../src/shared/types.ts";
import { createApp } from "../src/server/app.ts";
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
  extraction: unknown[] = [];
  summaries: string[] = [];
  streamCalls: ChatRequest[] = [];
  chatCalls: ChatRequest[] = [];
  forwarded: { path: string; body: any }[] = [];

  async listModels(): Promise<ModelInfo[]> {
    return [{ id: "test-model" }];
  }

  async chat(req: ChatRequest): Promise<string> {
    this.chatCalls.push(req);
    if (req.messages[0]?.content.startsWith("You keep the running summary")) return this.summaries.shift() ?? "Earlier, things happened.";
    return JSON.stringify(checklist((this.extraction.shift() ?? {}) as Script));
  }

  async *chatStream(req: ChatRequest): AsyncGenerator<string> {
    this.streamCalls.push(req);
    for (const piece of (this.narration.shift() ?? "Nothing happened.").split(/(?<= )/)) yield piece;
  }

  async forward(path: string, init: { method: string; body?: string }): Promise<Response> {
    this.forwarded.push({ path, body: init.body ? JSON.parse(init.body) : undefined });
    return Response.json({ choices: [{ message: { role: "assistant", content: this.narration.shift() ?? "Nothing happened." } }] });
  }
}

export function testApp() {
  const db = openDb(":memory:");
  const provider = new ScriptedProvider();
  const app = createApp({ db, provider });
  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    app(
      new Request(`http://localhost:4747${path}`, {
        method,
        headers: { host: "localhost:4747", "content-type": "application/json", ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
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
  return { db, provider, call, json, turn };
}

/** A sample world with a chat model chosen, ready for turns. */
export async function sampleApp() {
  const t = testApp();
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
