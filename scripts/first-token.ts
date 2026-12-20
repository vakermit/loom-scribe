// Measures how long a player waits for the first word of a reply: bun scripts/first-token.ts [base URL] [runs]
// Needs a running Loom Scribe server with a chat model chosen. It works in a throwaway copy of the sample world.

export {};
const base = (process.argv[2] ?? "http://localhost:4747").replace(/\/$/, "");
const runs = Number(process.argv[3]) || 3;
const json = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}: ${await res.text()}`);
  return res.json() as Promise<any>;
};

const view = await json("POST", "/api/worlds", { sample: true });
// Timing the narrator only: the reading of the reply afterwards is not part of the wait for the first word.
await json("PATCH", `/api/worlds/${view.world.id}`, { settings: { extraction: "off" } });
const times: number[] = [];
try {
  for (let i = 0; i < runs; i++) {
    const started = performance.now();
    const res = await fetch(`${base}/api/sessions/${view.sessions[0].id}/turn`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: ["I look around the kitchen.", "I ask Mara how long she has kept the light.", "I sit down at the table."][i % 3] }),
    });
    if (!res.ok || !res.body) throw new Error(`The turn answered ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let first: number | undefined;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      if (first === undefined && buffer.includes('"type":"token"')) first = performance.now() - started;
      if (buffer.includes('"type":"error"')) throw new Error(buffer.slice(buffer.indexOf('"type":"error"') - 1, buffer.indexOf('"type":"error"') + 200));
    }
    if (first === undefined) throw new Error("No token arrived");
    times.push(first);
    console.log(`run ${i + 1}: first word after ${Math.round(first)} ms`);
  }
} finally {
  await json("DELETE", `/api/worlds/${view.world.id}`);
}
times.sort((a, b) => a - b);
console.log(`median: ${Math.round(times[Math.floor(times.length / 2)]!)} ms over ${times.length} runs`);
