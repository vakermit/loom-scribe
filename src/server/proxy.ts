import { assembleContext } from "./context.ts";
import type { DB } from "./db.ts";
import { loadEntities, recordEvents } from "./events.ts";
import { correctionText, runExtraction } from "./extract.ts";
import type { ChatMessage, Provider } from "./providers/types.ts";
import { type ProviderConfig, getWorld, listWorlds } from "./store.ts";
import { getTemplate } from "./templates.ts";
import { HttpError } from "./util.ts";

/** Reminders owed to the next proxied request, per world. The client owns the chat history, so they live in memory only. */
const pendingCorrections = new Map<string, string[]>();

function pickWorld(db: DB, config: ProviderConfig, header: string | null) {
  const worlds = listWorlds(db);
  const wanted = header ?? config.proxyWorldId;
  if (wanted) return worlds.find((w) => w.id === wanted || w.name.toLowerCase() === wanted.toLowerCase());
  return worlds.length === 1 ? worlds[0] : undefined;
}

function replyTextOf(body: string, streamed: boolean): string {
  if (!streamed) {
    return (JSON.parse(body) as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content ?? "";
  }
  let out = "";
  for (const line of body.split("\n")) {
    const data = line.startsWith("data:") ? line.slice(5).trim() : "";
    if (!data || data === "[DONE]") continue;
    try {
      out += (JSON.parse(data) as { choices?: { delta?: { content?: string } }[] }).choices?.[0]?.delta?.content ?? "";
    } catch {
      // keep-alive or partial line
    }
  }
  return out;
}

/**
 * OpenAI-compatible chat endpoint for other frontends. The world record is prepended to whatever the client sent,
 * the request goes to the real model server, and the reply is read for changes after it has been passed back.
 */
export async function proxyChat(req: Request, deps: { db: DB; provider: Provider; config: ProviderConfig }): Promise<Response> {
  const { db, provider, config } = deps;
  const body = (await req.json()) as { model?: string; messages?: ChatMessage[]; stream?: boolean };
  if (!Array.isArray(body.messages)) throw new HttpError(400, "messages must be an array");
  const world = pickWorld(db, config, req.headers.get("x-loom-world"));
  const model = body.model && body.model !== "loom-scribe" ? body.model : config.chatModel;
  if (!world) return provider.forward("/chat/completions", { method: "POST", body: JSON.stringify({ ...body, model }), signal: req.signal });

  const template = getTemplate(world.templateId);
  const entities = loadEntities(db, world.id);
  const turns = body.messages.filter((m): m is ChatMessage & { role: "user" | "assistant" } => m.role !== "system");
  const clientSystem = body.messages.filter((m) => m.role === "system").map((m) => m.content);
  const ctx = assembleContext({
    world,
    template,
    entities,
    history: turns.slice(-4),
    corrections: pendingCorrections.get(world.id) ?? [],
  });
  pendingCorrections.delete(world.id);

  const upstream = await provider.forward("/chat/completions", {
    method: "POST",
    signal: req.signal,
    body: JSON.stringify({
      ...body,
      model,
      messages: [{ role: "system", content: [...clientSystem, ctx.debug.system].join("\n\n") }, ...turns],
    }),
  });
  if (!upstream.ok || !upstream.body || world.settings.extraction !== "auto") return upstream;

  const [toClient, toReader] = upstream.body.tee();
  const userText = turns.findLast((m) => m.role === "user")?.content ?? "";
  void (async () => {
    try {
      const replyText = replyTextOf(await new Response(toReader).text(), body.stream === true);
      if (!replyText.trim()) return;
      const result = await runExtraction({
        provider,
        model: config.extractModel || model,
        world: getWorld(db, world.id),
        template,
        entities: loadEntities(db, world.id),
        userText,
        replyText,
      });
      recordEvents(db, world.id, template, result.events);
      if (result.clashes.length > 0) pendingCorrections.set(world.id, result.clashes.map(correctionText));
    } catch (err) {
      console.error("[proxy] could not read the reply for changes:", err instanceof Error ? err.message : err);
    }
  })();
  return new Response(toClient, { status: upstream.status, headers: { "Content-Type": upstream.headers.get("Content-Type") ?? "application/json" } });
}
