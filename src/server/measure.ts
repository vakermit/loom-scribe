/**
 * Measuring a model from the app: the reading benchmark, run in the background, one model at a time. With LM Studio on
 * this computer the model is loaded alone first, as the benchmark's figures assume, and what was loaded before is put
 * back afterwards. The result is kept on this computer and the model lists suggest from it.
 */
import { homeDb } from "./routed.ts";
import { type BenchProgress, type BenchResult, runBench } from "../bench/run.ts";
import { DEFAULT_TRIAL_MINUTES } from "../shared/catalog.ts";
import type { MeasureJob } from "../shared/types.ts";
import type { DB } from "./db.ts";
import { type LmsLike, loadModel, unloadModel } from "./models.ts";
import type { Provider } from "./providers/types.ts";
import { HttpError } from "./util.ts";

/** The context the benchmark's figures were measured with. */
const BENCH_CONTEXT = 8192;

export function getMeasured(db: DB): Record<string, BenchResult> {
  const row = homeDb(db).query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?").get("measured");
  try {
    return row ? (JSON.parse(row.value) as Record<string, BenchResult>) : {};
  } catch {
    return {};
  }
}

export function saveMeasured(db: DB, result: BenchResult): void {
  const all = { ...getMeasured(db), [result.model]: result };
  homeDb(db).query("INSERT INTO settings (key, value) VALUES ('measured', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(all));
}

type Bench = typeof runBench;

export class Measurer {
  job: MeasureJob | null = null;
  private controller: AbortController | null = null;
  /** The run in progress, for tests to wait on. */
  running: Promise<void> | null = null;

  constructor(private bench: Bench = runBench) {}

  start(input: { db: DB; provider: Provider; lms?: LmsLike; model: string; trialMinutes?: number }): MeasureJob {
    if (this.job && (this.job.state === "loading" || this.job.state === "running")) throw new HttpError(409, `Already measuring ${this.job.model}. Stop it first.`);
    if (!input.model) throw new HttpError(400, "Choose a model to measure");
    const trialMinutes = input.trialMinutes ?? DEFAULT_TRIAL_MINUTES;
    this.controller = new AbortController();
    this.job = { model: input.model, state: input.lms ? "loading" : "running", startedAt: new Date().toISOString(), done: 0, total: 0, ms: 0, trial: true, trialMinutes };
    this.running = this.run({ ...input, trialMinutes }, this.job, this.controller.signal);
    return this.job;
  }

  stop(): MeasureJob | null {
    this.controller?.abort();
    return this.job;
  }

  private async run(input: { db: DB; provider: Provider; lms?: LmsLike; model: string; trialMinutes: number }, job: MeasureJob, signal: AbortSignal): Promise<void> {
    const { lms, model } = input;
    const before = lms ? await lms.loaded().catch(() => []) : [];
    const keyOf = (m: { key: string; modelKey?: string }) => m.modelKey || m.key;
    try {
      if (lms) {
        // Alone on the card, as the figures in BENCH.md were measured.
        await loadModel(lms, { id: model, contextLength: BENCH_CONTEXT, unload: before.map(keyOf) });
        if (signal.aborted) {
          job.state = "cancelled";
          return;
        }
        job.state = "running";
      }
      const result = await this.bench({
        provider: input.provider,
        model,
        trialMinutes: input.trialMinutes,
        signal,
        log: () => {},
        onProgress: (p: BenchProgress) => Object.assign(job, p),
      });
      if (result && (result.read > 0 || result.stopped === "slow")) {
        saveMeasured(input.db, result);
        job.result = result;
      }
      job.state = result?.stopped === "cancelled" ? "cancelled" : "done";
    } catch (err) {
      job.state = "failed";
      job.error = err instanceof Error ? err.message : String(err);
    } finally {
      job.finishedAt = new Date().toISOString();
      if (lms) {
        // Put things back as they were: the measured model out, the models it displaced in, at their own context.
        const wasLoaded = before.some((m) => keyOf(m) === model || m.key === model);
        if (!wasLoaded) await unloadModel(lms, model).catch(() => {});
        for (const m of before) if (keyOf(m) !== model) await lms.load(keyOf(m), m.contextLength).catch(() => {});
      }
    }
  }
}
