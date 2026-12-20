#!/usr/bin/env bun
import { join } from "node:path";
import { runBench } from "./bench/run.ts";
import { VERSION, createApp } from "./server/app.ts";
import { openDb } from "./server/db.ts";
import { createProvider } from "./server/providers/index.ts";
import { getProviderConfig } from "./server/store.ts";

const root = join(import.meta.dir, "..");
const [command = "serve", ...rest] = process.argv.slice(2);

function flag(name: string): string | undefined {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
}

const dataDir = flag("data") ?? process.env.LOOM_SCRIBE_DATA ?? join(root, "data");
const dbPath = join(dataDir, "loom-scribe.db");

const HELP = `Loom Scribe ${VERSION}

Usage:
  loom-scribe serve [--port 4747] [--data <dir>]
  loom-scribe bench [--model <id>] [--base-url <url>] [--verbose] [--data <dir>]

serve   Start the app at http://localhost:<port>.
bench   Measure how well a model reads story text for changes, using the built-in sample world.
        Uses the model server saved in Settings unless --base-url and --model are given.`;

if (command === "serve") {
  const port = Number(flag("port") ?? process.env.LOOM_SCRIBE_PORT ?? 4747);
  const app = createApp({ db: openDb(dbPath), staticDir: join(root, "dist", "web") });
  // A fault in one request must not end the session: say what happened and keep serving.
  process.on("uncaughtException", (err) => console.error("[loom-scribe] unexpected error, still running:", err));
  process.on("unhandledRejection", (err) => console.error("[loom-scribe] unexpected error, still running:", err));
  // Bound to loopback on purpose: stories stay on this machine.
  Bun.serve({ hostname: "127.0.0.1", port, idleTimeout: 255, fetch: app });
  console.log(`Loom Scribe ${VERSION} is running at http://localhost:${port}`);
  console.log(`Data: ${dataDir}`);
} else if (command === "bench") {
  const saved = getProviderConfig(openDb(dbPath));
  const baseUrl = flag("base-url") ?? saved.baseUrl;
  const model = flag("model") || saved.extractModel || saved.chatModel;
  const provider = createProvider(flag("base-url") ? "openai-compatible" : saved.provider, { baseUrl, apiKey: saved.apiKey });
  const ok = await runBench({ provider, model, verbose: rest.includes("--verbose") });
  process.exit(ok ? 0 : 1);
} else {
  console.log(HELP);
  process.exit(command === "help" || command === "--help" ? 0 : 1);
}
