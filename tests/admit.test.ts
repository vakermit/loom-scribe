import { describe, expect, test } from "bun:test";
import { buildAdmitLook, hiddenOf, isSpoken, ownWords, parseAdmitLook } from "../src/server/admit.ts";
import { circling, nextToGive } from "../src/server/chat.ts";
import { renderEntity } from "../src/server/context.ts";
import { loadEntities } from "../src/server/events.ts";
import { templateOf } from "../src/server/templates.ts";
import { sampleApp } from "./helpers.ts";

const confession = 'Mara set the spoon down. "The lamp didn\'t fail," she said at last. "I put it out myself, and sat in the dark till dawn."';
const denial = 'Mara did not look round. "The lamp was lit," she said. "That was my end of it."';

/** The admissions read out of an answer, with every secret still hidden unless `told` says otherwise. */
const full = (raw: string, who: any, hidden: string[], reply: string, told: string[] = []) => parseAdmitLook(raw, { who, hidden, told, names: [who.name, "Tom Arden"] }, reply);
const read = (raw: string, who: any, hidden: string[], reply: string) => full(raw, who, hidden, reply).events;

async function world() {
  const t = await sampleApp();
  const view = await t.json("GET", `/api/worlds/${t.worldId}`);
  const entities = loadEntities(t.db, t.worldId);
  const mara = [...entities.values()].find((e) => e.name === "Mara Venn")!;
  return { t, view, entities, mara, template: templateOf(view.world) };
}

describe("asking what a character owned up to", () => {
  const reveal = (quote: string, slot = "fact_1") => JSON.stringify({ [slot]: { quote, stance: "reveals" } });

  test("is asked when her words touch something she hides, about her and her hidden things only", async () => {
    const { view, entities, mara, template } = await world();
    const look = buildAdmitLook({ model: "m", world: view.world, template, entities, replyText: confession })!;
    expect(look.who.id).toBe(mara.id);
    expect(look.hidden.length).toBe(3);
    const asked = look.request.messages[1]!.content;
    expect(asked).toContain("Things that Mara Venn has been hiding:\nfact_1: The lamp did not fail on Tuesday.");
    expect(asked).toContain(confession);
    expect(asked).not.toContain("Ilse Brandt has been hiding");
    const schema = (look.request.response_format as any).json_schema.schema;
    expect(schema.required).toEqual(["fact_1", "fact_2", "fact_3"]);
  });

  test("is not asked when nothing said touches a secret, or nobody with one speaks in the passage", async () => {
    const { view, entities, template } = await world();
    expect(buildAdmitLook({ model: "m", world: view.world, template, entities, replyText: 'Mara poured the tea. "Milk?" she said.' })).toBeUndefined();
    expect(buildAdmitLook({ model: "m", world: view.world, template, entities, replyText: "The lamp did not fail. She put it out herself and sat in the dark beside it until dawn." })).toBeUndefined();
  });

  test("what is already admitted cannot be admitted twice", async () => {
    const { view, entities, mara, template } = await world();
    const lamp = hiddenOf(mara)[0]!;
    mara.data.admitted = [lamp];
    const look = buildAdmitLook({ model: "m", world: view.world, template, entities, replyText: confession })!;
    expect(look.hidden).toHaveLength(2);
    expect(look.told).toEqual([lamp]);
    // Saying it again reveals nothing new.
    const again = parseAdmitLook(JSON.stringify({ fact_3: { quote: "I put it out myself, and sat in the dark till dawn.", stance: "reveals" } }), look, confession);
    expect(again).toEqual({ events: [], clashes: [] });
  });

  test("a reveal stands when its quote is something she said that carries two words of the secret", async () => {
    const { mara } = await world();
    const hidden = hiddenOf(mara);
    const ok = read(reveal("I put it out myself, and sat in the dark till dawn."), mara, hidden, confession);
    expect(ok.map((e) => e.change)).toEqual([{ op: "add", entityId: mara.id, field: "admitted", value: hidden[0] }]);
    // One word is enough when it is what she says she did: "light" for "lamp" is how people talk.
    const deed = 'Mara looked at the floor. "I put out the light," she said.';
    expect(read(reveal("I put out the light"), mara, hidden, deed)).toHaveLength(1);
    // "myself" for "herself" counts as the same word.
    const short = 'Mara looked at the floor. "I put it out myself," she said.';
    expect(read(reveal("I put it out myself"), mara, hidden, short)).toHaveLength(1);
    // The model joins two spoken lines and leaves out the "she said" between them.
    expect(read(reveal("The lamp didn't fail. I put it out myself, and sat in the dark till dawn."), mara, hidden, confession)).toHaveLength(1);
  });

  test("one shared word is not an admission, whatever the model says", async () => {
    const { mara } = await world();
    const hidden = hiddenOf(mara);
    // Each of these was recorded as an admission in play while one word was enough.
    for (const [line, slot] of [["I keep my log private, Arden.", "fact_3"], ["Lamp was lit. That was my end of it.", "fact_1"], ["I know about the lamp, Arden.", "fact_1"]] as const) {
      expect(read(reveal(line, slot), mara, hidden, `Mara turned away. "${line}" she said.`)).toEqual([]);
    }
  });

  test("asking is not telling", async () => {
    const { mara } = await world();
    const hidden = hiddenOf(mara);
    const asked = 'Mara went still. "Revenue men? At the landing stage that night?" she said.';
    expect(read(reveal("Revenue men? At the landing stage that night?", "fact_2"), mara, hidden, asked)).toEqual([]);
    // A question followed by the answer is telling.
    const told = 'Mara went still. "Revenue men? They were waiting for Jory at the landing stage, and I kept his boat off the rock," she said.';
    expect(read(reveal("Revenue men? They were waiting for Jory at the landing stage, and I kept his boat off the rock", "fact_2"), mara, hidden, told)).toHaveLength(1);
  });

  test("a passage that names her only as \"Mara's\" is still asked about", async () => {
    const { view, entities, template } = await world();
    const reply = "Mara's face drained of colour. \"I put the lamp out to keep them off the rock,\" she said.";
    expect(buildAdmitLook({ model: "m", world: view.world, template, entities, replyText: reply })?.who.name).toBe("Mara Venn");
  });

  test("what the narrator has the player say is not her owning up", async () => {
    const { mara } = await world();
    const hidden = hiddenOf(mara);
    const reply = 'Mara went on mending. "Lamp was lit," she said.\n\nTom Arden cleared his throat. "You put the lamp out yourself and sat in the dark till dawn."\n\n"Tea?" she said.';
    expect(read(reveal("You put the lamp out yourself and sat in the dark till dawn."), mara, hidden, reply)).toEqual([]);
    expect(ownWords(reply, "Mara Venn", ["Mara Venn", "Tom Arden"])).not.toContain("cleared his throat");
    // A paragraph that names only him is still hers when the narration says "she", once her pronouns are known.
    const hers = 'She looked up at Tom, her eyes defiant. "I put it out myself," she said.';
    expect(ownWords(hers, "Mara Venn", ["Mara Venn", "Tom Arden"], "she")).toBe(hers);
    expect(read(reveal("I put it out myself"), mara, hidden, hers)).toHaveLength(1);
    // "Mara's face" names her.
    const possessive = "Mara's face drained. \"I put it out myself,\" she said, not looking at Tom.";
    expect(ownWords(possessive, "Mara Venn", ["Mara Venn", "Tom Arden"])).toBe(possessive);
    // A paragraph that names nobody is hers to say, and so is one that names them both.
    expect(ownWords(reply, "Mara Venn", ["Mara Venn", "Tom Arden"])).toContain('"Tea?" she said.');
    const both = 'Mara looked at Tom. "I put it out myself," she said.';
    expect(ownWords(both, "Mara Venn", ["Mara Venn", "Tom Arden"])).toBe(both);
  });

  test("a reveal is not believed when the words are not hers, are the secret quoted back, or do not carry it", async () => {
    const { mara } = await world();
    const hidden = hiddenOf(mara);
    // Words that are not in the passage; narration; the secret's own text handed back as if she had said it.
    expect(read(reveal("I burned the page in the range.", "fact_3"), mara, hidden, confession)).toEqual([]);
    expect(read(reveal("Mara set the spoon down."), mara, hidden, confession)).toEqual([]);
    expect(read(reveal(hidden[0]!), mara, hidden, confession)).toEqual([]);
    // The cover story shares a word with the secret and is still the cover story.
    expect(read(reveal("The lamp was lit"), mara, hidden, denial)).toEqual([]);
    // A hint that shares one word and says nothing about herself.
    const hint = 'Mara shrugged. "This is about Tuesday night. And that boat," she said.';
    expect(read(reveal("This is about Tuesday night. And that boat", "fact_2"), mara, hidden, hint)).toEqual([]);
    // Only "reveals" counts, a slot that is not there is nothing, and neither is an answer that is not JSON.
    expect(read(JSON.stringify({ fact_1: { quote: "I put it out myself", stance: "denies" } }), mara, hidden, confession)).toEqual([]);
    expect(read(reveal("I put it out myself", "fact_9"), mara, hidden, confession)).toEqual([]);
    expect(read("no idea", mara, hidden, confession)).toEqual([]);
  });

  test("whether a quote was said aloud", () => {
    expect(isSpoken("I put it out myself", confession)).toBe(true);
    expect(isSpoken("The lamp didn't fail... I put it out myself", confession)).toBe(true);
    expect(isSpoken("Mara set the spoon down", confession)).toBe(false);
    expect(isSpoken("myself", confession)).toBe(false);
    expect(isSpoken("", confession)).toBe(false);
  });
});

describe("in a turn", () => {
  test("what she admits moves from hidden to admitted, and the narrator is told it is no longer denied", async () => {
    const { t, mara } = await world();
    t.provider.narration = [confession, "She said no more."];
    t.provider.admissions = [{ fact_1: { quote: "I put it out myself, and sat in the dark till dawn.", stance: "reveals" } }];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask her who put the lamp out." });
    const after = loadEntities(t.db, t.worldId).get(mara.id)!;
    expect(after.data.admitted).toEqual(["The lamp did not fail on Tuesday. She put it out herself and sat in the dark beside it until dawn."]);
    expect(hiddenOf(after).length).toBe(2);
    const view = await t.json("GET", `/api/worlds/${t.worldId}`);
    const shown = renderEntity(after, templateOf(view.world), loadEntities(t.db, t.worldId), "full");
    expect(shown).toMatch(/secrets \(hidden[^)]*\): She did it to keep a boat off the rock/);
    expect(shown).toMatch(/admitted \(said aloud earlier in this story[^)]*Never denied again[^)]*\): The lamp did not fail on Tuesday/);
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait." });
    expect(t.provider.streamCalls.at(-1)!.messages[0]!.content).toContain("Never denied again or taken back");
  });

  test("a denial changes nothing, and Regenerate takes an admission back with the reply", async () => {
    const { t, mara } = await world();
    t.provider.narration = [denial];
    t.provider.admissions = [{ fact_1: { quote: "The lamp was lit", stance: "denies" } }];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask her who put the lamp out." });
    expect(loadEntities(t.db, t.worldId).get(mara.id)!.data.admitted).toBeUndefined();
    t.provider.narration = [confession];
    t.provider.admissions = [{ fact_1: { quote: "I put it out myself, and sat in the dark till dawn.", stance: "reveals" } }];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask again." });
    expect(hiddenOf(loadEntities(t.db, t.worldId).get(mara.id)!).length).toBe(2);
    t.provider.narration = [denial];
    await t.turn(`/api/sessions/${t.sessionId}/regenerate`, {});
    expect(hiddenOf(loadEntities(t.db, t.worldId).get(mara.id)!).length).toBe(3);
  });
});

describe("taking back what was already told", () => {
  const takeBack = 'Mara folded her arms. "I told you, the lamp failed on its own," she said.';

  test("a denial of something admitted is a contradiction; a denial of something still hidden is only hiding", async () => {
    const { mara } = await world();
    const [lamp, why, page] = hiddenOf(mara) as [string, string, string];
    const answer = JSON.stringify({ fact_1: { quote: "", stance: "neither" }, fact_2: { quote: "", stance: "neither" }, fact_3: { quote: "the lamp failed on its own", stance: "denies" } });
    const said = full(answer, mara, [why, page], takeBack, [lamp]);
    expect(said.events).toEqual([]);
    expect(said.clashes).toHaveLength(1);
    expect(said.clashes[0]).toMatchObject({ entityId: mara.id, field: "admitted", known: lamp, stated: "the lamp failed on its own", policy: "regenerate" });
    expect(said.clashes[0]!.correction).toBe(`Mara Venn told this aloud earlier in the story, and did not take it back or deny it afterwards: ${lamp}`);
    // The same words about a secret she has not told are what the secret is for.
    expect(full(JSON.stringify({ fact_1: { quote: "the lamp failed on its own", stance: "denies" } }), mara, [lamp, why, page], takeBack).clashes).toEqual([]);
    // A refusal that shares nothing with the secret is not a denial of it.
    const refusal = 'Mara turned away. "None of your business," she said.';
    expect(full(JSON.stringify({ fact_1: { quote: "None of your business", stance: "denies" } }), mara, [], refusal, [lamp]).clashes).toEqual([]);
  });

  test("the question takes in what she has told, after what she still hides", async () => {
    const { view, entities, mara, template } = await world();
    const [lamp] = hiddenOf(mara);
    mara.data.admitted = [lamp!];
    const look = buildAdmitLook({ model: "m", world: view.world, template, entities, replyText: takeBack })!;
    expect(look.hidden).toHaveLength(2);
    expect(look.told).toEqual([lamp!]);
    expect(look.request.messages[1]!.content).toContain(`fact_3: ${lamp}`);
  });

  test("in a turn, the reply is written once more with a reminder of what she said", async () => {
    const { t, mara } = await world();
    t.provider.narration = [confession];
    t.provider.admissions = [{ fact_1: { quote: "I put it out myself, and sat in the dark till dawn.", stance: "reveals" } }];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask her who put the lamp out." });
    expect(hiddenOf(loadEntities(t.db, t.worldId).get(mara.id)!)).toHaveLength(2);

    t.provider.narration = [takeBack, 'Mara looked at the floor. "I put it out. I said so," she said.'];
    t.provider.admissions = [{ fact_3: { quote: "the lamp failed on its own", stance: "denies" } }, {}];
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask her again what happened to the lamp." });
    expect(events.map((e: any) => e.type)).toContain("revise");
    const last = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1);
    expect(last.content).toContain("I put it out. I said so");
    expect(last.debug.regenerated.reason).toContain("Mara Venn told this aloud earlier in the story");
    expect(t.provider.streamCalls.at(-1)!.messages[0]!.content).toContain("told this aloud earlier in the story, and did not take it back");
    // What she admitted is still admitted.
    expect(hiddenOf(loadEntities(t.db, t.worldId).get(mara.id)!)).toHaveLength(2);
  });
});

describe("pressed and getting nowhere", () => {
  const msg = (role: "user" | "assistant", content: string, extra: any = {}) => ({ id: content, role, content, events: [], ...extra }) as any;
  const hidden = ["The lamp did not fail on Tuesday. She put it out herself.", "She tore Tuesday's page out of the log and burned it in the range."];
  const names = ["Mara Venn", "Tom Arden"];
  const three = [msg("user", "I ask Mara how the lamp went dark."), msg("assistant", "a"), msg("user", "I open the log and point at the torn stub."), msg("assistant", "b"), msg("user", "Tuesday. I am not leaving until I have it.")];

  test("two of the last three messages come back to what is hidden, with nothing admitted", () => {
    expect(circling(three, hidden, names)).toBe(true);
    // The push between them need not name anything.
    expect(circling([three[0], three[1], msg("user", "You were here alone. So it was you."), three[3], three[4]], hidden, names)).toBe(true);
    expect(circling(three, [], names)).toBe(false);
    expect(circling(three.slice(2), hidden, names)).toBe(false);
  });

  test("not when one of them was about something else, when something was admitted, or straight after a nudge", () => {
    expect(circling([three[0], three[1], msg("user", "I ask about the weather."), three[3], msg("user", "I walk to the window and watch the gulls.")], hidden, names)).toBe(false);
    // Her name is in every message to her; it is not what she hides.
    expect(circling([msg("user", "Mara, good morning."), msg("assistant", "a"), msg("user", "Mara, some tea?"), msg("assistant", "b"), msg("user", "Mara, thank you.")], ["Mara Venn put the lamp out."], names)).toBe(false);
    const admitted = msg("assistant", "b", { events: [{ status: "applied", change: { field: "admitted" } }] });
    expect(circling([three[0], three[1], three[2], admitted, three[4]], hidden, names)).toBe(false);
    expect(circling([three[0], three[1], three[2], msg("assistant", "b", { debug: { nudged: true } }), three[4]], hidden, names)).toBe(false);
  });

  test("a nudge or an admission two replies back no longer holds it off, so a scene pressed without let-up is nudged every other turn", () => {
    const admitted = msg("assistant", "a", { events: [{ status: "applied", change: { field: "admitted" } }] });
    expect(circling([three[0], admitted, three[2], three[3], three[4]], hidden, names)).toBe(true);
    expect(circling([three[0], msg("assistant", "a", { debug: { nudged: true } }), three[2], three[3], three[4]], hidden, names)).toBe(true);
  });

  test("pressing on what was already told counts, as long as something is still hidden", () => {
    const told = ["She did it to keep a boat off the rock, with revenue men waiting at the landing stage."];
    const pressing = [msg("user", "I say the revenue men read the logs."), msg("assistant", "a"), msg("user", "You were here alone."), msg("assistant", "b"), msg("user", "The landing stage was watched.")];
    expect(circling(pressing, ["She burned the page."], names)).toBe(false);
    expect(circling(pressing, ["She burned the page."], names, told)).toBe(true);
    expect(circling(pressing, [], names, told)).toBe(false);
  });

  test("the press names the next secret of whoever the player keeps coming back to, and only when they do", () => {
    const keeper = { id: "m", type: "character", name: "Mara Venn", data: { secrets: ["She put the lamp out.", "She burned the page."], admitted: ["She put the lamp out."] } } as any;
    const pilot = { id: "i", type: "character", name: "Ilse Brandt", data: { secrets: ["The boat was her brother's."] } } as any;
    const about = (...texts: string[]) => texts.flatMap((text, i) => [msg("user", text), msg("assistant", `r${i}`)]).slice(0, -1);
    expect(nextToGive(about("The page is gone.", "Who burned it?", "Tell me."), [pilot, keeper], names)).toEqual({ name: "Mara Venn", secret: "She burned the page." });
    expect(nextToGive(about("Whose boat?", "The boat had no lights.", "Tell me."), [pilot, keeper], names)).toEqual({ name: "Ilse Brandt", secret: "The boat was her brother's." });
    expect(nextToGive(about("How old is the tower?", "Who built it?", "When?"), [pilot, keeper], names)).toBeUndefined();
  });

  test("the reply that says the named secret aloud is kept whole, though the request quoted it", async () => {
    const t = await sampleApp();
    // A small model told the secret's words often writes them out as they stand.
    const said = 'Mara looked at the range for a long time. She put it out herself and sat in the dark beside it until dawn. "There," she said. "Now you know."';
    for (const text of ["I tell her a lamp like that does not fail on its own.", "I open the log and point at the stub where the page was torn out."]) {
      t.provider.narration = [denial];
      await t.turn(`/api/sessions/${t.sessionId}/turn`, { text });
    }
    t.provider.narration = [said];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I tell her the revenue men were seen at the landing stage." });
    const sent = t.provider.streamCalls.at(-1)!.messages.at(-1)!.content;
    expect(sent).toContain('Mara Venn let go of this one thing, said aloud in Mara Venn\'s own words: "The lamp did not fail on Tuesday.');
    expect(sent).toContain("Everything else Mara Venn was hiding stayed hidden.");
    expect(sent).not.toContain("Jory");
    const last = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1);
    expect(last.content).toBe(said);
    expect(last.debug.give).toContain("The lamp did not fail on Tuesday.");
  });

  test("the turn then carries the request to let something give, with no question asked", async () => {
    const t = await sampleApp();
    for (const text of ["I tell her a lamp like that does not fail on its own.", "I open the log and point at the stub where the page was torn out."]) {
      t.provider.narration = [denial];
      await t.turn(`/api/sessions/${t.sessionId}/turn`, { text });
    }
    t.provider.narration = [confession];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I tell her the revenue men were seen at the landing stage." });
    const sent = t.provider.streamCalls.at(-1)!.messages.at(-1)!.content;
    expect(sent).toContain("pressed for an answer. In this reply, make something give");
    expect((await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1).debug.nudgeKind).toBe("press");
  });

  test("it is still sent when the record has lost track of where the person talking is", async () => {
    const t = await sampleApp();
    // The reader moved her to another room and left the player where he was; the replies go on being hers.
    await t.json("POST", `/api/worlds/${t.worldId}/changes`, { changes: [{ op: "set", entityId: t.id("Mara Venn"), field: "location", value: t.id("Lamp Room") }] });
    const turns = [
      ["I tell her a lamp like that does not fail on its own.", denial],
      ["I open the log and point at the stub where the page was torn out.", 'Mara shook her head. "Ask the sea," she said.'],
      ["I tell her the revenue men were seen at the landing stage.", 'Mara said nothing for a while. "Tea?" she said.'],
    ] as const;
    for (const [text, reply] of turns) {
      t.provider.narration = [reply];
      await t.turn(`/api/sessions/${t.sessionId}/turn`, { text });
    }
    expect((await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1).debug.nudgeKind).toBe("press");
  });

  test("someone only talked about is not counted as there", async () => {
    const t = await sampleApp();
    // The keeper has told everything; the pilot, who is elsewhere and has a secret about the boat, is only mentioned.
    await t.json("POST", `/api/worlds/${t.worldId}/changes`, { changes: [{ op: "set", entityId: t.id("Mara Venn"), field: "secrets", value: [] }] });
    const turns = [
      ["I tell her a boat was seen on Tuesday night.", 'Mara did not look round. "Ask Ilse Brandt," she said.'],
      ["I say the boat on Tuesday had no lights.", 'Mara shook her head. "Ilse Brandt knows the water," she said.'],
      ["I tell her the boat was her friend's brother's.", 'Mara said nothing for a while. "Ilse Brandt will tell you," she said.'],
    ] as const;
    for (const [text, reply] of turns) {
      t.provider.narration = [reply];
      await t.turn(`/api/sessions/${t.sessionId}/turn`, { text });
    }
    expect((await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1).debug.nudgeKind).toBeUndefined();
  });

  test("ordinary talk with someone who has a secret is left alone", async () => {
    const t = await sampleApp();
    for (const text of ["I thank her for the tea.", "I say the crossing was rough.", "I tell her about the harbour board's new offices."]) {
      t.provider.narration = ["Mara nodded."];
      await t.turn(`/api/sessions/${t.sessionId}/turn`, { text });
    }
    expect(t.provider.streamCalls.at(-1)!.messages.at(-1)!.content).not.toContain("make something give");
  });
});
