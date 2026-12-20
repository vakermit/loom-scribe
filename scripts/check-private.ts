// Scans files headed for the repository for personal details and secrets.
//   bun scripts/check-private.ts --staged   what is about to be committed (used by the pre-commit hook)
//   bun scripts/check-private.ts --all      every tracked or untracked-but-not-ignored file
// Add your own terms, one regular expression per line, to .private-patterns (ignored by git).
import { existsSync, readFileSync } from "node:fs";

const RULES: [string, RegExp][] = [
  ["Windows home path", /[A-Za-z]:[\\/]+Users[\\/]+(?!Public\b|Default\b)[^\\/\s"'<>*]+/],
  ["macOS or Linux home path", /(?:\/Users|\/home)\/(?!Shared\b)[A-Za-z0-9._-]+\//],
  ["email address", /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/],
  ["private key block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["API key or token", /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})\b/],
];

// Placeholder addresses, and package@version strings that only look like email.
const ALLOWED = [/@example\.(com|org|net)$/, /^noreply@/, /@\d/];
const FORBIDDEN_FILES = /(^|\/)(\.env(\.(?!example$)[^/]*)?|data\/.*|.*\.(db|db-wal|db-shm|sqlite)|.*\.loomscribe\.json)$/;
const BINARY = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|zip|pdf|lockb)$/i;

if (existsSync(".private-patterns")) {
  for (const line of readFileSync(".private-patterns", "utf8").split(/\r?\n/)) {
    const term = line.trim();
    if (term && !term.startsWith("#")) RULES.push(["personal term from .private-patterns", new RegExp(term, "i")]);
  }
}

const git = (...args: string[]) => {
  const out = Bun.spawnSync(["git", ...args]);
  if (out.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${out.stderr.toString()}`);
  return out.stdout.toString();
};

const staged = process.argv.includes("--staged");
const files = (staged ? git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z") : git("ls-files", "-co", "--exclude-standard", "-z"))
  .split("\0")
  .filter(Boolean);

const findings: string[] = [];
for (const file of files) {
  if (FORBIDDEN_FILES.test(file)) {
    findings.push(`${file}: local data or secrets file, should not be in the repository`);
    continue;
  }
  if (BINARY.test(file) || file === "bun.lock") continue;
  const text = staged ? git("show", `:${file}`) : readFileSync(file, "utf8");
  text.split(/\r?\n/).forEach((line, i) => {
    for (const [label, pattern] of RULES) {
      const match = pattern.exec(line);
      if (match && !ALLOWED.some((ok) => ok.test(match[0]))) {
        findings.push(`${file}:${i + 1}: ${label}`);
      }
    }
  });
}

if (findings.length > 0) {
  console.error(`Private-info check found ${findings.length} problem${findings.length > 1 ? "s" : ""}:\n`);
  for (const f of findings) console.error(`  ${f}`);
  console.error("\nRemove the detail, or if it is a false alarm adjust ALLOWED in scripts/check-private.ts.");
  process.exit(1);
}
console.log(`Private-info check passed (${files.length} file${files.length === 1 ? "" : "s"}).`);
