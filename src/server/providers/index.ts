import { HttpError } from "../util.ts";
import { koboldcpp } from "./koboldcpp.ts";
import { lmstudio } from "./lmstudio.ts";
import { ollama } from "./ollama.ts";
import { openaiCompatible } from "./openai-compat.ts";
import type { Provider, ProviderModule, ProviderOptions } from "./types.ts";

const modules = new Map<string, ProviderModule>();

/**
 * Add a backend. A module is one file exporting a ProviderModule; see lmstudio.ts for the smallest example.
 * Returns a function that takes it away again.
 */
export function registerProvider(module: ProviderModule): () => void {
  modules.set(module.id, module);
  return () => {
    if (modules.get(module.id) === module) modules.delete(module.id);
  };
}

registerProvider(lmstudio);
registerProvider(ollama);
registerProvider(koboldcpp);
registerProvider(openaiCompatible);

export function listProviders(): { id: string; label: string; defaultBaseUrl: string }[] {
  return [...modules.values()].map(({ id, label, defaultBaseUrl }) => ({ id, label, defaultBaseUrl }));
}

export function createProvider(id: string, options: ProviderOptions): Provider {
  const module = modules.get(id);
  if (!module) throw new HttpError(400, `Unknown provider: ${id}`);
  return module.create(options);
}
