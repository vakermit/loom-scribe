import type { ModelInfo } from "../../shared/types.ts";
import { estimateTokens, HttpError } from "../util.ts";
import type { ChatMessage, ChatRequest, Provider, ProviderModule, ProviderOptions } from "./types.ts";

/**
 * Models that reason before they answer spend part of `max_tokens` on the thinking, and a reply budgeted for 500 tokens
 * can come back cut short or empty. What each model was seen to spend is kept here, with headroom, and added to its
 * later requests. Kept per server and model for the life of the process; it is learned again after a restart.
 */
const thinking = new Map<string, number>();
const MAX_ALLOWANCE = 3000;

export class OpenAICompatProvider implements Provider {
  id = "openai-compatible";

  reasoningAllowance(model: string): number {
    return thinking.get(`${this.options.baseUrl}|${model}`) ?? 0;
  }

  /** Remembers what a model spent thinking. Returns true when that raised its allowance. */
  private learn(model: string, tokens: number): boolean {
    const want = Math.min(MAX_ALLOWANCE, Math.ceil(tokens * 1.5) + 100);
    if (tokens <= 0 || want <= this.reasoningAllowance(model)) return false;
    thinking.set(`${this.options.baseUrl}|${model}`, want);
    return true;
  }

  /** The answer never started because the model was still thinking: make sure there is more room next time. */
  private starve(model: string): void {
    thinking.set(`${this.options.baseUrl}|${model}`, Math.min(MAX_ALLOWANCE, Math.max(1000, this.reasoningAllowance(model) * 2)));
  }

  noteReasoning(model: string, tokens: number, starved = false): void {
    const raised = this.learn(model, tokens);
    if (starved && !raised) this.starve(model);
  }

  constructor(protected options: ProviderOptions) {}

  protected url(path: string): string {
    return this.options.baseUrl.replace(/\/+$/, "") + path;
  }

  protected async request(url: string, init: { method: string; body?: string; signal?: AbortSignal }): Promise<Response> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.options.apiKey) headers.Authorization = `Bearer ${this.options.apiKey}`;
    try {
      return await fetch(url, { ...init, headers });
    } catch (err) {
      if (init.signal?.aborted) throw err;
      throw new HttpError(502, `Could not reach the model server at ${this.options.baseUrl}. Is it running?`);
    }
  }

  forward(path: string, init: { method: string; body?: string; signal?: AbortSignal }): Promise<Response> {
    return this.request(this.url(path), init);
  }

  async listModels(): Promise<ModelInfo[]> {
    const res = await this.request(this.url("/models"), { method: "GET" });
    if (!res.ok) throw new HttpError(502, `Model server answered ${res.status} when listing models`);
    const body = (await res.json()) as { data?: { id: string }[] };
    return (body.data ?? []).map((m) => ({ id: m.id }));
  }

  async embed(model: string, texts: string[], signal?: AbortSignal): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += 32) {
      const res = await this.request(this.url("/embeddings"), { method: "POST", body: JSON.stringify({ model, input: texts.slice(i, i + 32) }), signal });
      if (!res.ok) throw new HttpError(502, `Model server answered ${res.status} when asked for embeddings: ${(await res.text()).slice(0, 200)}`);
      const body = (await res.json()) as { data?: { index?: number; embedding: number[] }[] };
      const data = [...(body.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      if (data.length !== Math.min(32, texts.length - i) || data.some((d) => !Array.isArray(d.embedding) || d.embedding.length === 0))
        throw new HttpError(502, `"${model}" did not return embeddings. Is it an embedding model?`);
      out.push(...data.map((d) => d.embedding));
    }
    return out;
  }

  private async post(req: ChatRequest, stream: boolean, signal?: AbortSignal): Promise<Response> {
    const res = await this.request(this.url("/chat/completions"), {
      method: "POST",
      body: JSON.stringify({ ...req, messages: req.messages.map(wire), max_tokens: req.max_tokens === undefined ? undefined : req.max_tokens + this.reasoningAllowance(req.model), stream }),
      signal,
    });
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 400);
      throw new HttpError(502, `Model server answered ${res.status}: ${detail}`);
    }
    return res;
  }

  async chat(req: ChatRequest, signal?: AbortSignal): Promise<string> {
    const first = await this.chatOnce(req, signal);
    // The answer ran into the limit, or never started, because the model was still thinking: ask once more with room.
    if (first.thought === 0 || !(first.cut || !first.content.trim()) || signal?.aborted) return first.content;
    if (!first.raised) this.starve(req.model);
    return (await this.chatOnce(req, signal)).content;
  }

  private async chatOnce(req: ChatRequest, signal?: AbortSignal): Promise<{ content: string; thought: number; cut: boolean; raised: boolean }> {
    const res = await this.post(req, false, signal);
    const body = (await res.json()) as {
      choices?: { finish_reason?: string; message?: { content?: string; reasoning_content?: string; reasoning?: string } }[];
      usage?: { completion_tokens_details?: { reasoning_tokens?: number } };
    };
    const choice = body.choices?.[0];
    let content = choice?.message?.content ?? "";
    let apart = choice?.message?.reasoning_content ?? choice?.message?.reasoning ?? "";
    // Thinking written at the head of the answer is taken off it, finished or not.
    const inline = content.trimStart().match(/^<think>([\s\S]*?)(<\/think>|$)/);
    if (inline) {
      apart += inline[1];
      content = content.trimStart().slice(inline[0].length).trimStart();
    }
    const thought = Math.max(body.usage?.completion_tokens_details?.reasoning_tokens ?? 0, estimateTokens(apart));
    return { content, thought, cut: choice?.finish_reason === "length", raised: this.learn(req.model, thought) };
  }

  async nextWords(req: ChatRequest, signal?: AbortSignal): Promise<{ text: string; logprob: number }[]> {
    // A model that thinks first would spend its one token on the thinking.
    if (this.reasoningAllowance(req.model) > 0) return [];
    try {
      const res = await this.post({ ...req, max_tokens: 1, logprobs: true, top_logprobs: 10 }, false, signal);
      const body = (await res.json()) as { choices?: { logprobs?: { content?: { top_logprobs?: { token?: string; logprob?: number }[] }[] } }[] };
      const top = body.choices?.[0]?.logprobs?.content?.[0]?.top_logprobs ?? [];
      return top.filter((t) => typeof t.token === "string").map((t) => ({ text: t.token!, logprob: t.logprob ?? -99 })).sort((a, b) => b.logprob - a.logprob);
    } catch (err) {
      if (signal?.aborted) throw err;
      return [];
    }
  }

  async *chatStream(req: ChatRequest, signal?: AbortSignal): AsyncGenerator<string> {
    const first = yield* this.streamOnce(req, signal);
    // Nothing but thinking came back: the budget went on it. Now that the model's appetite is known, ask once more.
    if (first.answered > 0 || first.thought === 0 || signal?.aborted) return;
    // The estimate of what it spent can fall short of what it needs: when it did not move the allowance, double it.
    if (!first.raised) this.starve(req.model);
    yield* this.streamOnce(req, signal);
  }

  /**
   * One streamed request. Thinking is never passed on, whether the server sends it apart (`reasoning_content`) or the
   * model writes it at the head of its answer between <think> tags.
   */
  private async *streamOnce(req: ChatRequest, signal?: AbortSignal): AsyncGenerator<string, { answered: number; thought: number; raised: boolean }> {
    const res = await this.post(req, true, signal);
    const decoder = new TextDecoder();
    let buffer = "";
    let thought = "";
    let answered = 0;
    // Inline thinking: held back until it is clear whether the answer opens with <think>, then dropped up to </think>.
    let head = "";
    let headDone = false;
    const OPEN = "<think>";
    const pass = (text: string): string => {
      if (headDone) return text;
      head += text;
      const lead = head.trimStart();
      if (lead.length < OPEN.length && OPEN.startsWith(lead)) return "";
      if (!lead.startsWith(OPEN)) {
        headDone = true;
        return head;
      }
      const end = lead.indexOf("</think>");
      if (end < 0) return "";
      thought += lead.slice(OPEN.length, end);
      headDone = true;
      return lead.slice(end + "</think>".length).trimStart();
    };
    const finish = () => {
      const spent = estimateTokens(thought + (headDone ? "" : head));
      return { answered, thought: spent, raised: this.learn(req.model, spent) };
    };
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") return finish();
        try {
          const delta = (JSON.parse(data) as { choices?: { delta?: { content?: string; reasoning_content?: string; reasoning?: string } }[] }).choices?.[0]?.delta;
          thought += delta?.reasoning_content ?? delta?.reasoning ?? "";
          const text = delta?.content ? pass(delta.content) : "";
          if (text) {
            answered += text.length;
            yield text;
          }
        } catch {
          // A partial or non-JSON keep-alive line; the next chunk completes it or it is noise.
        }
      }
    }
    return finish();
  }
}

export const openaiCompatible: ProviderModule = {
  id: "openai-compatible",
  label: "OpenAI-compatible server",
  defaultBaseUrl: "http://localhost:8080/v1",
  create: (options) => new OpenAICompatProvider(options),
};

/** A message as the OpenAI API takes it: with pictures, its content is a list of parts, the text first. */
export function wire(m: ChatMessage): { role: ChatMessage["role"]; content: string | ({ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } })[] } {
  if (!m.images?.length) return { role: m.role, content: m.content };
  return { role: m.role, content: [{ type: "text", text: m.content }, ...m.images.map((url) => ({ type: "image_url" as const, image_url: { url } }))] };
}
