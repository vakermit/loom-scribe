import type { ModelInfo } from "../../shared/types.ts";
import { OpenAICompatProvider } from "./openai-compat.ts";
import type { ProviderModule } from "./types.ts";

/**
 * Chat goes through KoboldCpp's OpenAI-compatible endpoint. Its own API is used only to enrich the model list.
 * KoboldCpp serves the one model it was started with, so that model is always loaded, and the context length is the
 * one it was started with (`/api/extra/true_max_context_length`).
 */
class KoboldCppProvider extends OpenAICompatProvider {
  override id = "koboldcpp";

  private async native<T>(path: string): Promise<T | undefined> {
    try {
      const origin = new URL(this.options.baseUrl).origin;
      const res = await this.request(`${origin}${path}`, { method: "GET" });
      return res.ok ? ((await res.json()) as T) : undefined;
    } catch {
      return undefined;
    }
  }

  override async listModels(): Promise<ModelInfo[]> {
    let models: ModelInfo[] = [];
    let failure: unknown;
    try {
      models = await super.listModels();
    } catch (err) {
      failure = err;
    }
    if (models.length === 0) {
      // Its own route names the model as "koboldcpp/<name>".
      const named = (await this.native<{ result?: string }>("/api/v1/model"))?.result;
      if (named && named !== "inactive") models = [{ id: named }];
      else if (failure) throw failure;
    }
    const context = (await this.native<{ value?: number }>("/api/extra/true_max_context_length"))?.value;
    return models.map((m) => ({ ...m, kind: "llm", loaded: true, contextLength: typeof context === "number" && context > 0 ? context : undefined }));
  }
}

export const koboldcpp: ProviderModule = {
  id: "koboldcpp",
  label: "KoboldCpp",
  defaultBaseUrl: "http://localhost:5001/v1",
  create: (options) => new KoboldCppProvider(options),
};
