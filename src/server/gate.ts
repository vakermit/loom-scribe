/**
 * The gate in front of the model server for private worlds. A private world's story is sent to the model with every
 * turn; when that server writes prompts to disk (LM Studio's prompt logging, Ollama's debug log), may pass them to
 * another device (LM Link), or is on another computer, the gate holds the request back and says why. The player can
 * let it through until the private worlds are next locked; what they allowed stays on screen meanwhile.
 */
import { isLocalUrl } from "../launcher.ts";
import type { PrivacyFacts } from "./privacy.ts";
import type { Provider } from "./providers/types.ts";
import { HttpError } from "./util.ts";

/** Why a private world's story should not go to the model server now. Empty when nothing stands in the way. */
export function gateReasons(f: PrivacyFacts): string[] {
  const out: string[] = [];
  if (f.baseUrl && !isLocalUrl(f.baseUrl)) {
    let host = f.baseUrl;
    try {
      host = new URL(f.baseUrl).host;
    } catch {
      // Shown as typed.
    }
    out.push(`The model server is at ${host}, not on this computer.`);
  }
  if (f.provider === "lmstudio" && isLocalUrl(f.baseUrl)) {
    const lm = f.lmStudio;
    const l = lm?.logging;
    if (!l?.found) out.push("LM Studio's logging settings could not be read, so it may be writing prompts to its logs.");
    else {
      if (l.logSensitiveData === true || l.verbose === true) out.push("LM Studio writes prompts to its log files.");
      else if (l.logSensitiveData === null || l.verbose === null) out.push("Some of LM Studio's logging settings could not be read, so it may be writing prompts to its logs.");
      if (l.logIncomingTokens === true) out.push("LM Studio logs each token the model writes.");
    }
    if (lm?.link === "on") out.push("LM Link is on, so the model may run on another device.");
  }
  if (f.ollamaDebug) out.push("OLLAMA_DEBUG is set, so Ollama logs what it is sent.");
  return out;
}

export const GATE_STATUS = 428;

export class Gate {
  private cached: { at: number; reasons: string[] } | undefined;
  /** What the player let through until the next lock. */
  private allowed: string[] = [];
  /** Something from a private world reached the model since the last lock. */
  sent = false;

  constructor(
    private facts: () => Promise<PrivacyFacts>,
    private now: () => number = Date.now,
  ) {}

  /** The reasons as they stand, looked at again at most every ten seconds. */
  async reasons(): Promise<string[]> {
    if (this.cached && this.now() - this.cached.at < 10_000) return this.cached.reasons;
    const reasons = gateReasons(await this.facts());
    this.cached = { at: this.now(), reasons };
    return reasons;
  }

  /** Throws when a reason stands that the player has not let through. */
  async check(): Promise<void> {
    const waiting = (await this.reasons()).filter((r) => !this.allowed.includes(r));
    if (waiting.length > 0)
      throw new HttpError(GATE_STATUS, `Not sent, because this world is private: ${waiting.join(" ")} Fix that (the Models page says how), or allow it until you lock.`);
    this.sent = true;
  }

  /** Lets the present reasons through until the next lock. */
  async allow(): Promise<string[]> {
    this.cached = undefined;
    this.allowed = [...new Set([...this.allowed, ...(await this.reasons())])];
    return this.allowed;
  }

  get allowedNow(): string[] {
    return this.allowed;
  }

  /** At each lock: what was allowed ends, and the facts are read afresh. */
  reset(): void {
    this.allowed = [];
    this.cached = undefined;
    this.sent = false;
  }
}

/** The same model server, with the gate checked before anything is sent to it. */
export function gated(p: Provider, check: () => Promise<void>): Provider {
  return {
    id: p.id,
    listModels: () => p.listModels(),
    chat: async (req, signal) => {
      await check();
      return p.chat(req, signal);
    },
    async *chatStream(req, signal) {
      await check();
      yield* p.chatStream(req, signal);
    },
    ...(p.nextWords
      ? {
          nextWords: async (req: Parameters<NonNullable<Provider["nextWords"]>>[0], signal?: AbortSignal) => {
            await check();
            return p.nextWords!(req, signal);
          },
        }
      : {}),
    ...(p.reasoningAllowance ? { reasoningAllowance: (model: string) => p.reasoningAllowance!(model) } : {}),
    ...(p.noteReasoning ? { noteReasoning: (model: string, tokens: number, starved?: boolean) => p.noteReasoning!(model, tokens, starved) } : {}),
    ...(p.embed
      ? {
          embed: async (model: string, texts: string[], signal?: AbortSignal) => {
            await check();
            return p.embed!(model, texts, signal);
          },
        }
      : {}),
    forward: async (path, init) => {
      await check();
      return p.forward(path, init);
    },
  };
}
