import type { ModelInfo } from "../../shared/types.ts";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
  /** Pictures sent with the text, as data URLs, for a model that reads images. */
  images?: string[];
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  /** Standard OpenAI. */
  top_p?: number;
  /** The next three are not in OpenAI's own API. LM Studio, llama.cpp, KoboldCpp and Ollama's OpenAI route take them. */
  top_k?: number;
  min_p?: number;
  repeat_penalty?: number;
  /** Standard OpenAI. LM Studio was seen to act on both (BENCH.md, "Sampler settings"). */
  presence_penalty?: number;
  frequency_penalty?: number;
  max_tokens?: number;
  /** Up to four strings; generation ends before the first one the model would write. */
  stop?: string[];
  /** OpenAI structured-output request. Providers that reject it get a plain retry. */
  response_format?: unknown;
  /** Standard OpenAI: send back how likely each token was, and the `top_logprobs` likeliest others. */
  logprobs?: boolean;
  top_logprobs?: number;
}

export interface Provider {
  id: string;
  listModels(): Promise<ModelInfo[]>;
  chat(req: ChatRequest, signal?: AbortSignal): Promise<string>;
  chatStream(req: ChatRequest, signal?: AbortSignal): AsyncGenerator<string>;
  /**
   * The words the model would write next, likeliest first, for a request whose last message is the start of a reply.
   * Empty when the server does not say (it sends no log-probabilities) or the model thinks before it answers. Optional.
   */
  nextWords?(req: ChatRequest, signal?: AbortSignal): Promise<{ text: string; logprob: number }[]>;
  /**
   * Extra tokens this model is known to spend thinking before it answers, on top of any `max_tokens` asked for.
   * The provider adds it to requests itself; callers use it to leave room in the context. Optional.
   */
  reasoningAllowance?(model: string): number;
  /**
   * Told what a model was seen to spend thinking, in tokens, by a caller that sent the request itself (the proxy).
   * `starved` says the answer never started, so the allowance must go up even if the count alone would not move it.
   */
  noteReasoning?(model: string, tokens: number, starved?: boolean): void;
  /** One vector per text, from an embedding model. Optional: without it, recall matches words only. */
  embed?(model: string, texts: string[], signal?: AbortSignal): Promise<number[][]>;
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
