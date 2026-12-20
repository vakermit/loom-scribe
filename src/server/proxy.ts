import { assembleContext } from "./context.ts";
import type { DB } from "./db.ts";
import { loadEntities, recordEvents } from "./events.ts";
import { correctionText, runExtraction } from "./extract.ts";
import type { Provider } from "./providers/types.ts";
import { type ProviderConfig, getWorld, listWorlds } from "./store.ts";
import { templateOf } from "./templates.ts";
import { estimateTokens, HttpError } from "./util.ts";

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
    const choice = (JSON.parse(body) as { choices?: { text?: string; message?: { content?: unknown } }[] }).choices?.[0];
    return typeof choice?.text === "string" ? choice.text : textOf(choice?.message?.content);
  }
  let out = "";
  for (const line of body.split("\n")) {
    const data = line.startsWith("data:") ? line.slice(5).trim() : "";
    if (!data || data === "[DONE]") continue;
    try {
      const choice = (JSON.parse(data) as { choices?: { text?: string; delta?: { content?: string } }[] }).choices?.[0];
      out += choice?.delta?.content ?? choice?.text ?? "";
    } catch {
      // keep-alive or partial line
    }
  }
  return out;
}

/**
 * What a reply shows about the model's thinking: roughly how many tokens went on it, and whether an answer followed.
 * Thinking arrives apart from the answer (`reasoning_content`, or `reasoning`) or written at its head between <think> tags.
 */
export function thinkingIn(body: string, streamed: boolean): { thought: number; answered: boolean } {
  let apart = "";
  let content = "";
  let counted = 0;
  type Piece = { content?: unknown; reasoning_content?: string; reasoning?: string };
  type Chunk = { choices?: { text?: string; message?: Piece; delta?: Piece }[]; usage?: { completion_tokens_details?: { reasoning_tokens?: number } } };
  const take = (chunk: Chunk) => {
    const piece = chunk.choices?.[0]?.message ?? chunk.choices?.[0]?.delta;
    apart += piece?.reasoning_content ?? piece?.reasoning ?? "";
    content += textOf(piece?.content);
    // The text-completion route has no message: the words are on the choice itself.
    if (!piece && typeof chunk.choices?.[0]?.text === "string") content += chunk.choices[0].text;
    counted = Math.max(counted, chunk.usage?.completion_tokens_details?.reasoning_tokens ?? 0);
  };
  try {
    if (!streamed) take(JSON.parse(body) as Chunk);
    else
      for (const line of body.split("\n")) {
        const data = line.startsWith("data:") ? line.slice(5).trim() : "";
        if (!data || data === "[DONE]") continue;
        try {
          take(JSON.parse(data) as Chunk);
        } catch {
          // keep-alive or partial line
        }
      }
  } catch {
    return { thought: 0, answered: true };
  }
  const inline = content.trimStart().match(/^<think>([\s\S]*?)(<\/think>|$)/);
  if (inline) {
    apart += inline[1];
    content = content.trimStart().slice(inline[0].length);
  }
  return { thought: Math.max(counted, estimateTokens(apart)), answered: content.trim().length > 0 };
}

/** The limits a client can put on the length of a reply. The newer name counts thinking as well, by OpenAI's own definition. */
const LIMITS = ["max_tokens", "max_completion_tokens"] as const;

/**
 * Builds the function that sends one client request to the model server and passes the reply back. Shared by the
 * chat route and the text-completion route, which differ only in the path and in where a reply keeps its words.
 */
function answerer(req: Request, provider: Provider, model: string, path: string, body: Record<string, unknown>) {
  const limited = LIMITS.some((k) => typeof body[k] === "number");
  const streamed = body.stream === true;
  // The request to the model server is stopped when the client goes. Before the answer has begun that is a plain
  // abort; once it is being read the relay does it, in the one order that is safe.
  // A reply can take two requests (see `answer`), so each has its own switch.
  let request = new AbortController();
  let answering = false;
  const early = () => void (answering || request.abort());
  req.signal.addEventListener("abort", early);
  /** Sends a request with room added for what this model is known to spend thinking. */
  const send = async (payload: Record<string, unknown>): Promise<{ res: Response; stop: () => void } | undefined> => {
    const mine = new AbortController();
    request = mine;
    answering = false;
    if (req.signal.aborted) return undefined;
    const extra = provider.reasoningAllowance?.(model) ?? 0;
    const roomy = { ...payload };
    for (const k of LIMITS) if (typeof roomy[k] === "number" && (roomy[k] as number) > 0) roomy[k] = (roomy[k] as number) + extra;
    try {
      return { res: await provider.forward(path, { method: "POST", body: JSON.stringify(roomy), signal: mine.signal }), stop: () => mine.abort() };
    } catch (err) {
      if (mine.signal.aborted) return undefined;
      throw err;
    } finally {
      answering = true;
    }
  };
  // Nobody is left to read it.
  const nobody = () => new Response(null, { status: 499 });

  /**
   * Sends the request and passes the reply back, remembering what the model spent thinking. A model that thinks first
   * can use up the whole limit the client set before its answer begins; when that happens the request is sent once
   * more, now with room, and the client gets that reply in the place of the empty one. `done` is given the reply
   * the client ended up with.
   */
  const answer = async (payload: Record<string, unknown>, done: (raw: string) => void): Promise<Response> => {
    const first = await send(payload);
    if (!first) return nobody();
    if (!first.res.ok || !first.res.body) return first.res;
    const headers = { "Content-Type": first.res.headers.get("Content-Type") ?? "application/json" };
    /** Learns from a finished reply. True when it was all thinking and another try is worth it. */
    const starved = (raw: string, mayRetry: boolean): boolean => {
      const seen = thinkingIn(raw, streamed);
      const empty = seen.thought > 0 && !seen.answered && limited;
      provider.noteReasoning?.(model, seen.thought, empty);
      return empty && mayRetry && !req.signal.aborted;
    };
    const second = async (): Promise<ReadableStream<Uint8Array> | undefined> => {
      const again = await send(payload);
      if (!again || !again.res.ok || !again.res.body) return undefined;
      return relay(again.res.body, (raw) => (starved(raw, false), done(raw)), req.signal, again.stop);
    };
    if (streamed) {
      const tail = holdTail(relay(first.res.body, () => {}, req.signal, first.stop), async (raw) => {
        // A reply nobody received is neither learned from nor read for changes.
        if (req.signal.aborted) return undefined;
        if (starved(raw, true)) {
          const next = await second();
          if (next) return next;
        }
        done(raw);
        return undefined;
      });
      return new Response(tail, { status: first.res.status, headers });
    }
    // One piece of JSON: read it whole, so an empty one can be swapped for a second try before anything is sent.
    const raw = await new Response(relay(first.res.body, () => {}, req.signal, first.stop)).text();
    if (req.signal.aborted) return nobody();
    if (starved(raw, true)) {
      const next = await second();
      if (next) return new Response(next, { status: 200, headers });
      if (req.signal.aborted) return nobody();
    }
    done(raw);
    return new Response(raw, { status: first.res.status, headers });
  };
  return answer;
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
  const model = body.model && body.model !== "loom-scribe" ? body.model : config.chatModel;
  const streamed = body.stream === true;
  const answer = answerer(req, provider, model, "/chat/completions", body as Record<string, unknown>);
  if (!world) return answer({ ...body, model }, () => {});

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

  const payload = { ...body, model, messages: [{ role: "system", content: [...clientSystem, ctx.debug.system].join("\n\n") }, ...passed] };
  if (world.settings.extraction !== "auto") return answer(payload, () => {});

  const userText = turns.findLast((m) => m.role === "user")?.content ?? "";
  const readForChanges = async (raw: string) => {
    try {
      const replyText = replyTextOf(raw, streamed);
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
  return answer(payload, (raw) => void readForChanges(raw));
}

/**
 * Passes a streamed reply on, but keeps back its ending: the piece that carries a finish reason, and everything after
 * it. When the reply is complete `decide` is shown all of it and may hand over another stream to send in its place;
 * the ending held back is then dropped, so the client sees one reply that thought for a while and then answered.
 * With nothing handed over, the ending is sent and the reply closes as it would have.
 */
export function holdTail(
  source: ReadableStream<Uint8Array>,
  decide: (raw: string) => Promise<ReadableStream<Uint8Array> | undefined>,
): ReadableStream<Uint8Array> {
  let reader = source.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let raw = "";
  let pending = "";
  let held = "";
  let swapped = false;
  let gone = false;
  const isEnding = (event: string): boolean => {
    for (const line of event.split(/\r?\n/)) {
      const data = line.startsWith("data:") ? line.slice(5).trim() : "";
      if (data === "[DONE]") return true;
      if (!data) continue;
      try {
        if ((JSON.parse(data) as { choices?: { finish_reason?: string | null }[] }).choices?.[0]?.finish_reason) return true;
      } catch {
        // Not a whole piece of JSON; pass it on as it came.
      }
    }
    return false;
  };
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          // The client hung up while this was waiting: there is nobody to decide for.
          if (gone) return;
          if (swapped) {
            if (done) controller.close();
            else controller.enqueue(value);
            return;
          }
          if (!done) {
            const text = decoder.decode(value, { stream: true });
            raw += text;
            pending += text;
            let out = "";
            let cut: RegExpExecArray | null;
            // Events end at a blank line.
            while ((cut = /\r?\n\r?\n/.exec(pending))) {
              const event = pending.slice(0, cut.index + cut[0].length);
              pending = pending.slice(event.length);
              if (held || isEnding(event)) held += event;
              else out += event;
            }
            if (out) {
              controller.enqueue(encoder.encode(out));
              return;
            }
            continue;
          }
          const next = await decide(raw + decoder.decode());
          if (!next) {
            if (held || pending) controller.enqueue(encoder.encode(held + pending));
            controller.close();
            return;
          }
          swapped = true;
          reader = next.getReader();
        }
      } catch (err) {
        try {
          controller.error(err);
        } catch {
          // Already closed from the other side.
        }
      }
    },
    cancel(reason) {
      gone = true;
      return reader.cancel(reason).catch(() => {});
    },
  });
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

/** A prompt's opening that a model's chat format reserves for the system: the record goes straight after it. */
const SYSTEM_HEADS = [
  /^(?:<\|begin_of_text\|>)?<\|start_header_id\|>system<\|end_header_id\|>\n\n/,
  /^(?:<s>)?<\|im_start\|>system\n/,
  /^(?:<s>)?\[SYSTEM_PROMPT\] ?/,
  /^(?:<bos>)?<start_of_turn>system\n/,
  /^(?:<s>)?<\|system\|>\n/,
];
/** With no system part, the record goes at the head of the first turn, after the opening token if there is one. */
const FIRST_TURN_HEADS = [
  /^(?:<\|begin_of_text\|>)?<\|start_header_id\|>user<\|end_header_id\|>\n\n/,
  /^(?:<s>)?<\|im_start\|>user\n/,
  /^(?:<s>)? ?\[INST\] ?/,
  /^(?:<bos>)?<start_of_turn>user\n/,
  /^(?:<s>|<bos>|<\|begin_of_text\|>)/,
];

/** Puts the world record into a text-completion prompt, where the model's own chat format expects such text. */
export function withRecord(prompt: string, record: string): string {
  for (const head of [...SYSTEM_HEADS, ...FIRST_TURN_HEADS]) {
    const m = head.exec(prompt);
    if (m) return m[0] + record + "\n\n" + prompt.slice(m[0].length);
  }
  return record + "\n\n" + prompt;
}

/** How the common chat formats mark the player's turn: where it starts and where it ends. */
const USER_TURNS: [RegExp, RegExp][] = [
  [/<\|im_start\|>user\n/g, /<\|im_end\|>/],
  [/<\|start_header_id\|>user<\|end_header_id\|>\n\n/g, /<\|eot_id\|>/],
  [/\[INST\]/g, /\[\/INST\]/],
  [/<start_of_turn>user\n/g, /<end_of_turn>/],
  [/<\|user\|>\n/g, /<\|end\|>|<\|assistant\|>/],
  [/### Instruction:\n/g, /\n### Response:/],
];

/** The player's newest turn in a text-completion prompt, when the prompt is in a chat format this knows. Otherwise nothing. */
export function lastUserTurn(prompt: string): string {
  let best = { at: -1, text: "" };
  for (const [start, end] of USER_TURNS) {
    let last: RegExpExecArray | null = null;
    for (let m = start.exec(prompt); m; m = start.exec(prompt)) last = m;
    start.lastIndex = 0;
    if (!last || last.index <= best.at) continue;
    const rest = prompt.slice(last.index + last[0].length);
    const stop = end.exec(rest);
    best = { at: last.index, text: (stop ? rest.slice(0, stop.index) : rest).trim().slice(0, 4000) };
  }
  return best.text;
}

/**
 * OpenAI-compatible text-completion endpoint, for frontends that build the whole prompt themselves. The world record
 * is written into the prompt, the request goes to the model server's own completion route, and the reply is read for
 * changes once it has been passed back.
 */
export async function proxyComplete(req: Request, deps: { db: DB; provider: Provider; config: ProviderConfig }): Promise<Response> {
  const { db, provider, config } = deps;
  const body = (await req.json()) as Record<string, unknown> & { model?: string; prompt?: unknown; stream?: boolean };
  // One prompt, as a string or a list of one. Batches and token lists are passed on as they came.
  const prompt = typeof body.prompt === "string" ? body.prompt : Array.isArray(body.prompt) && body.prompt.length === 1 && typeof body.prompt[0] === "string" ? body.prompt[0] : undefined;
  if (body.prompt === undefined) throw new HttpError(400, "prompt is required");
  const model = body.model && body.model !== "loom-scribe" ? body.model : config.chatModel;
  const answer = answerer(req, provider, model, "/completions", body);
  const world = prompt === undefined ? undefined : pickWorld(db, config, req.headers.get("x-loom-world"));
  if (!world || prompt === undefined) return answer({ ...body, model }, () => {});

  const template = templateOf(world);
  // Who is being talked about is judged from the end of the prompt, where the newest turns are.
  const ctx = assembleContext({
    world,
    template,
    entities: loadEntities(db, world.id),
    history: [{ role: "user", content: prompt.slice(-3000) }],
    corrections: pendingCorrections.get(world.id) ?? [],
  });
  pendingCorrections.delete(world.id);
  const payload = { ...body, model, prompt: withRecord(prompt, ctx.debug.system) };
  if (world.settings.extraction !== "auto") return answer(payload, () => {});

  const userText = lastUserTurn(prompt);
  const readForChanges = async (raw: string) => {
    try {
      const replyText = replyTextOf(raw, body.stream === true);
      if (!replyText.trim()) return;
      const result = await runExtraction({ provider, model: config.extractModel || model, world: getWorld(db, world.id), template, entities: loadEntities(db, world.id), userText, replyText });
      recordEvents(db, world.id, template, result.events);
      if (result.clashes.length > 0) pendingCorrections.set(world.id, result.clashes.map(correctionText));
    } catch (err) {
      console.error("[proxy] could not read the reply for changes:", err instanceof Error ? err.message : err);
    }
  };
  return answer(payload, (raw) => void readForChanges(raw));
}
