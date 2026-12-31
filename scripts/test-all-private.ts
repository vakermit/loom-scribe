/**
 * Runs the whole test suite with every world made private (LOOM_TEST_ALL_PRIVATE), to find what a private world breaks
 * or leaks. A few tests are expected to fail there, because they ask for what a private world refuses by design; each is
 * listed below with its reason. Any other failure, or a listed test that now passes, fails this run.
 */
const REFUSED: Record<string, string> = {
  "plain export": "a private world is exported only sealed",
  proxy: "the /v1 proxy does not add a private world's record, so its story never goes to another program",
  bin: "deleting a private world removes it at once; there is no bin holding it",
  card: "a private world's characters are not exported as cards",
  template: "a private world's template is not exported",
};
const EXPECTED: [string, keyof typeof REFUSED][] = [
  ["world editing > a world survives export and import intact", "plain export"],
  ["proxy endpoint > world state is added to another frontend's request and its reply is read for changes", "proxy"],
  ["proxy endpoint, the shapes real clients send > content sent as parts is read as text here and passed on untouched", "proxy"],
  ["proxy endpoint, the shapes real clients send > a developer message counts as a system message; tool traffic is passed on and not read as chat", "proxy"],
  ["proxy endpoint, the shapes real clients send > thinking written into a proxied reply is not read as story", "proxy"],
  ["proxy endpoint, more > the x-loom-world header picks a world by name, ignoring case", "proxy"],
  ["bundles > the same bundle can be imported twice, giving two equal copies", "plain export"],
  ["the bin for deleted worlds > a deleted world leaves every list and keeps everything in it", "bin"],
  ["the bin for deleted worlds > put back, it is as it was", "bin"],
  ["where a branch came from > it survives loading a checkpoint and editing settings, and is not carried by an exported file", "plain export"],
  ["a character as a card > only characters have cards", "card"],
  ["the card file > with no picture it is JSON, named after the character", "card"],
  ["the card file > with a PNG picture the card rides inside it, and reads back", "card"],
  ["POST /v1/completions > the record is written into the prompt, the reply comes back unchanged, and it is read for changes", "proxy"],
  ["POST /v1/completions > a streamed reply is passed on as it came and read from its text pieces", "proxy"],
  ["POST /v1/completions > with no world, or a prompt that is not one string, the request is passed through as it came", "proxy"],
  ["moving a session's text between worlds > export is a download that import turns into a new session", "plain export"],
  ["moving a session's text between worlds > a world named in another alphabet still downloads", "plain export"],
  ["the player's own notes > travel with an exported session and an exported world", "plain export"],
  ["starting a session from an opening > openings travel with an exported world, and a file's odd ones are dropped on the way in", "plain export"],
  ["pinning an entry > saving the settings form does not undo a pin, and an exported world keeps its pins", "plain export"],
  ["characters' pictures > pictures go with a downloaded world and a branch, and stay out of checkpoints", "plain export"],
  ["sampler settings > the settings travel with an exported world", "plain export"],
  ["a world's setup as a template file > it carries the kinds of entry, the style and the settings, and nothing of the story", "template"],
  ["a world's setup as a template file > a new world made from it is set up the same and starts empty", "template"],
  ["a world's setup as a template file > without a name the new world takes the template's", "template"],
  ["a world's setup as a template file > what the file should not carry is dropped, and what is not a template is refused", "template"],
  ["links and established facts in a world's own types > a renamed type keeps linking to itself, and links survive an export", "plain export"],
  ["a world's own entity types > types travel with an exported world, a checkpoint and a branch; a broken one in a file is left out", "plain export"],
];

const run = Bun.spawn(["bun", "test"], { env: { ...process.env, LOOM_TEST_ALL_PRIVATE: "1" }, stdout: "pipe", stderr: "pipe" });
const [out, err] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()]);
await run.exited;
const failed = new Set(
  (out + err)
    .split(/\r?\n/)
    .filter((l) => l.startsWith("(fail) "))
    .map((l) => l.slice(7).replace(/ \[[\d.]+m?s\]$/, "")),
);
const expected = new Map(EXPECTED);
const surprises = [...failed].filter((name) => !expected.has(name));
const nowPassing = [...expected.keys()].filter((name) => !failed.has(name));
const totals = (out + err).match(/^\s*\d+ (pass|skip|fail)$/gm)?.map((s) => s.trim()).join(", ") ?? "";
console.log(`Every world private: ${totals}.`);
for (const [kind, why] of Object.entries(REFUSED)) {
  const n = EXPECTED.filter(([, k]) => k === kind).length;
  console.log(`  ${n} refused as designed (${kind}): ${why}.`);
}
if (surprises.length) console.log(`\nFailing, and not a refusal by design:\n${surprises.map((s) => `  ${s}`).join("\n")}`);
if (nowPassing.length) console.log(`\nListed as refused, but passing now (take them off the list):\n${nowPassing.map((s) => `  ${s}`).join("\n")}`);
process.exit(surprises.length || nowPassing.length ? 1 : 0);

export {};
