/**
 * The canary run: a real Loom Scribe server in a scratch folder, a private world played for a few turns with a word
 * that appears nowhere else, a backup, a search, a sealed export, a lock and a stop. Then every file the server left
 * in its folder, its log included, is searched for that word and for the world's name. Neither may be found.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, openSync, closeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CANARY = "Quillowbranch";
const SKIP = !!process.env.LOOM_TEST_ALL_PRIVATE;

/** Every file under a folder, with its path. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(join(dir, e.name)) : [join(dir, e.name)]));
}

/** A stand-in model server on this computer, whose replies carry the canary. */
function fakeModel() {
  const narration = `The ${CANARY} lamp burned low while Mara counted the hours.`;
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname.endsWith("/models")) return Response.json({ data: [{ id: "canary-model" }] });
      const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
      if (url.pathname.endsWith("/embeddings")) {
        const inputs = Array.isArray(body.input) ? body.input : [body.input];
        return Response.json({ data: inputs.map((_: unknown, index: number) => ({ index, embedding: [0.1, 0.2, 0.3] })) });
      }
      if (body.stream) {
        const chunk = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
        return new Response(chunk(narration) + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
      }
      return Response.json({ choices: [{ message: { role: "assistant", content: narration } }] });
    },
  });
}

describe.skipIf(SKIP)("the canary run", () => {
  test(
    "nothing of a private world is left readable in the data folder, its backups or its log",
    async () => {
      const root = mkdtempSync(join(tmpdir(), "loom-canary-"));
      const data = join(root, "data");
      const home = join(root, "home");
      mkdirSync(join(home, ".lmstudio", ".internal"), { recursive: true });
      writeFileSync(join(home, ".lmstudio", ".internal", "http-server-config.json"), JSON.stringify({ logSensitiveData: false, verbose: false, logIncomingTokens: false }));
      mkdirSync(data, { recursive: true });
      const model = fakeModel();
      const port = 40000 + Math.floor(Math.random() * 20000);
      const logPath = join(data, "loom-scribe.log");
      const log = openSync(logPath, "a");
      const server = Bun.spawn(["bun", join(import.meta.dir, "..", "src", "cli.ts"), "serve"], {
        env: { ...process.env, LOOM_SCRIBE_DATA: data, LOOM_SCRIBE_PORT: String(port), HOME: home, USERPROFILE: home, LOOM_TEST_ALL_PRIVATE: "" },
        stdout: log,
        stderr: log,
        stdin: "ignore",
      });
      const base = `http://127.0.0.1:${port}`;
      let unlock = "";
      const call = async (method: string, path: string, body?: unknown) => {
        const res = await fetch(base + path, {
          method,
          headers: { "Content-Type": "application/json", Origin: base, ...(unlock ? { "x-loom-unlock": unlock } : {}) },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        return res;
      };
      const json = async (method: string, path: string, body?: unknown) => {
        const res = await call(method, path, body);
        if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${await res.text()}`);
        return res.json();
      };
      try {
        for (let i = 0; i < 100; i++) {
          if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
          await Bun.sleep(100);
        }
        await json("PUT", "/api/settings", { provider: "openai-compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, chatModel: "canary-model" });
        const view = await json("POST", "/api/worlds", { sample: true });
        const worldId = view.world.id as string;
        const sessionId = view.sessions[0].id as string;
        unlock = (await json("POST", "/api/shelf/setup", { password: "lantern harbour midnight" })).token;
        await json("POST", `/api/worlds/${worldId}/private`, {});
        for (const text of [`I lift the ${CANARY} lamp.`, `I ask Mara about the ${CANARY} key.`]) {
          const res = await call("POST", `/api/sessions/${sessionId}/turn`, { text });
          expect(res.status).toBe(200);
          await res.text();
        }
        await json("GET", `/api/worlds/${worldId}/search?q=${CANARY}`);
        await json("POST", "/api/backups", {});
        const sealed = await call("POST", `/api/worlds/${worldId}/export-sealed`, { password: "a file password here" });
        expect(sealed.status).toBe(200);
        writeFileSync(join(data, "exported.loomx"), new Uint8Array(await sealed.arrayBuffer()));
        // Something the server must refuse, so its log has an error from inside the world.
        expect((await call("GET", `/api/worlds/${worldId}/export`)).status).toBe(409);
        await json("POST", "/api/shelf/lock", {});
      } finally {
        server.kill();
        await server.exited;
        closeSync(log);
        model.stop(true);
      }

      const files = filesUnder(data);
      expect(files.some((f) => f.endsWith(".loomw"))).toBe(true);
      expect(files.some((f) => /backups/.test(f) && f.endsWith(".db"))).toBe(true);
      expect(statSync(logPath).size).toBeGreaterThan(0);
      const found: string[] = [];
      for (const file of files) {
        const bytes = readFileSync(file);
        for (const word of [CANARY, "Greywick", "Mara Venn"]) {
          if (bytes.includes(Buffer.from(word, "utf8")) || bytes.includes(Buffer.from(word, "utf16le"))) found.push(`${word} in ${file.slice(data.length)}`);
        }
      }
      expect(found).toEqual([]);
      setTimeout(() => rmSync(root, { recursive: true, force: true }), 2000).unref();
    },
    60_000,
  );
});
