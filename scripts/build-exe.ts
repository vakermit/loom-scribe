/**
 * Builds Loom Scribe as one program file with the web UI inside it, so it runs on a machine that has no Bun:
 *
 *   bun run build:exe                      for the machine you are on
 *   bun run build:exe --target bun-linux-x64   for another (Bun fetches that platform's runtime the first time)
 *
 * The file is written to dist/. It keeps its worlds in a "data" folder beside itself unless told otherwise.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { typeOf } from "../src/embedded.ts";

const root = join(import.meta.dir, "..");
const web = join(root, "dist", "web");
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const target = arg("target");
const run = (cmd: string[]) => {
  const done = Bun.spawnSync(cmd, { cwd: root, stdio: ["ignore", "inherit", "inherit"] });
  if (done.exitCode !== 0) process.exit(done.exitCode ?? 1);
};

run(["bunx", "--bun", "vite", "build"]);

const files: Record<string, { type: string; base64: string }> = {};
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else files[relative(web, path).replaceAll("\\", "/")] = { type: typeOf(name), base64: readFileSync(path).toString("base64") };
  }
};
walk(web);
if (!files["index.html"]) throw new Error("The web UI did not build: dist/web/index.html is missing.");

// The UI goes in as data, and the program proper is only started once it is in place.
const build = join(root, "dist", "exe");
mkdirSync(build, { recursive: true });
const entry = join(build, "entry.ts");
writeFileSync(
  entry,
  `import { setEmbedded } from "../../src/embedded.ts";\nsetEmbedded(${JSON.stringify(files)});\nawait import("../../src/cli.ts");\n`,
);

const windows = target ? target.includes("windows") : process.platform === "win32";
const out = join(root, "dist", `loom-scribe${target ? `-${target.replace(/^bun-/, "")}` : ""}${windows ? ".exe" : ""}`);
run(["bun", "build", "--compile", "--minify", ...(target ? ["--target", target] : []), entry, "--outfile", out]);
const size = (statSync(out).size / 1024 / 1024).toFixed(0);
console.log(`\nBuilt ${relative(root, out)} (${size} MB), with ${Object.keys(files).length} UI files inside.`);
