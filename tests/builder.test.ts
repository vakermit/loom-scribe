import { describe, expect, test } from "bun:test";
import { cleanFields, matchName, mentions, parseObject, trimOpening } from "../src/server/builder.ts";
import { getTemplate } from "../src/server/templates.ts";
import { sampleApp, testApp } from "./helpers.ts";

const SKETCH =
  "Tom is the character, mara is the old widow of the lighthouse keeper and is the current keeper. she has a key to the desk that has the missing log page. mystery is what happened tuesday when the light went out. Ilsa is the harbor master and is around also.";

const READING = {
  facts: [
    { fact: "Mara is the widow of the old keeper and keeps the light now.", quote: "mara is the old widow of the lighthouse keeper" },
    { fact: "Mara has the key to the desk with the missing log page.", quote: "she has a key to the desk that has the missing log page" },
    // Not in the sketch: the model's own, so it is not kept as the author's.
    { fact: "Mara killed her husband.", quote: "she killed him" },
  ],
  names: [
    { name: "Tom", kind: "character", quote: "Tom is the character" },
    { name: "mara", kind: "character", quote: "mara is the old widow" },
    { name: "Ilsa", kind: "character", quote: "Ilsa is the harbor master" },
    // Never named in the sketch.
    { name: "Jory", kind: "character", quote: "" },
  ],
  questions: [
    { question: "Where is the lighthouse?", options: ["A tidal rock", "A headland", "A tidal rock"] },
    { question: "What does Tom do?", options: ["Surveyor", "Journalist"] },
  ],
};

const OUTLINE = {
  title: "Greywick Light",
  premise: "A lighthouse on a tidal rock. Tom Arden has come to find out why the lamp went dark on Tuesday.",
  truth: "Mara put the light out herself to keep a smuggler's boat off the rock.",
  player: "Tom",
  time_of_day: "evening",
  characters: [
    { name: "Tom Arden", role: "A surveyor for the harbour board; the player." },
    { name: "Mara Venn", role: "The keeper, widow of the last one." },
    { name: "Jory Brandt", role: "A smuggler with a boat and no lights." },
  ],
  locations: [
    { name: "Keeper's Kitchen", role: "Where the desk is." },
    { name: "Lamp Room", role: "Where the light went out." },
  ],
  items: [{ name: "Desk Key", role: "Opens the desk with the log page." }],
  threads: [{ name: "The dark night", role: "Why the light went out.", status: "active" }],
  lore: [],
};

async function builderApp() {
  const t = testApp();
  await t.json("PUT", "/api/settings", { chatModel: "test-model" });
  return t;
}

async function planned() {
  const t = await builderApp();
  t.provider.builder.sketch.push(READING);
  t.provider.builder.outline.push(OUTLINE);
  const read = await t.json("POST", "/api/builder", { sketch: SKETCH });
  const draft = await t.json("POST", `/api/builder/${read.id}/outline`, {});
  const key = (name: string) => draft.pieces.find((p: any) => p.name === name).key as string;
  return { ...t, draft, key };
}

describe("reading the sketch", () => {
  test("keeps only the facts whose words are in the sketch, and only names it uses", async () => {
    const t = await builderApp();
    t.provider.builder.sketch.push(READING);
    const draft = await t.json("POST", "/api/builder", { sketch: SKETCH });
    expect(draft.stage).toBe("questions");
    expect(draft.facts.map((f: any) => f.text)).toEqual(["Mara is the widow of the old keeper and keeps the light now.", "Mara has the key to the desk with the missing log page."]);
    expect(draft.named.map((n: any) => n.name)).toEqual(["Tom", "Mara", "Ilsa"]);
    expect(draft.questions.map((q: any) => q.options)).toEqual([["A tidal rock", "A headland"], ["Surveyor", "Journalist"]]);
    expect(draft.questions.every((q: any) => q.answer === "")).toBe(true);
    // Nothing touches a world before the draft is woven in.
    expect(await t.json("GET", "/api/worlds")).toEqual([]);
  });

  test("with no chat model chosen it says so, and the sketch is kept to try again", async () => {
    const t = testApp();
    const res = await t.call("POST", "/api/builder", { sketch: SKETCH });
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error).toContain("Choose a chat model");
    const drafts = await t.json("GET", "/api/builder");
    expect(drafts).toHaveLength(1);
    expect(drafts[0].stage).toBe("sketch");
  });

  test("an empty or very long sketch is refused", async () => {
    const t = await builderApp();
    expect((await t.call("POST", "/api/builder", { sketch: "  " })).status).toBe(400);
    expect((await t.call("POST", "/api/builder", { sketch: "x".repeat(4001) })).status).toBe(400);
  });

  test("an answer that is not JSON is a plain error and the draft is left as it was", async () => {
    const t = await builderApp();
    t.provider.builder.sketch.push(READING);
    const draft = await t.json("POST", "/api/builder", { sketch: SKETCH });
    t.provider.builder.outline.push("I'm sorry, here is a plan: the keeper did it.");
    const res = await t.call("POST", `/api/builder/${draft.id}/outline`, {});
    expect(res.status).toBe(502);
    expect((await t.json("GET", `/api/builder/${draft.id}`)).stage).toBe("questions");
  });

  test("a server without structured output is asked again with the shape spelled out", async () => {
    const t = await builderApp();
    t.provider.rejectSchema = true;
    t.provider.builder.sketch.push(READING);
    const draft = await t.json("POST", "/api/builder", { sketch: SKETCH });
    expect(draft.facts).toHaveLength(2);
    const last = t.provider.chatCalls.at(-1)!;
    expect(last.response_format).toBeUndefined();
    expect(last.messages.at(-1)!.content).toContain("JSON schema");
  });
});

describe("the outline", () => {
  test("says which entries came from the sketch and which were invented, and gives everyone named an entry", async () => {
    const { draft } = await planned();
    const origin = Object.fromEntries(draft.pieces.map((p: any) => [p.name, p.origin]));
    expect(origin["Tom Arden"]).toBe("sketch");
    expect(origin["Mara Venn"]).toBe("sketch");
    expect(origin["Jory Brandt"]).toBe("invented");
    // A thing is the author's only when they named it: the sketch says "a key to the desk", never "desk key".
    expect(origin["Desk Key"]).toBe("invented");
    expect(origin["Lamp Room"]).toBe("invented");
    // Ilsa was in the sketch and the plan left her out.
    expect(origin.Ilsa).toBe("sketch");
    expect(draft.notes.join(" ")).toContain("Ilsa");
    expect(draft.player).toBe("Tom Arden");
    expect(draft.timeOfDay).toBe("evening");
    expect(draft.name).toBe("Greywick Light");
    expect(draft.pieces.find((p: any) => p.name === "The dark night").data.status).toBe("active");
  });

  test("the answers the author gave are part of what the plan is asked for", async () => {
    const t = await builderApp();
    t.provider.builder.sketch.push(READING);
    const read = await t.json("POST", "/api/builder", { sketch: SKETCH });
    await t.json("PUT", `/api/builder/${read.id}`, { answers: { [read.questions[1].id]: "A journalist from the city" } });
    t.provider.builder.outline.push(OUTLINE);
    await t.json("POST", `/api/builder/${read.id}/outline`, {});
    const asked = t.provider.chatCalls.at(-1)!.messages[1]!.content;
    expect(asked).toContain("What does Tom do? A journalist from the city");
    expect(asked).toContain("Where is the lighthouse? (the author left this to you)");
    expect(asked).not.toContain("Mara killed her husband");
  });

  test("planning again keeps what the author edited and passes on their request", async () => {
    const t = await planned();
    await t.json("PUT", `/api/builder/${t.draft.id}/pieces/${t.key("Jory Brandt")}`, { data: { description: "Ilsa's younger brother." } });
    t.provider.builder.outline.push({ ...OUTLINE, characters: [{ name: "Tom Arden", role: "The player." }, { name: "Mara Venn", role: "The keeper." }] });
    const again = await t.json("POST", `/api/builder/${t.draft.id}/outline`, { instruction: "Make it darker" });
    expect(again.pieces.find((p: any) => p.name === "Jory Brandt").data.description).toBe("Ilsa's younger brother.");
    expect(t.provider.chatCalls.at(-1)!.messages[1]!.content).toContain("The author asks for this change to the plan: Make it darker");
  });
});

describe("filling an entry", () => {
  test("keeps links only to entries that exist, and an item someone holds is not also lying somewhere", async () => {
    const t = await planned();
    t.provider.builder.entry.push({ description: "A small iron key.", state: "", holder: "Mara", location: "Keeper's Kitchen" });
    const d1 = await t.json("POST", `/api/builder/${t.draft.id}/pieces/${t.key("Desk Key")}/fill`, {});
    expect(d1.pieces.find((p: any) => p.name === "Desk Key").data).toEqual({ description: "A small iron key.", holder: "Mara Venn" });
    t.provider.builder.entry.push({ description: "The keeper.", relationships: [{ name: "Tom", value: "distrusts him" }, { name: "The Ghost", value: "fears it" }], location: "Cellar", secrets: ["She put the light out."] });
    const d2 = await t.json("POST", `/api/builder/${t.draft.id}/pieces/${t.key("Mara Venn")}/fill`, {});
    const mara = d2.pieces.find((p: any) => p.name === "Mara Venn");
    expect(mara.data.relationships).toEqual({ "Tom Arden": "distrusts him" });
    expect(mara.data.location).toBeUndefined();
    expect(mara.data.status).toBe("alive");
    expect(mara.notes.join(" ")).toContain("The Ghost");
    expect(mara.notes.join(" ")).toContain("Cellar");
    expect(mara.filled).toBe(true);
  });

  test("the player's own character is not given secrets, wants or lines to say", async () => {
    const t = await planned();
    await t.json("POST", `/api/builder/${t.draft.id}/pieces/${t.key("Tom Arden")}/fill`, {});
    const schema = (t.provider.chatCalls.at(-1)!.response_format as any).json_schema.schema;
    expect(Object.keys(schema.properties)).toContain("description");
    for (const f of ["secrets", "wants", "voice", "speech", "mood", "personality", "admitted"]) expect(Object.keys(schema.properties)).not.toContain(f);
    await t.json("POST", `/api/builder/${t.draft.id}/pieces/${t.key("Mara Venn")}/fill`, {});
    const hers = (t.provider.chatCalls.at(-1)!.response_format as any).json_schema.schema;
    expect(Object.keys(hers.properties)).toContain("secrets");
    expect(Object.keys(hers.properties)).not.toContain("admitted");
  });

  test("a rewrite keeps the fields the author edited and passes on their request", async () => {
    const t = await planned();
    t.provider.builder.entry.push({ description: "The keeper.", mood: "wary" });
    await t.json("POST", `/api/builder/${t.draft.id}/pieces/${t.key("Mara Venn")}/fill`, {});
    await t.json("PUT", `/api/builder/${t.draft.id}/pieces/${t.key("Mara Venn")}`, { data: { mood: "grieving" } });
    t.provider.builder.entry.push({ description: "A younger keeper.", mood: "cheerful" });
    const d = await t.json("POST", `/api/builder/${t.draft.id}/pieces/${t.key("Mara Venn")}/fill`, { instruction: "make her younger" });
    expect(d.pieces.find((p: any) => p.name === "Mara Venn").data).toMatchObject({ description: "A younger keeper.", mood: "grieving" });
    const asked = t.provider.chatCalls.at(-1)!.messages[1]!.content;
    expect(asked).toContain("The author asks for this change: make her younger");
    expect(asked).toContain('"mood":"grieving"');
  });

  test("renaming an entry carries the links to it along", async () => {
    const t = await planned();
    t.provider.builder.entry.push({ description: "A key.", holder: "Mara Venn" });
    await t.json("POST", `/api/builder/${t.draft.id}/pieces/${t.key("Desk Key")}/fill`, {});
    const d = await t.json("PUT", `/api/builder/${t.draft.id}/pieces/${t.key("Mara Venn")}`, { name: "Mara Holt" });
    expect(d.pieces.find((p: any) => p.name === "Desk Key").data.holder).toBe("Mara Holt");
    expect((await t.call("PUT", `/api/builder/${t.draft.id}/pieces/${t.key("Desk Key")}`, { name: "Lamp Room" })).status).toBe(200);
    // Two characters may not share a name; an item may share a place's.
    expect((await t.call("PUT", `/api/builder/${t.draft.id}/pieces/${t.key("Mara Venn")}`, { name: "Tom Arden" })).status).toBe(409);
  });

  test("renaming the player's character renames the player", async () => {
    const t = await planned();
    const d = await t.json("PUT", `/api/builder/${t.draft.id}/pieces/${t.key("Tom Arden")}`, { name: "Tomas Arden" });
    expect(d.player).toBe("Tomas Arden");
  });

  test("entries can be added and taken out", async () => {
    const t = await planned();
    const added = await t.json("POST", `/api/builder/${t.draft.id}/pieces`, { type: "location", name: "Landing Stage", role: "Where boats come in." });
    expect(added.pieces.at(-1)).toMatchObject({ name: "Landing Stage", origin: "sketch", filled: false });
    expect((await t.call("POST", `/api/builder/${t.draft.id}/pieces`, { type: "location", name: "landing stage" })).status).toBe(409);
    expect((await t.call("POST", `/api/builder/${t.draft.id}/pieces`, { type: "clock", name: "Then" })).status).toBe(400);
    const gone = await t.json("DELETE", `/api/builder/${t.draft.id}/pieces/${added.pieces.at(-1).key}`);
    expect(gone.pieces.some((p: any) => p.name === "Landing Stage")).toBe(false);
  });
});

describe("the opening", () => {
  test("is written, and put into the world's voice when it slips into 'you'", async () => {
    const t = await planned();
    t.provider.builder.opening.push("You climb the steps. Mara watches you come in.\n\n\"Sit,\" she says.");
    t.provider.voiced.push('Tom Arden climbed the steps. Mara watched him come in.\n\n"Sit," she said.');
    const d = await t.json("POST", `/api/builder/${t.draft.id}/opening`, {});
    expect(d.opening).toBe('Tom Arden climbed the steps. Mara watched him come in.\n\n"Sit," she said.');
    const asked = t.provider.chatCalls.find((c) => c.messages[0]!.content.startsWith("You write the first passage"))!;
    expect(asked.messages[0]!.content).toContain("Never write what the player's character, Tom Arden, says");
    expect(asked.messages[1]!.content).toContain("The truth, which must not be told: Mara put the light out herself");
  });
});

describe("weaving it in", () => {
  test("a new world gets every entry, linked, with the player chosen and the opening as the first message", async () => {
    const t = await planned();
    t.provider.builder.entry.push({ description: "A key.", holder: "Mara Venn" });
    await t.json("POST", `/api/builder/${t.draft.id}/pieces/${t.key("Desk Key")}/fill`, {});
    await t.json("PUT", `/api/builder/${t.draft.id}/pieces/${t.key("Lamp Room")}`, { include: false });
    await t.json("POST", `/api/builder/${t.draft.id}/opening`, {});
    const view = await t.json("POST", `/api/builder/${t.draft.id}/weave`, {});
    expect(view.world.name).toBe("Greywick Light");
    expect(view.world.premise).toContain("tidal rock");
    const byName = Object.fromEntries(view.entities.map((e: any) => [e.name, e]));
    expect(Object.keys(byName).sort()).toEqual(["Desk Key", "Ilsa", "Jory Brandt", "Keeper's Kitchen", "Mara Venn", "Now", "The dark night", "Tom Arden"]);
    expect(byName["Desk Key"].data.holder).toBe(byName["Mara Venn"].id);
    expect(byName.Now.data).toEqual({ day: "Day 1", time_of_day: "evening" });
    expect(view.world.playerId).toBe(byName["Tom Arden"].id);
    expect(view.world.settings.openings).toHaveLength(1);
    const { messages } = await t.json("GET", `/api/sessions/${view.sessionId}`);
    expect(messages.map((m: any) => m.role)).toEqual(["assistant"]);
    expect(await t.json("GET", "/api/builder")).toEqual([]);
    // The truth is not written into the world: only into the secrets the characters were given.
    expect(JSON.stringify(view)).not.toContain("smuggler's boat off the rock");
  });

  test("into an existing world: what it has is used, not made again, and its premise and player stay", async () => {
    const t = await sampleApp();
    t.provider.builder.sketch.push({ facts: [], names: [{ name: "Mara", kind: "character", quote: "Mara" }], questions: [] });
    const read = await t.json("POST", "/api/builder", { sketch: "A storm strands a stranger on the rock, and Mara takes him in.", worldId: t.worldId });
    expect(read.templateId).toBe("full-rpg");
    t.provider.builder.outline.push({
      title: "The storm",
      premise: "A storm.",
      truth: "The stranger is a revenue man.",
      player: "Tom Arden",
      time_of_day: "night",
      characters: [
        { name: "Mara Venn", role: "The keeper." },
        { name: "Edwin Cole", role: "The stranger." },
      ],
      locations: [{ name: "Lamp Room", role: "Where he is found." }],
      items: [],
      threads: [{ name: "The stranger", role: "Who is he?", status: "active" }],
      lore: [],
    });
    const draft = await t.json("POST", `/api/builder/${read.id}/outline`, {});
    expect(draft.pieces.map((p: any) => p.name)).toEqual(["Edwin Cole", "The stranger"]);
    expect(draft.notes).toEqual([]);
    expect(t.provider.chatCalls.at(-1)!.messages[1]!.content).toContain("Mara Venn");
    t.provider.builder.entry.push({ description: "A wet stranger.", location: "Lamp Room", relationships: [{ name: "Mara", value: "owes her his life" }] });
    await t.json("POST", `/api/builder/${draft.id}/pieces/${draft.pieces[0].key}/fill`, {});
    const view = await t.json("POST", `/api/builder/${draft.id}/weave`, {});
    expect(view.world.id).toBe(t.worldId);
    expect(view.world.premise).toBe(t.view.world.premise);
    expect(view.world.playerId).toBe(t.id("Tom Arden"));
    const edwin = view.entities.find((e: any) => e.name === "Edwin Cole");
    expect(edwin.data.location).toBe(t.id("Lamp Room"));
    expect(edwin.data.relationships).toEqual({ [t.id("Mara Venn")]: "owes her his life" });
    expect(view.entities.filter((e: any) => e.name === "Mara Venn")).toHaveLength(1);
    expect(view.sessions.at(-1).title).toBe("The storm");
  });

  test("a draft not yet planned cannot be woven in", async () => {
    const t = await builderApp();
    t.provider.builder.sketch.push(READING);
    const read = await t.json("POST", "/api/builder", { sketch: SKETCH });
    expect((await t.call("POST", `/api/builder/${read.id}/weave`, {})).status).toBe(400);
  });

  test("deleting a world takes its drafts with it", async () => {
    const t = await sampleApp();
    t.provider.builder.sketch.push({ facts: [], names: [], questions: [] });
    await t.json("POST", "/api/builder", { sketch: "More.", worldId: t.worldId });
    t.db.query("DELETE FROM worlds WHERE id = ?").run(t.worldId);
    expect(await t.json("GET", "/api/builder")).toEqual([]);
  });
});

describe("helpers", () => {
  test("a person is found by their first name; a place only by its whole name", () => {
    expect(mentions("mara is the keeper", "Mara Venn")).toBe(true);
    expect(mentions("the lighthouse keeper", "Lighthouse of Seabrook", false)).toBe(false);
    expect(mentions("the harbor master", "Harbor Office", false)).toBe(false);
    expect(mentions("she has a key to the desk", "The Key", false)).toBe(true);
    expect(mentions("the marathon", "Mara")).toBe(false);
    expect(matchName("Mara", ["Mara Venn", "Tom Arden"])).toBe("Mara Venn");
    expect(matchName("Venn", ["Mara Venn", "Tom Arden"])).toBe("Mara Venn");
    expect(matchName("Brandt", ["Ilse Brandt", "Jory Brandt"])).toBeUndefined();
  });

  test("a link given as a sentence finds the name inside it", () => {
    const template = getTemplate("full-rpg");
    const { data } = cleanFields(template, "character", { location: "currently standing outside the Lighthouse of Seabrook, preparing" }, (t) => (t === "location" ? ["Lighthouse of Seabrook", "Seabrook"] : []), "Tom");
    expect(data.location).toBe("Lighthouse of Seabrook");
  });

  test("an opening ends at the last of its first four paragraphs where someone speaks", () => {
    const p = (s: string) => s;
    const text = [p('Mara stood at the door. "Welcome," she said.'), p('Ilsa called out. "The tide is coming."'), p("Tom looked from one to the other, sensing tension."), p("The stage was set for Tom to begin.")].join("\n\n");
    expect(trimOpening(text).split("\n\n")).toHaveLength(2);
    expect(trimOpening("One.\n\nTwo.\n\nThree.\n\nFour.")).toBe("One.\n\nTwo.\n\nThree.");
  });

  test("an answer with thinking or chatter around it is still read", () => {
    expect(parseObject('<think>hmm {"no": 1}</think>Here you go: {"a": 1}')).toEqual({ a: 1 });
    expect(() => parseObject("no json here")).toThrow("could not be read");
  });

  test("fields are kept to what the type allows", () => {
    const template = getTemplate("full-rpg");
    const { data } = cleanFields(template, "character", { status: "sleepy", appearance: { eyes: "grey", tail: "long" }, voice: ["a", "b", "c", "d", "e", "f"], nonsense: "x" }, () => [], "Mara");
    expect(data).toEqual({ appearance: { eyes: "grey" }, voice: ["a", "b", "c", "d", "e"] });
    const quoted = cleanFields(template, "character", { voice: ["'Ain't never seen the like.'", "\u201cTea?\u201d"] }, () => [], "Wil");
    expect(quoted.data.voice).toEqual(["Ain't never seen the like.", "Tea?"]);
  });
});
