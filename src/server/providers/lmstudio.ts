import type { ModelInfo } from "../../shared/types.ts";
import { OpenAICompatProvider } from "./openai-compat.ts";
import type { ProviderModule } from "./types.ts";

interface LmsModel {
  id: string;
  type?: string;
  state?: string;
  max_context_length?: number;
  loaded_context_length?: number;
}

/** Chat goes through LM Studio's OpenAI-compatible endpoint. Its own REST API is used only to enrich the model list. */
class LmStudioProvider extends OpenAICompatProvider {
  override id = "lmstudio";

  override async listModels(): Promise<ModelInfo[]> {
    try {
      const origin = new URL(this.options.baseUrl).origin;
      const res = await this.request(`${origin}/api/v0/models`, { method: "GET" });
      if (res.ok) {
        const body = (await res.json()) as { data?: LmsModel[] };
        return (body.data ?? []).map((m) => ({
          id: m.id,
          kind: m.type,
          loaded: m.state === "loaded",
          contextLength: m.loaded_context_length ?? m.max_context_length,
        }));
      }
    } catch {
      // Older or newer LM Studio builds may not serve this route; the standard list still works.
    }
    return super.listModels();
  }
}

export const lmstudio: ProviderModule = {
  id: "lmstudio",
  label: "LM Studio",
  defaultBaseUrl: "http://localhost:1234/v1",
  create: (options) => new LmStudioProvider(options),
};
