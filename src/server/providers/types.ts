import type { ModelInfo } from "../../shared/types.ts";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  max_tokens?: number;
  /** Up to four strings; generation ends before the first one the model would write. */
  stop?: string[];
  /** OpenAI structured-output request. Providers that reject it get a plain retry. */
  response_format?: unknown;
}

export interface Provider {
  id: string;
  listModels(): Promise<ModelInfo[]>;
  chat(req: ChatRequest, signal?: AbortSignal): Promise<string>;
  chatStream(req: ChatRequest, signal?: AbortSignal): AsyncGenerator<string>;
  /** Sends an OpenAI-format request through unchanged, for the proxy endpoint. */
  forward(path: string, init: { method: string; body?: string; signal?: AbortSignal }): Promise<Response>;
}

export interface ProviderOptions {
  baseUrl: string;
  apiKey: string;
}

export interface ProviderModule {
  id: string;
  label: string;
  defaultBaseUrl: string;
  create(options: ProviderOptions): Provider;
}
