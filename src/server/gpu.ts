/**
 * How much graphics memory this machine has, to say which models fit. Read once from the driver's own tool: NVIDIA's
 * nvidia-smi, or on a Mac the unified memory, of which macOS lets the graphics side use about two thirds (three
 * quarters above 36 GB). Anything else is unknown, and the author can say in Settings.
 */
import { run, type Run } from "../launcher.ts";

export interface Gpu {
  name: string;
  /** Usable graphics memory, in GB of 1024³ bytes. */
  memoryGb: number;
}

/** nvidia-smi's CSV, one card per line: the card with the most memory, as a model goes on one card. */
export function parseNvidiaSmi(out: string): Gpu | undefined {
  let best: Gpu | undefined;
  for (const line of out.split(/\r?\n/)) {
    const m = /^\s*(.+?)\s*,\s*(\d+)\s*$/.exec(line);
    if (!m) continue;
    const gpu = { name: m[1]!, memoryGb: Math.round((Number(m[2]) / 1024) * 10) / 10 };
    if (!best || gpu.memoryGb > best.memoryGb) best = gpu;
  }
  return best;
}

/** A Mac's memory in bytes, from sysctl, as the share the graphics side may use. */
export function macGpu(bytes: number): Gpu | undefined {
  if (!Number.isFinite(bytes) || bytes <= 0) return undefined;
  const total = bytes / 1024 ** 3;
  return { name: `Apple unified memory (${Math.round(total)} GB)`, memoryGb: Math.round(total * (total > 36 ? 0.75 : 0.66) * 10) / 10 };
}

export async function detectGpu(exec: Run = run, platform = process.platform): Promise<Gpu | undefined> {
  if (platform === "darwin") {
    const { code, out } = await exec(["sysctl", "-n", "hw.memsize"]);
    return code === 0 ? macGpu(Number(out.trim())) : undefined;
  }
  const { code, out } = await exec(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]);
  return code === 0 ? parseNvidiaSmi(out) : undefined;
}
