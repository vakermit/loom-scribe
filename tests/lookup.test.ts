import { describe, expect, test } from "bun:test";
import { testApp } from "./helpers.ts";
import { clipSentences, fandomHost, lookUp, plainText, readFandomPage, type Fetch } from "../src/server/lookup.ts";

/** A pretend internet: each request answered by the first rule whose test matches its address. */
function fakeNet(rules: [(u: URL) => boolean, unknown][]): { fetch: Fetch; asked: URL[] } {
  const asked: URL[] = [];
  const fetch: Fetch = async (url) => {
    const u = new URL(url);
    asked.push(u);
    const rule = rules.find(([test]) => test(u));
    if (!rule) return new Response("{}", { status: 200 });
    return rule[1] === 404 ? new Response("", { status: 404 }) : Response.json(rule[1]);
  };
  return { fetch, asked };
}

const wiki = (pages: unknown[]) => ({ query: { pages } });
const isWiki = (term: string) => (u: URL) => u.host === "en.wikipedia.org" && u.searchParams.get("gsrsearch") === term;

const STRAY = wiki([
  {
    index: 1,
    title: "Stray Kids",
    description: "South Korean boy band",
    extract: "Stray Kids is a South Korean boy band. The band has eight members: Bang Chan, Lee Know, Changbin, Hyunjin, Han, Felix, Seungmin, and I.N.\nA second paragraph about their records.",
  },
  { index: 2, title: "Stray Kids discography", description: "", extract: "The discography of Stray Kids." },
]);
const HOGWARTS = wiki([
  { index: 2, title: "Hogwarts Legacy", description: "2023 video game", extract: "Hogwarts Legacy is a video game." },
  { index: 1, title: "Hogwarts", description: "Fictional school in Harry Potter", extract: "Hogwarts School of Witchcraft and Wizardry is a fictional boarding school of magic." },
]);
const FANDOM_PAGE = {
  parse: {
    title: "Hogwarts School of Witchcraft and Wizardry",
    text: `<table class="notice"><tr><td><p>At least some content in this article is from a game, so spoilers are present here.</p></td></tr></table>
<aside class="portable-infobox"><h3 class="pi-data-label pi-secondary-font">Location</h3>
<div class="pi-data-value pi-font">Scottish Highlands<sup id="r1" class="reference"><a href="#n1">&#91;1&#93;</a></sup></div>
<h3 class="pi-data-label pi-secondary-font">Houses</h3>
<div class="pi-data-value pi-font"><ul><li>Gryffindor</li><li>Hufflepuff</li><li>Ravenclaw</li><li>Slytherin</li></ul></div></aside>
<p><b>Hogwarts</b> was the British wizarding school located in the Scottish Highlands&#91;6&#93;, founded in the 10th century&#160;by four wizards.</p>`,
  },
};

describe("fandomHost", () => {
  test("takes a name, a host or a link", () => {
    expect(fandomHost("harrypotter")).toBe("harrypotter.fandom.com");
    expect(fandomHost(" HarryPotter.fandom.com ")).toBe("harrypotter.fandom.com");
    expect(fandomHost("https://harrypotter.fandom.com/wiki/Hogwarts")).toBe("harrypotter.fandom.com");
  });

  test("refuses anything that is not a Fandom wiki", () => {
    expect(fandomHost("")).toBeNull();
    expect(fandomHost("example.com")).toBeNull();
    expect(fandomHost("http://127.0.0.1:4747")).toBeNull();
    expect(fandomHost("evil.com/x.fandom.com")).toBeNull();
  });
});

describe("reading pages", () => {
  test("plain text from HTML", () => {
    expect(plainText("<b>Tom</b> &amp; Mara&#160;met&#91;1&#93; [2] at &quot;the&quot;  light")).toBe('Tom & Mara met at "the" light');
  });

  test("clips at the end of a sentence", () => {
    const text = "One short sentence here. Another sentence follows it. And a third that runs on and on.";
    expect(clipSentences(text, 60)).toBe("One short sentence here. Another sentence follows it.");
    expect(clipSentences("short", 60)).toBe("short");
  });

  test("a Fandom page gives its text and infobox, not its notices", () => {
    const text = readFandomPage(FANDOM_PAGE.parse.text);
    expect(text).toContain("Hogwarts was the British wizarding school located in the Scottish Highlands, founded in the 10th century by four wizards.");
    expect(text).toContain("Location: Scottish Highlands");
    expect(text).toContain("Houses: Gryffindor; Hufflepuff; Ravenclaw; Slytherin");
    expect(text).not.toContain("spoilers");
    expect(text).not.toContain("[1]");
  });
});

describe("lookUp", () => {
  test("finds Wikipedia pages, best first, and ticks the one named", async () => {
    const net = fakeNet([[isWiki("Hogwarts"), HOGWARTS]]);
    const { sources, notes } = await lookUp({ terms: ["Hogwarts"], fetch: net.fetch });
    expect(sources.map((s) => [s.title, s.use, s.real])).toEqual([
      ["Hogwarts", true, false],
      ["Hogwarts Legacy", false, false],
    ]);
    expect(sources[0]!.url).toBe("https://en.wikipedia.org/wiki/Hogwarts");
    expect(sources[0]!.site).toBe("Wikipedia");
    expect(notes).toEqual([]);
    expect(net.asked[0]!.searchParams.get("clcategories")).toBe("Category:Living people");
  });

  test("real people get Wikipedia's first paragraph only, and no fan wiki", async () => {
    const net = fakeNet([
      [isWiki("Stray Kids"), STRAY],
      [isWiki("Hogwarts"), HOGWARTS],
      [(u) => u.host === "harrypotter.fandom.com" && u.searchParams.get("list") === "search", { query: { search: [{ title: "Hogwarts School of Witchcraft and Wizardry" }] } }],
      [(u) => u.host === "harrypotter.fandom.com" && u.searchParams.get("action") === "parse", FANDOM_PAGE],
    ]);
    const { sources, notes } = await lookUp({ terms: ["Stray Kids", "Hogwarts"], fandom: "harrypotter", fetch: net.fetch });
    const band = sources.find((s) => s.title === "Stray Kids")!;
    expect(band.real).toBe(true);
    expect(band.use).toBe(true);
    expect(band.text).toContain("Bang Chan");
    expect(band.text).not.toContain("second paragraph");
    expect(notes).toEqual(["Stray Kids: Wikipedia has them as real people, so only Wikipedia was used for them."]);
    // The fan wiki was asked about Hogwarts and never about the band.
    const fanAsked = net.asked.filter((u) => u.host === "harrypotter.fandom.com");
    expect(fanAsked.some((u) => u.searchParams.get("srsearch") === "Stray Kids")).toBe(false);
    const school = sources.find((s) => s.site === "harrypotter wiki")!;
    expect(school.title).toBe("Hogwarts School of Witchcraft and Wizardry");
    expect(school.url).toBe("https://harrypotter.fandom.com/wiki/Hogwarts_School_of_Witchcraft_and_Wizardry");
    expect(school.use).toBe(true);
    expect(school.text).toContain("Houses: Gryffindor");
  });

  test("a wiki that is not there, a bad wiki name and an empty list are plain errors", async () => {
    const net = fakeNet([
      [isWiki("Hogwarts"), HOGWARTS],
      [(u) => u.host === "nosuchwiki.fandom.com", 404],
    ]);
    await expect(lookUp({ terms: ["Hogwarts"], fandom: "nosuchwiki", fetch: net.fetch })).rejects.toThrow("There is no Fandom wiki at nosuchwiki.fandom.com");
    await expect(lookUp({ terms: ["Hogwarts"], fandom: "example.com", fetch: net.fetch })).rejects.toThrow("is not a Fandom wiki");
    await expect(lookUp({ terms: [" ", ""], fetch: net.fetch })).rejects.toThrow("Name something to look up");
  });

  test("an unreachable site says so", async () => {
    const offline: Fetch = async () => {
      throw new TypeError("fetch failed");
    };
    await expect(lookUp({ terms: ["Hogwarts"], fetch: offline })).rejects.toThrow("Could not reach en.wikipedia.org. Is this computer online?");
  });

  test("the same page found for two names is listed once, and at most six names are asked", async () => {
    const net = fakeNet([[(u) => u.host === "en.wikipedia.org", HOGWARTS]]);
    const { sources } = await lookUp({ terms: ["Hogwarts", "hogwarts", "Hogwarts school", "a", "b", "c", "d", "e", "f"], fetch: net.fetch });
    expect(sources.length).toBe(2);
    expect(net.asked.length).toBe(6);
  });
});

// ---------- in the builder ----------


const NET: [(u: URL) => boolean, unknown][] = [
  [isWiki("Stray Kids"), STRAY],
  [isWiki("Hogwarts"), HOGWARTS],
];

const READ = {
  facts: [{ fact: "Stray Kids go to Hogwarts.", quote: "Stray Kids going to Hogwarts" }],
  names: [
    { name: "Stray Kids", kind: "other", quote: "Stray Kids" },
    { name: "Hogwarts", kind: "location", quote: "Hogwarts" },
  ],
  questions: [{ question: "Which house?", options: ["Gryffindor", "Hufflepuff"] }],
};

const PLAN = {
  title: "Stray Kids at Hogwarts",
  premise: "The band arrive at Hogwarts for their first year.",
  truth: "Someone has hexed the Sorting Hat.",
  player: "Arden",
  time_of_day: "evening",
  characters: [
    { name: "Arden", role: "A first-year; the player." },
    { name: "Bang Chan", role: "The band's leader, sorted first." },
    { name: "Professor Quill", role: "A new teacher." },
  ],
  locations: [{ name: "Hogwarts", role: "The school." }],
  items: [],
  threads: [{ name: "The hexed hat", role: "Who hexed it.", status: "active" }],
  lore: [],
};

async function lookupApp() {
  const net = fakeNet(NET);
  const t = testApp({ fetch: net.fetch });
  await t.json("PUT", "/api/settings", { chatModel: "test-model" });
  t.provider.builder.sketch.push(READ);
  const draft = await t.json("POST", "/api/builder", { sketch: "I would like to roleplay the Stray Kids going to Hogwarts. I play Arden." });
  return { ...t, net, draft };
}

describe("looking things up in the builder", () => {
  test("is off until turned on in Settings, and then nothing is asked", async () => {
    const t = await lookupApp();
    expect((await t.json("GET", "/api/settings")).lookup).toBe(false);
    const res = await t.call("POST", `/api/builder/${t.draft.id}/lookup`, { terms: ["Hogwarts"] });
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error).toContain("Turn it on in Settings");
    expect(t.net.asked).toEqual([]);
  });

  test("finds pages, keeps ticks across lookups, and shows only ticked pages to the model", async () => {
    const t = await lookupApp();
    await t.json("PUT", "/api/settings", { lookup: true });
    let draft = await t.json("POST", `/api/builder/${t.draft.id}/lookup`, { terms: ["Stray Kids"] });
    expect(draft.sources.map((s: any) => [s.title, s.use])).toEqual([
      ["Stray Kids", true],
      ["Stray Kids discography", false],
    ]);
    const disco = draft.sources[1].id;
    draft = await t.json("PUT", `/api/builder/${draft.id}`, { sources: { [disco]: true } });
    draft = await t.json("POST", `/api/builder/${draft.id}/lookup`, { terms: ["Hogwarts", "Stray Kids"] });
    expect(draft.sources.map((s: any) => [s.title, s.use])).toEqual([
      ["Stray Kids", true],
      ["Stray Kids discography", true],
      ["Hogwarts", true],
      ["Hogwarts Legacy", false],
    ]);
    // Clearing keeps only what is ticked.
    draft = await t.json("DELETE", `/api/builder/${draft.id}/sources`);
    expect(draft.sources.map((s: any) => s.title)).toEqual(["Stray Kids", "Stray Kids discography", "Hogwarts"]);

    t.provider.builder.outline.push(PLAN);
    draft = await t.json("POST", `/api/builder/${draft.id}/outline`, {});
    const asked = JSON.stringify(t.provider.chatCalls.at(-1)!.messages);
    expect(asked).toContain("Reference pages the author chose");
    expect(asked).toContain("Bang Chan, Lee Know");
    expect(asked).toContain("fictional versions of their public selves");
    expect(asked).not.toContain("Hogwarts Legacy is a video game");

    // Where each name came from: the sketch, a ticked page, or the model.
    const origin = (name: string) => draft.pieces.find((p: any) => p.name === name).origin;
    expect(origin("Arden")).toBe("sketch");
    expect(origin("Hogwarts")).toBe("sketch");
    expect(origin("Bang Chan")).toBe("lookup");
    expect(origin("Professor Quill")).toBe("invented");

    // Woven in, the pages are credited in the new session's notes.
    const woven = await t.json("POST", `/api/builder/${draft.id}/weave`, {});
    const session = woven.sessions.find((s: any) => s.id === woven.sessionId);
    expect(session.notes).toContain("Built with help from these pages (CC BY-SA):");
    expect(session.notes).toContain("- Stray Kids, Wikipedia: https://en.wikipedia.org/wiki/Stray_Kids");
    expect(session.notes).not.toContain("Hogwarts_Legacy");
  });

  test("a draft with nothing ticked tells the model nothing about pages", async () => {
    const t = await lookupApp();
    await t.json("PUT", "/api/settings", { lookup: true });
    let draft = await t.json("POST", `/api/builder/${t.draft.id}/lookup`, { terms: ["Hogwarts"] });
    draft = await t.json("PUT", `/api/builder/${draft.id}`, { sources: Object.fromEntries(draft.sources.map((s: any) => [s.id, false])) });
    t.provider.builder.outline.push(PLAN);
    draft = await t.json("POST", `/api/builder/${draft.id}/outline`, {});
    expect(JSON.stringify(t.provider.chatCalls.at(-1)!.messages)).not.toContain("Reference pages");
    expect(draft.pieces.find((p: any) => p.name === "Bang Chan").origin).toBe("invented");
  });

  test("the Fandom wiki is remembered with the draft, as its host name", async () => {
    const t = await lookupApp();
    await t.json("PUT", "/api/settings", { lookup: true });
    const draft = await t.json("PUT", `/api/builder/${t.draft.id}`, { fandom: "https://harrypotter.fandom.com/wiki/Hogwarts" });
    expect(draft.fandom).toBe("harrypotter.fandom.com");
    expect((await t.json("PUT", `/api/builder/${t.draft.id}`, { fandom: "" })).fandom).toBe("");
  });
});

describe("small models and real pages", () => {
  test("a band named as a character becomes its members, and a nickname in brackets keeps the page's label", async () => {
    const net = fakeNet(NET);
    const t = testApp({ fetch: net.fetch });
    await t.json("PUT", "/api/settings", { chatModel: "test-model", lookup: true });
    t.provider.builder.sketch.push({ ...READ, names: [{ name: "Stray Kids", kind: "character", quote: "Stray Kids" }, ...READ.names.slice(1)] });
    let draft = await t.json("POST", "/api/builder", { sketch: "I would like to roleplay the Stray Kids going to Hogwarts. I play Arden." });
    draft = await t.json("POST", `/api/builder/${draft.id}/lookup`, { terms: ["Stray Kids"] });
    t.provider.builder.outline.push({ ...PLAN, characters: [...PLAN.characters, { name: "Lee Know (Minho)", role: "A dancer." }] });
    draft = await t.json("POST", `/api/builder/${draft.id}/outline`, {});
    const names = draft.pieces.filter((p: any) => p.type === "character").map((p: any) => [p.name, p.origin]);
    expect(names).toContainEqual(["Lee Know (Minho)", "lookup"]);
    expect(names.some(([n]: string[]) => n === "Stray Kids")).toBe(false);
  });

  test("empty brackets Wikipedia leaves where a pronunciation was are taken out", async () => {
    const net = fakeNet([[isWiki("Hogwarts"), wiki([{ index: 1, title: "Hogwarts", description: "Fictional school", extract: "Hogwarts School of Witchcraft and Wizardry () is a school. Its motto ( ; Latin) is old." }])]]);
    const { sources } = await lookUp({ terms: ["Hogwarts"], fetch: net.fetch });
    expect(sources[0]!.text).toBe("Hogwarts School of Witchcraft and Wizardry is a school. Its motto ( ; Latin) is old.");
  });
});
