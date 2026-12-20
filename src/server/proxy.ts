import { assembleContext } from "./context.ts";
import type { DB } from "./db.ts";
import { loadEntities, recordEvents } from "./events.ts";
import { correctionText, runExtraction } from "./extract.ts";
import type { Provider } from "./providers/types.ts";
import { type ProviderConfig, getWorld, listWorlds } from "./store.ts";
import { templateOf } from "./templates.ts";
import { HttpError } from "./util.ts";

/** Reminders owed to the next proxied request, per world. The client owns the chat history, so they live in memory only. */
const pendingCorrections = new Map<string, string[]>();

function pickWorld(db: DB, config: ProviderConfig, header: string | null) {
  const worlds = listWorlds(db);
  const wanted = header ?? config.proxyWorldId;
  if (wanted) return worlds.find((w) => w.id === wanted || w.name.toLowerCase() === wanted.toLowerCase());
  return worlds.length === 1 ? worlds[0] : undefined;
}

/**
 * A message's words. Clients built on the OpenAI libraries send content as a list of parts
 * (`[{ type: "text", text }]`, with images beside it), and a tool call has no content at all.
 */
export function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (typeof part === "string" ? part : part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string" ? (part as { text: string }).text : ""))
    .filter(Boolean)
    .join("\n");
}

function replyTextOf(body: string, streamed: boolean): string {
  // A model's thinking written into the answer is not part of the story.
  return rawReplyText(body, streamed).replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim();
}

function rawReplyText(body: string, streamed: boolean): string {
  if (!streamed) {
    return textOf((JSON.parse(body) as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content);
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
  const body = (await req.json()) as { model?: string; messages?: { role: string; content?: unknown }[]; stream?: boolean };
  if (!Array.isArray(body.messages)) throw new HttpError(400, "messages must be an array");
  const world = pickWorld(db, config, req.headers.get("x-loom-world"));
  // The request to the model server is stopped when the client goes. Before the answer has begun that is a plain
  // abort; once it is being read the relay does it, in the one order that is safe.
  const request = new AbortController();
  let answering = false;
  const early = () => void (answering || request.abort());
  if (req.signal.aborted) request.abort();
  else req.signal.addEventListener("abort", early, { once: true });
  const send = async (payload: unknown): Promise<Response | undefined> => {
    try {
      return await provider.forward("/chat/completions", { method: "POST", body: JSON.stringify(payload), signal: request.signal });
    } catch (err) {
      if (request.signal.aborted) return undefined;
      throw err;
    } finally {
      answering = true;
    }
  };
  // Nobody is left to read it.
  const nobody = () => new Response(null, { status: 499 });
  const stopRequest = () => request.abort();

  const model = body.model && body.model !== "loom-scribe" ? body.model : config.chatModel;
  if (!world) {
    const plain = await send({ ...body, model });
    if (!plain) return nobody();
    if (!plain.ok || !plain.body) return plain;
    return new Response(relay(plain.body, () => {}, req.signal, stopRequest), { status: plain.status, headers: { "Content-Type": plain.headers.get("Content-Type") ?? "application/json" } });
  }

  const template = templateOf(world);
  const entities = loadEntities(db, world.id);
  // "developer" is the newer name some clients give the system role.
  const isSystem = (m: { role: string }) => m.role === "system" || m.role === "developer";
  // What the client sent is passed on as it came: parts, images and tool calls included.
  const passed = body.messages.filter((m) => m && typeof m === "object" && !isSystem(m));
  // What is read here, for who is being talked about and for the reader afterwards, is the plain text of the chat turns.
  const turns = passed
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({ role: m.role as "user" | "assistant", content: textOf(m.content) }))
    .filter((m) => m.content);
  const clientSystem = body.messages
    .filter((m) => m && typeof m === "object" && isSystem(m))
    .map((m) => textOf(m.content))
    .filter(Boolean);
  const ctx = assembleContext({
    world,
    template,
    entities,
    history: turns.slice(-4),
    corrections: pendingCorrections.get(world.id) ?? [],
  });
  pendingCorrections.delete(world.id);

  const upstream = await send({ ...body, model, messages: [{ role: "system", content: [...clientSystem, ctx.debug.system].join("\n\n") }, ...passed] });
  if (!upstream) return nobody();
  if (!upstream.ok || !upstream.body) return upstream;
  const passOn = (stream: ReadableStream<Uint8Array>) =>
    new Response(stream, { status: upstream.status, headers: { "Content-Type": upstream.headers.get("Content-Type") ?? "application/json" } });
  if (world.settings.extraction !== "auto") return passOn(relay(upstream.body, () => {}, req.signal, stopRequest));

  const userText = turns.findLast((m) => m.role === "user")?.content ?? "";
  const readForChanges = async (raw: string) => {
    try {
      const replyText = replyTextOf(raw, body.stream === true);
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
  };
  return passOn(relay(upstream.body, (raw) => void readForChanges(raw), req.signal, stopRequest));
}

/**
 * Passes a reply on to the client as it arrives and keeps a copy, handing the copy over once the reply is complete.
 * A client that hangs up part-way stops the model server too, and a reply nobody received is not handed over.
 *
 * Written by hand, and careful about order, because both of the obvious ways brought the whole server down when a
 * client hung up mid-reply: splitting the stream with tee() raised an error inside the runtime's stream code where
 * nothing could catch it, and aborting the request while its body was being read crashed the runtime outright.
 * Cancelling the reader alone is safe but leaves the model server writing. So the reader is cancelled first, and only
 * when that has finished is the request itself stopped (`stopRequest`).
 */
export function relay(
  source: ReadableStream<Uint8Array>,
  whole: (text: string) => void,
  clientGone?: AbortSignal,
  stopRequest: () => void = () => {},
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  const decoder = new TextDecoder();
  let copy = "";
  let left = false;
  const leave = () => {
    if (left) return;
    left = true;
    clientGone?.removeEventListener("abort", leave);
    void reader
      .cancel()
      .catch(() => {})
      .then(stopRequest);
  };
  if (clientGone?.aborted) leave();
  else clientGone?.addEventListener("abort", leave, { once: true });
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = left ? { done: true, value: undefined } : await reader.read();
        if (done || left) {
          clientGone?.removeEventListener("abort", leave);
          try {
            controller.close();
          } catch {
            // Already closed from the other side.
          }
          if (!left) whole(copy + decoder.decode());
          return;
        }
        copy += decoder.decode(value, { stream: true });
        controller.enqueue(value!);
      } catch (err) {
        // The model server stopped mid-reply.
        try {
          controller.error(err);
        } catch {
          // Already closed from the other side.
        }
      }
    },
    cancel() {
      leave();
    },
  });
}
