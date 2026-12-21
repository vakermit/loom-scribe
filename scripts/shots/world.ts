// Sets up a tidy world for the README's pictures on a running Loom Scribe with an empty data folder.
//   bun scripts/shots/world.ts <app url> <chat model id> [embedding model id]
const [url, chatModel, embedModel] = process.argv.slice(2) as [string, string, string?];
const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(url + path, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`);
  return res;
};
const json = async (method: string, path: string, body?: unknown) => (await call(method, path, body)).json() as Promise<any>;
const turn = async (sessionId: string, text: string) => {
  const res = await call("POST", `/api/sessions/${sessionId}/turn`, { text });
  await res.text(); // the event stream, read to its end
  const { messages } = await json("GET", `/api/sessions/${sessionId}`);
  console.log(`\n> ${text}\n${messages.at(-1).content}\n`);
};

await json("PUT", "/api/settings", { provider: "lmstudio", baseUrl: "http://localhost:1234/v1", chatModel, embedModel: embedModel ?? "" });
const view = await json("POST", "/api/worlds", { sample: true });
const worldId = view.world.id;
const sessionId = view.sessions[0].id;
await json("PATCH", `/api/sessions/${sessionId}`, { title: "The night of the lamp" });
await turn(sessionId, "I set my bag down by the stove and ask Mara how long the lamp has been giving trouble.");
const cp = await json("POST", `/api/worlds/${worldId}/checkpoints`, { name: "Before the log" });
await turn(sessionId, "I ask to see the keeper's log, and hold out my hand for it.");
const branch = await json("POST", `/api/checkpoints/${cp.id}/branch`, { name: "Greywick Light: he asks about the boat instead" });
await json("POST", `/api/worlds/${branch.world.id}/branch`, { name: "Greywick Light: and then goes down to the landing" });
console.log("world", worldId, "session", sessionId);

export {};
