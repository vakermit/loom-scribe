import type { ModelInfo } from "../../shared/types.ts";
import { OpenAICompatProvider } from "./openai-compat.ts";
import type { ProviderModule } from "./types.ts";

interface Tag {
  name?: string;
  model?: string;
  capabilities?: string[];
  details?: { family?: string; families?: string[] };
}

interface Running {
  name?: string;
  model?: string;
  context_length?: number;
}

/** The most models asked about one by one for the context they would be served with. */
const MAX_SHOWN = 40;

/**
 * Chat goes through Ollama's OpenAI-compatible endpoint. Its own API is used only to enrich the model list:
 * which models are in memory, which are embedding models, and the context length each is served with.
 *
 * That last one matters more here than elsewhere. Ollama decides the context length itself (from the
 * OLLAMA_CONTEXT_LENGTH setting, a Modelfile's num_ctx, or the memory it finds), and a request through the
 * OpenAI-compatible endpoint cannot ask for another. The world's Context length setting has to match it.
 */
class OllamaProvider extends OpenAICompatProvider {
  override id = "ollama";

  private async native<T>(path: string, body?: unknown): Promise<T | undefined> {
    try {
      const origin = new URL(this.options.baseUrl).origin;
      const res = await this.request(`${origin}${path}`, body === undefined ? { method: "GET" } : { method: "POST", body: JSON.stringify(body) });
      return res.ok ? ((await res.json()) as T) : undefined;
    } catch {
      return undefined;
    }
  }

  override async listModels(): Promise<ModelInfo[]> {
    const tags = await this.native<{ models?: Tag[] }>("/api/tags");
    // An older or stricter server: the standard list still works.
    if (!tags?.models) return super.listModels();
    const running = new Map(((await this.native<{ models?: Running[] }>("/api/ps"))?.models ?? []).map((m) => [m.model ?? m.name ?? "", m]));
    const models = tags.models.map((t) => ({ id: t.model ?? t.name ?? "", tag: t })).filter((m) => m.id);
    const isEmbedding = (t: Tag) => (t.capabilities ? t.capabilities.includes("embedding") && !t.capabilities.includes("completion") : /bert|embed/i.test(`${t.details?.family} ${(t.details?.families ?? []).join(" ")}`));
    // What a model that is not in memory would be served with, where this Ollama says (newer versions do).
    const served = new Map<string, number>();
    await Promise.all(
      models
        .filter((m) => !running.has(m.id) && !isEmbedding(m.tag))
        .slice(0, MAX_SHOWN)
        .map(async (m) => {
          const shown = await this.native<{ serving_context_length?: number }>("/api/show", { model: m.id });
          if (typeof shown?.serving_context_length === "number") served.set(m.id, shown.serving_context_length);
        }),
    );
    return models.map(({ id, tag }) => ({
      id,
      kind: isEmbedding(tag) ? "embedding" : "llm",
      loaded: running.has(id),
      contextLength: running.get(id)?.context_length ?? served.get(id),
    }));
  }
}

export const ollama: ProviderModule = {
  id: "ollama",
  label: "Ollama",
  defaultBaseUrl: "http://localhost:11434/v1",
  create: (options) => new OllamaProvider(options),
};
