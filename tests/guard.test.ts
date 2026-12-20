import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = join(import.meta.dir, "..", "scripts", "check-private.ts");

/** Runs the private-info check in a throwaway git repository holding only the given files. */
async function check(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "loom-guard-"));
  try {
    const init = Bun.spawnSync(["git", "init", "-q"], { cwd: dir });
    expect(init.exitCode).toBe(0);
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    const proc = Bun.spawn([process.execPath, script, "--all"], { cwd: dir, stdout: "pipe", stderr: "pipe" });
    const exitCode = await proc.exited;
    const output = (await new Response(proc.stdout).text()) + (await new Response(proc.stderr).text());
    return { exitCode, output };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("private-info check", () => {
  // Built from pieces so this file itself stays clean.
  const homePath = "C:" + "\\Users\\" + "someone" + "\\notes.txt";
  const email = "person" + "@" + "realdomain.io";
  const token = "sk-" + "A1b2C3d4".repeat(4);
  const clean = "The tide ran on past the rock.\nWrite to the team at help" + "@" + "example.com.\n";

  test("flags a home-directory path, an email address and an API key", async () => {
    const { exitCode, output } = await check({
      "clean.txt": clean,
      "home.txt": `saved under ${homePath}\n`,
      "mail.txt": `ask ${email} about it\n`,
      "key.txt": `const key = "${token}";\n`,
    });
    expect(exitCode).toBe(1);
    expect(output).toContain("home.txt:1: Windows home path");
    expect(output).toContain("mail.txt:1: email address");
    expect(output).toContain("key.txt:1: API key or token");
    expect(output).not.toContain("clean.txt");
    expect(output).toContain("found 3 problems");
  });

  test("passes clean text", async () => {
    const { exitCode, output } = await check({ "clean.txt": clean });
    expect(exitCode).toBe(0);
    expect(output).toContain("Private-info check passed (1 file).");
  });
});
