import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

describe("command line", () => {
  test("bench with no model chosen exits non-zero and says how to choose one", async () => {
    const data = mkdtempSync(join(tmpdir(), "loom-cli-"));
    try {
      const env = { ...process.env };
      delete env.LOOM_SCRIBE_DATA;
      // Pointed at a closed port, so reaching the message cannot depend on a model server.
      const proc = Bun.spawn([process.execPath, join(root, "src", "cli.ts"), "bench", "--data", data, "--base-url", "http://127.0.0.1:9/v1"], { cwd: root, env, stdout: "pipe", stderr: "pipe" });
      const exitCode = await proc.exited;
      const out = (await new Response(proc.stdout).text()) + (await new Response(proc.stderr).text());
      expect(exitCode).not.toBe(0);
      expect(out).toContain("No model chosen. Pick one in Settings, or pass --model <id>.");
      expect(out).not.toContain("Reading ");
    } finally {
      rmSync(data, { recursive: true, force: true });
    }
  });
});
