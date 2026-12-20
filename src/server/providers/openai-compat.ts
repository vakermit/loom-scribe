import type { ModelInfo } from "../../shared/types.ts";
import { HttpError } from "../util.ts";
import type { ChatRequest, Provider, ProviderModule, ProviderOptions } from "./types.ts";

export class OpenAICompatProvider implements Provider {
  id = "openai-compatible";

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

  private async post(req: ChatRequest, stream: boolean, signal?: AbortSignal): Promise<Response> {
    const res = await this.request(this.url("/chat/completions"), {
      method: "POST",
      body: JSON.stringify({ ...req, stream }),
      signal,
    });
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 400);
      throw new HttpError(502, `Model server answered ${res.status}: ${detail}`);
    }
    return res;
  }

  async chat(req: ChatRequest, signal?: AbortSignal): Promise<string> {
    const res = await this.post(req, false, signal);
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return body.choices?.[0]?.message?.content ?? "";
  }

  async *chatStream(req: ChatRequest, signal?: AbortSignal): AsyncGenerator<string> {
    const res = await this.post(req, true, signal);
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") return;
        try {
          const text = (JSON.parse(data) as { choices?: { delta?: { content?: string } }[] }).choices?.[0]?.delta
            ?.content;
          if (text) yield text;
        } catch {
          // A partial or non-JSON keep-alive line; the next chunk completes it or it is noise.
        }
      }
    }
  }
}

export const openaiCompatible: ProviderModule = {
  id: "openai-compatible",
  label: "OpenAI-compatible server",
  defaultBaseUrl: "http://localhost:8080/v1",
  create: (options) => new OpenAICompatProvider(options),
};
