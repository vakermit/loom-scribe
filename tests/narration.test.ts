import { describe, expect, test } from "bun:test";
import { sampleWorld } from "../src/bench/run.ts";
import { cleanDirection, cutPlayerSpeech, holdsBack, narratedTense, onlyPronoun, playerSpeaksAt, playerStops, pronounOf, repeats, trimPrompting, trimToSentence } from "../src/server/chat.ts";
import { assembleContext, stripEcho } from "../src/server/context.ts";
import { buildExtractionRequest, resolveExtraction } from "../src/server/extract.ts";
import { SAMPLE_WORLD } from "../src/server/sample.ts";
import { getTemplate } from "../src/server/templates.ts";
import { estimateTokens } from "../src/server/util.ts";
import { change, sampleApp, testApp } from "./helpers.ts";

const template = getTemplate("full-rpg");
type Turn = { role: "user" | "assistant"; content: string };

function assemble(history: Turn[], over: { style?: string; settings?: object } = {}) {
  const { world, entities } = sampleWorld();
  return assembleContext({
    world: { ...world, style: over.style ?? world.style, settings: { ...world.settings, ...over.settings } },
    template,
    entities,
    history,
    corrections: [],
  });
}

describe("narration rules", () => {
  test("the rules close the system prompt and ride along with the newest player message", () => {
    const ctx = assemble([{ role: "user", content: "I look around." }], { style: "Narrate in third person, past tense." });
    const system = ctx.messages[0]!.content;
    const rules = system.slice(system.indexOf("# How to write\n") + "# How to write\n".length);
    expect(rules).toContain("Narrate in third person, past tense.");
    // What to do comes before what not to do: the others answer the player, and only then the ban on writing the player's part.
    expect(rules).toContain("each message from the player is what Tom Arden says and does");
    expect(rules).toContain("the other characters hear it, answer Tom Arden directly");
    expect(rules.indexOf("answer Tom Arden directly")).toBeLessThan(rules.indexOf("Never write what Tom Arden says, thinks, decides or does next"));
    expect(rules).toContain('Call Tom Arden by name, never "you".');
    expect(system.endsWith(rules)).toBe(true);

    const last = ctx.messages.at(-1)!;
    expect(last.role).toBe("user");
    expect(last.content).toBe(`I look around.\n\n[${rules.replace(/\n/g, " ")} Past tense throughout (she said, she looked), never the present (she says, she looks).]`);
  });

  test("the note is counted against the context length", () => {
    const ctx = assemble([{ role: "user", content: "I look around." }]);
    const note = ctx.messages.at(-1)!.content.slice("I look around.\n\n".length);
    expect(ctx.debug.historyTokens).toBe(estimateTokens("I look around.") + 4 + estimateTokens(note) + 2);
  });

  test("the note never reaches a reply: with the model's turn newest, nothing is appended", () => {
    const ctx = assemble([
      { role: "user", content: "I look around." },
      { role: "assistant", content: "The kitchen was warm." },
    ]);
    expect(ctx.messages.at(-1)).toEqual({ role: "assistant", content: "The kitchen was warm." });
    expect(ctx.messages.at(-2)!.content).toBe("I look around.");
  });

  test("a world written in second person is not told to avoid \"you\"", () => {
    const ctx = assemble([{ role: "user", content: "I look around." }], { style: "Narrate in second person, present tense." });
    expect(ctx.messages[0]!.content).not.toContain('never "you"');
    expect(ctx.messages[0]!.content).toContain("Never write what Tom Arden says");
  });
});

describe("opening passages", () => {
  test("a story that opens with the narrator gets a stand-in player turn in front, which is not counted as history", () => {
    const ctx = assemble([
      { role: "assistant", content: "The tide had turned." },
      { role: "user", content: "I knock." },
    ]);
    expect(ctx.messages.slice(1, 3)).toEqual([
      { role: "user", content: "(The story begins.)" },
      { role: "assistant", content: "The tide had turned." },
    ]);
    expect(ctx.debug.historySent).toBe(2);
    expect(ctx.debug.historyDropped).toBe(0);
  });

  test("a reply left first by trimming is dropped instead, with no stand-in", () => {
    const long = "The sea kept at the rock. ".repeat(40);
    const history: Turn[] = [];
    for (let i = 0; i < 6; i++) history.push({ role: "user", content: `Turn ${i}. ${long}` }, { role: "assistant", content: `Reply ${i}. ${long}` });
    history.push({ role: "user", content: "I wait." });
    const base = assemble([{ role: "user", content: "I wait." }]);
    const each = estimateTokens(history[0]!.content) + 4;
    // Room for the newest message, one whole exchange, and the reply before that but not the player turn it answers.
    const contextLength = base.debug.systemTokens + 500 + base.debug.historyTokens + Math.ceil(each * 3.5);
    const ctx = assemble(history, { settings: { contextLength, replyReserve: 500 } });
    expect(ctx.messages[1]!.role).toBe("user");
    expect(ctx.messages[1]!.content).toStartWith("Turn 5.");
    expect(ctx.messages.some((m) => m.content === "(The story begins.)")).toBe(false);
    expect(ctx.debug.historySent).toBe(3);
    expect(ctx.debug.historyDropped).toBe(history.length - 3);
  });

  test("the sample world can start with its opening scene, and the model is shown it", async () => {
    const t = testApp();
    await t.json("PUT", "/api/settings", { chatModel: "test-model" });
    const view = await t.json("POST", "/api/worlds", { sample: true, opening: true });
    const sessionId = view.sessions[0].id;
    const before = await t.json("GET", `/api/sessions/${sessionId}`);
    expect(before.messages.map((m: any) => [m.role, m.content])).toEqual([["assistant", SAMPLE_WORLD.opening]]);

    t.provider.narration.push("Mara shrugged.");
    await t.turn(`/api/sessions/${sessionId}/turn`, { text: "I ask about Tuesday." });
    const sent = t.provider.streamCalls[0]!.messages;
    expect(sent.slice(1, 3)).toEqual([
      { role: "user", content: "(The story begins.)" },
      { role: "assistant", content: SAMPLE_WORLD.opening },
    ]);
    expect(sent.at(-1)!.content).toStartWith("I ask about Tuesday.\n\n[");
    // Neither the stand-in turn nor the bracketed note is stored.
    const after = await t.json("GET", `/api/sessions/${sessionId}`);
    expect(after.messages.map((m: any) => m.content)).toEqual([SAMPLE_WORLD.opening, "I ask about Tuesday.", "Mara shrugged."]);
  });

  test("asking to regenerate when there is only an opening is refused and the opening survives", async () => {
    const t = testApp();
    await t.json("PUT", "/api/settings", { chatModel: "test-model" });
    const view = await t.json("POST", "/api/worlds", { sample: true, opening: true });
    const sessionId = view.sessions[0].id;
    const events = await t.turn(`/api/sessions/${sessionId}/regenerate`);
    expect(events).toEqual([{ type: "error", message: "Nothing to regenerate" }]);
    expect((await t.json("GET", `/api/sessions/${sessionId}`)).messages).toHaveLength(1);
    expect(t.provider.streamCalls).toHaveLength(0);
  });

  test("without asking for it, the sample world starts empty", async () => {
    const t = testApp();
    const view = await t.json("POST", "/api/worlds", { sample: true });
    expect((await t.json("GET", `/api/sessions/${view.sessions[0].id}`)).messages).toEqual([]);
  });

  test("the opening is written the way the default style asks: third person, past tense, the player named", () => {
    expect(SAMPLE_WORLD.opening).toContain("Tom Arden");
    expect(SAMPLE_WORLD.opening).not.toMatch(/\byou\b(?![^"]*"(?:[^"]*"[^"]*")*[^"]*$)/i);
  });
});

describe("tidying the end of a reply", () => {
  const body = "Mara set the kettle down and said nothing.";

  test("a closing prompt to the player is cut", () => {
    for (const tail of [
      "What will Tom Arden do next?",
      "What do you do?",
      "The choice is yours.",
      "It's your turn to speak or act, Tom Arden.",
      "[Tom Arden's decision]",
      "(What does Tom do?)",
      "What does he do next?",
      "Tom Arden's turn.",
      "What will be your response to Mara's invitation?",
      "Tom Arden has a choice to make: follow Mara Venn up to the Lamp Room or stay in the kitchen.",
      "The story awaits his next action or question.",
      "The story waits for Tom Arden's next move. Will he follow the path? Or return to the lamp room?",
    ]) {
      expect(trimPrompting(`${body}\n\n${tail}`, "Tom Arden")).toBe(body);
      expect(trimPrompting(`${body} ${tail}`, "Tom Arden")).toBe(body);
    }
  });

  test("several in a row are all cut", () => {
    expect(trimPrompting(`${body}\n\nWhat will Tom do next? The choice is yours.\n\n[Tom Arden decides]`, "Tom Arden")).toBe(body);
  });

  test("once the story is handed back, what follows in that paragraph only elaborates and goes too", () => {
    const tail = "Tom Arden has a choice: press Ilse or change the subject. Mara Venn is still watching from the window. What does he do next?";
    expect(trimPrompting(`${body}\n\n${tail}`, "Tom Arden")).toBe(body);
    const mixed = "The wind whistled through the frame. It is Tom Arden's turn to speak or act. What does he do next?";
    expect(trimPrompting(`${body}\n\n${mixed}`, "Tom Arden")).toBe(`${body}\n\nThe wind whistled through the frame.`);
  });

  test("a hand-back in the middle of the reply is left where it is", () => {
    const text = `Tom Arden has a choice: ask Ilse or ask Mara.\n\n${body}`;
    expect(trimPrompting(text, "Tom Arden")).toBe(text);
  });

  test("ordinary sentences with \"turn\" or \"choice\" in them stay", () => {
    for (const text of [`${body} Tom did not turn round.`, `${body} It was a poor choice of words, and Tom knew it.`, `${body} Mara had a choice to make.`]) {
      expect(trimPrompting(text, "Tom Arden")).toBe(text);
    }
  });

  test("a question a character asks aloud stays", () => {
    const text = `${body} "Well?" she asked. "What will you do, board man?"`;
    expect(trimPrompting(text, "Tom Arden")).toBe(text);
  });

  test("a question about somebody else, and plain narration about the player, stay", () => {
    for (const text of [`${body} Where had the keeper gone?`, `${body} She waited to see what Tom would do next.`, `${body} Would the lamp hold?`]) {
      expect(trimPrompting(text, "Tom Arden")).toBe(text);
    }
  });

  test("a reply that is nothing but a prompt is left alone rather than emptied", () => {
    expect(trimPrompting("What will Tom Arden do next?", "Tom Arden")).toBe("What will Tom Arden do next?");
  });

  test("a reply cut off mid-sentence goes back to the last full sentence", () => {
    expect(trimToSentence("She turned away. The lamp was")).toBe("She turned away.");
    expect(trimToSentence('"Go." She turned and')).toBe('"Go."');
  });

  test("a finished reply, or one with no sentence end at all, is unchanged", () => {
    for (const text of ["She turned away.", '"Go on, then."', "Was it lit?", "The lamp was", '"But I\u2014"', "She listed them:", "*She waits*"]) {
      expect(trimToSentence(text)).toBe(text);
    }
  });

  test("the stored reply is the tidied one", async () => {
    const t = testApp();
    await t.json("PUT", "/api/settings", { chatModel: "test-model" });
    const view = await t.json("POST", "/api/worlds", { sample: true });
    const sessionId = view.sessions[0].id;
    t.provider.narration.push(`${body}\n\nWhat will Tom Arden do next?`, `The wind got up. The lamp was`);
    await t.turn(`/api/sessions/${sessionId}/turn`, { text: "I wait." });
    await t.turn(`/api/sessions/${sessionId}/turn`, { text: "I wait longer." });
    const { messages } = await t.json("GET", `/api/sessions/${sessionId}`);
    expect(messages.filter((m: any) => m.role === "assistant").map((m: any) => m.content)).toEqual([body, "The wind got up."]);
  });
});

describe("a menu of choices", () => {
  const body = "Mara picked up the brass key and walked out. The logbook was still open on the table where she had left it.";
  const menu = [
    "# What does Tom Arden do next?",
    "",
    '* (Tom Arden) "I\'d like to finish looking at the log first."',
    '* (Tom Arden) "I\'ll follow you."',
    "",
    "Choose one option by typing its number and hitting enter, or type 'help' for a list of all options.",
  ].join("\n");

  test("goes whole: the question, the options and the line about typing a number", () => {
    expect(trimPrompting(`${body}\n\n${menu}`, "Tom Arden")).toBe(body);
    expect(trimPrompting(`${body}\n\n**What will you do?**\n1. Follow her.\n2. Read the log.`, "Tom Arden")).toBe(body);
  });

  test("a question inside the story is not taken for one", () => {
    for (const text of [
      `"What will you do, board man?" Mara asked.\n\nShe did not wait for an answer. ${body}`,
      `What did the board want with a dark lamp?\n\n${body}`,
      `${body}\n\n* a coil of rope\n* a lamp wick, new`,
    ]) {
      expect(trimPrompting(text, "Tom Arden")).toBe(text);
    }
  });
});

describe("stopping at the player's turn", () => {
  test("generation ends where a new paragraph would open with the player's name", () => {
    expect(playerStops("Tom Arden", "Third person, past tense.")).toEqual(["\nTom ", "\nTom's ", "\nTom, "]);
    expect(playerStops("Odile", "")).toEqual(["\nOdile ", "\nOdile's ", "\nOdile, "]);
  });

  test("a title is not used on its own, and a second-person world also stops at \"You\"", () => {
    expect(playerStops("The Stranger", "")).toEqual(["\nThe Stranger ", "\nThe Stranger's ", "\nThe Stranger, "]);
    expect(playerStops("Dr. Hale", "")![0]).toBe("\nDr. Hale ");
    expect(playerStops("Tom Arden", "Narrate in second person.")).toEqual(["\nTom ", "\nTom's ", "\nTom, ", "\nYou "]);
    expect(playerStops("Tom Arden", "Narrate in second person.")!.length).toBeLessThanOrEqual(4);
  });

  test("with no player character there is nothing to stop at", () => {
    expect(playerStops(undefined, "")).toBeUndefined();
    expect(playerStops("  ", "")).toBeUndefined();
  });

  test("the stops are sent with the story request, and left out when the world turns the option off", async () => {
    const t = testApp();
    await t.json("PUT", "/api/settings", { chatModel: "test-model" });
    const view = await t.json("POST", "/api/worlds", { sample: true });
    const sessionId = view.sessions[0].id;
    await t.turn(`/api/sessions/${sessionId}/turn`, { text: "I wait." });
    expect(t.provider.streamCalls[0]!.stop).toEqual(["\nTom ", "\nTom's ", "\nTom, "]);

    await t.json("PATCH", `/api/worlds/${view.world.id}`, { settings: { stopAtPlayer: false } });
    t.provider.narration.push("The wind got up.");
    await t.turn(`/api/sessions/${sessionId}/turn`, { text: "I wait longer." });
    expect(t.provider.streamCalls[1]!.stop).toBeUndefined();
  });
});

describe("a reply that repeats the last one", () => {
  const first = "Mara set the kettle down and said nothing.";

  test("what counts as a repeat", () => {
    const long = "The tide went out and the tide came in and nobody on the rock had anything to say about it. ".repeat(3);
    expect(repeats(first, first)).toBe(true);
    expect(repeats("  mara set the kettle down, and said nothing", first)).toBe(true);
    expect(repeats(`${long} Then Ilse laughed.`, `${long} Then Mara spoke.`)).toBe(true);
    expect(repeats("Mara set the kettle down and laughed.", first)).toBe(false);
  });

  test("is thrown away and written once more, with the model told why", async () => {
    const t = testApp();
    await t.json("PUT", "/api/settings", { chatModel: "test-model" });
    const view = await t.json("POST", "/api/worlds", { sample: true });
    const sessionId = view.sessions[0].id;
    t.provider.narration.push(first, first, "Ilse came in out of the rain.");
    await t.turn(`/api/sessions/${sessionId}/turn`, { text: "I wait." });
    const events = await t.turn(`/api/sessions/${sessionId}/turn`, { text: "I wait longer." });
    expect(events.map((e) => e.type)).toContain("restart");
    expect(t.provider.streamCalls).toHaveLength(3);
    expect(t.provider.streamCalls[2]!.messages.at(-1)!.content).toContain("[Your reply repeated the one before it.");
    const { messages } = await t.json("GET", `/api/sessions/${sessionId}`);
    expect(messages.map((m: any) => m.content)).toEqual(["I wait.", first, "I wait longer.", "Ilse came in out of the rain."]);
  });

  test("a reply that repeats one from a few turns back is caught as well", async () => {
    const t = testApp();
    await t.json("PUT", "/api/settings", { chatModel: "test-model" });
    const view = await t.json("POST", "/api/worlds", { sample: true });
    const sessionId = view.sessions[0].id;
    t.provider.narration.push(first, "Ilse came in out of the rain.", "The kettle boiled.", first, "Mara stood up at last.");
    for (const text of ["I look at her.", "I look at Ilse.", "I look at the kettle."]) await t.turn(`/api/sessions/${sessionId}/turn`, { text });
    expect(t.provider.streamCalls).toHaveLength(3);
    const events = await t.turn(`/api/sessions/${sessionId}/turn`, { text: "I look at Mara again." });
    expect(events.map((e) => e.type)).toContain("restart");
    expect(t.provider.streamCalls[4]!.messages.at(-1)!.content).toContain("[Your reply repeated one you gave a few turns ago.");
    expect((await t.json("GET", `/api/sessions/${sessionId}`)).messages.at(-1).content).toBe("Mara stood up at last.");
  });

  test("is kept if the second try repeats as well: one retry, never a loop", async () => {
    const t = testApp();
    await t.json("PUT", "/api/settings", { chatModel: "test-model" });
    const view = await t.json("POST", "/api/worlds", { sample: true });
    const sessionId = view.sessions[0].id;
    t.provider.narration.push(first, first, first);
    await t.turn(`/api/sessions/${sessionId}/turn`, { text: "I wait." });
    const events = await t.turn(`/api/sessions/${sessionId}/turn`, { text: "I wait longer." });
    expect(t.provider.streamCalls).toHaveLength(3);
    expect(events.at(-1)).toEqual({ type: "done" });
    expect((await t.json("GET", `/api/sessions/${sessionId}`)).messages.at(-1).content).toBe(first);
  });
});

describe("a reply that copies out the writing rules", () => {
  const body = "Mara turned from the stove. \"You took your time,\" she said, and pushed a mug across the table.";
  const seen = `[Tom Arden is the player's character: never write what Tom Arden says, thinks, decides or does next. Call Tom Arden by name, never "you".]`;
  const rules = assemble([{ role: "user", content: "I come in." }]).rules;

  test("the rules are handed back with the context", () => {
    expect(rules).toContain("Tom Arden is the player's character");
  });

  test("a bracketed copy goes, wherever it sits", () => {
    expect(stripEcho(`${body}\n\n${seen}`, rules)).toBe(body);
    expect(stripEcho(`${seen}\n\n${body}`, rules)).toBe(body);
    expect(stripEcho(`${body}\n\n${seen}\n\nThe lamp guttered.`, rules)).toBe(`${body}\n\nThe lamp guttered.`);
    expect(stripEcho(`${body} ${seen}`, rules)).toBe(body);
    expect(stripEcho(`${body}\n\n[${rules.replace(/\n/g, " ")}]`, rules)).toBe(body);
  });

  test("a sentence lifted from the rules without brackets goes too", () => {
    expect(stripEcho(`${body}\n\nStop as soon as it is Tom Arden's turn to speak or act.`, rules)).toBe(body);
    expect(stripEcho(`${body} Do not ask what Tom Arden does and do not offer choices.`, rules)).toBe(body);
  });

  test("ordinary writing is left exactly as it was", () => {
    for (const text of [
      body,
      `${body}\n\n\n[The log's last page, in a cramped hand: "Light out at four. God forgive me."]`,
      `${body}  Tom Arden's coat dripped on the flagstones.`,
      "She did not stop. \"Never write to me again,\" Ilse said.",
      "[A bell rang.]",
    ]) {
      expect(stripEcho(text, rules)).toBe(text);
    }
    expect(stripEcho(body, "")).toBe(body);
  });

  test("the saved reply and the page never carry it", async () => {
    const t = testApp();
    await t.json("PUT", "/api/settings", { chatModel: "test-model" });
    const view = await t.json("POST", "/api/worlds", { sample: true });
    const sessionId = view.sessions[0].id;
    t.provider.narration.push(`${body}\n\n${seen}`);
    const events = await t.turn(`/api/sessions/${sessionId}/turn`, { text: "I come in." });
    expect((events.find((e) => e.type === "assistant") as any).message.content).toBe(body);
    expect((await t.json("GET", `/api/sessions/${sessionId}`)).messages.at(-1).content).toBe(body);
  });

  test("a reply saved with the rules in it is not sent back to the narrator that way", () => {
    const sent = assemble([
      { role: "user", content: "I come in." },
      { role: "assistant", content: `${body}\n\n${seen}` },
      { role: "user", content: "I sit down." },
    ]).messages;
    expect(sent.at(-2)).toEqual({ role: "assistant", content: body });
  });
});

describe("reading second-person narration", () => {
  const request = (replyText: string) => {
    const { world, entities } = sampleWorld();
    return buildExtractionRequest({ model: "m", world, template, entities, userText: "I take it.", replyText }).request.messages.at(-1)!.content;
  };

  test("the reader is told who \"you\" is when the narration addresses the player", () => {
    expect(request("You take the key from her hand.")).toContain('where "you" and "your" mean Tom Arden');
    expect(request("The key is in your pocket now.")).toContain('where "you" and "your" mean Tom Arden');
  });

  test("a \"you\" inside speech does not count", () => {
    expect(request('Mara dropped the key into his palm. "You\'ll want this."')).not.toContain('"you" and "your" mean');
    expect(request("Mara dropped the key into his palm. \u201cYou\u2019ll want this.\u201d")).not.toContain('"you" and "your" mean');
  });
});

describe("what is not news", () => {
  function resolve(reply: string, changes: unknown[]) {
    const { world, entities } = sampleWorld();
    return resolveExtraction({ raw: { changes, conflicts: [] } as any, world, template, entities, userText: "I wait.", replyText: reply });
  }

  test("a mood pieced together from words already in the record is refused", () => {
    // Her mood is "wary"; "guarded" and "dry" are her standing personality.
    const r = resolve("Mara watched him.", [change({ entity: "Mara Venn", field: "mood", value: "wary, guarded, dry", evidence: "Mara watched him" })]);
    expect(r.events).toHaveLength(0);
    expect(r.dropped[0]!.reason).toBe("copied from another part of the record");
  });

  test("a mood with a new word in it is taken", () => {
    const r = resolve("Mara was furious now.", [change({ entity: "Mara Venn", field: "mood", value: "furious", evidence: "Mara was furious now" })]);
    expect(r.events).toHaveLength(1);
  });

  test("a paragraph lifted whole from the narration is not a plot development", () => {
    const reply =
      "Mara's words echoed as he surveyed the scene before him, the lamp dark and the log page gone and nobody on the rock willing to say why it had happened.";
    const r = resolve(reply, [change({ op: "add", entity: "The dark night", field: "developments", value: reply, evidence: "Mara's words echoed" })]);
    expect(r.events).toHaveLength(0);
    expect(r.dropped[0]!.reason).toBe("copied from the narration at length");
  });

  test("a short note in the record keeper's own words is kept", () => {
    const reply = "Mara admitted, at last, that she had put the lamp out herself.";
    const r = resolve(reply, [
      change({ op: "add", entity: "The dark night", field: "developments", value: "Mara admits she put the lamp out herself.", evidence: "she had put the lamp out herself" }),
    ]);
    expect(r.events).toHaveLength(1);
  });
});

describe("a player who holds back", () => {
  const ask = "left the next move to the others";
  type App = Awaited<ReturnType<typeof sampleApp>>;
  const lastUser = (t: App, call: number) => t.provider.streamCalls[call]!.messages.at(-1)!.content;
  const play = async (t: App, texts: string[]) => {
    for (const [i, text] of texts.entries()) {
      t.provider.narration.push(`Mara did thing number ${t.provider.streamCalls.length + i + 1}.`);
      await t.turn(`/api/sessions/${t.sessionId}/turn`, { text });
    }
  };

  test("what counts as holding back", () => {
    for (const text of ["I wait.", "I say nothing.", "I nod and let her go on.", "I watch her.", "...", "I shrug", "I sit down across from her and wait."]) expect(holdsBack(text)).toBe(true);
    for (const text of [
      "I get up and try the lamp room door.",
      '"Go on," I say.',
      "I wait. What is she hiding?",
      "I wait by the door until the tide turns and then I row back to the mainland and report all of it to the board.",
      "I take the key.",
    ])
      expect(holdsBack(text)).toBe(false);
  });

  test("another character is asked to make the next move, every other turn at most", async () => {
    const t = await sampleApp();
    await play(t, ["I wait.", "I say nothing.", "I watch her.", "I take the key.", "I nod."]);
    expect([0, 1, 2, 3, 4].map((i) => lastUser(t, i).includes(ask))).toEqual([true, false, true, false, true]);
    expect(lastUser(t, 0)).toContain("[Tom Arden held back and left the next move to the others. In this reply, have one of them take it:");
    expect(lastUser(t, 0)).toContain("Keep to the past tense.");
    // A player who waits is not handed what the others hide.
    expect(lastUser(t, 0)).toContain("What they were hiding stayed hidden for now.");
    const { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages.filter((m: any) => m.role === "assistant").map((m: any) => m.debug.nudgeKind)).toEqual(["lead", undefined, "lead", undefined, "lead"]);
    expect(messages.some((m: any) => m.content.includes(ask))).toBe(false);
  });

  test("not when the world turns pacing off", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { nudge: false } });
    await play(t, ["I wait."]);
    expect(lastUser(t, 0)).not.toContain(ask);
  });
});

describe("a player who keeps asking", () => {
  const ask = "make something give";
  type App = Awaited<ReturnType<typeof sampleApp>>;
  const lastUser = (t: App, call: number) => t.provider.streamCalls[call]!.messages.at(-1)!.content;
  const play = async (t: App, texts: string[]) => {
    for (const [i, text] of texts.entries()) {
      t.provider.narration.push(`Mara gave answer number ${t.provider.streamCalls.length + i + 1} and no more.`);
      await t.turn(`/api/sessions/${t.sessionId}/turn`, { text });
    }
  };
  const q = (n: number) => Array.from({ length: n }, (_, i) => `"Why was the lamp dark, Miss Venn?" I ask, for time number ${i + 1}.`);

  test("the third question in a row asks for something to give, and the request is not repeated at once", async () => {
    const t = await sampleApp();
    await play(t, q(7));
    // Questions about the dark lamp come back to what the keeper hides, so the press goes on every other turn.
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => lastUser(t, i).includes(ask))).toEqual([false, false, true, false, true, false, true]);
    expect(lastUser(t, 2)).toContain("[Again Tom Arden pressed for an answer. In this reply, make something give: Mara Venn let go of this one thing");
    expect(lastUser(t, 2)).toContain("Keep to the past tense.");

    const { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages.filter((m: any) => m.role === "assistant").map((m: any) => m.debug.nudged === true)).toEqual([false, false, true, false, true, false, true]);
    // The request is sent to the model and never stored in the chat.
    expect(messages.some((m: any) => m.content.includes(ask))).toBe(false);
  });

  test("a message that does something else breaks the run", async () => {
    const t = await sampleApp();
    // Questions about nothing anyone is hiding, so that only the run of questions is counted here.
    const other = (n: number) => Array.from({ length: n }, (_, i) => `"How old is the tower, Miss Venn?" I ask, for time number ${i + 1}.`);
    await play(t, [...other(2), "I get up and look out of the window at the gulls.", ...other(2)]);
    expect([0, 1, 2, 3, 4].some((i) => lastUser(t, i).includes(ask))).toBe(false);
    await play(t, other(1));
    expect(lastUser(t, 5)).toContain(ask);
    // Questions that come back to nothing anyone hides draw nothing of it out.
    expect(lastUser(t, 5)).toContain("[Three times in a row Tom Arden pressed for an answer.");
    expect(lastUser(t, 5)).not.toContain("let go of this one thing");
  });

  test("nothing is asked when the world turns it off, and it does not need the record to be kept", async () => {
    const off = await sampleApp();
    await off.json("PATCH", `/api/worlds/${off.worldId}`, { settings: { nudge: false } });
    await play(off, q(3));
    expect(lastUser(off, 2)).not.toContain(ask);

    const unread = await sampleApp();
    await unread.json("PATCH", `/api/worlds/${unread.worldId}`, { settings: { extraction: "off" } });
    await play(unread, q(3));
    expect(lastUser(unread, 2)).toContain(ask);
  });

  test("the request is cleaned out of a reply that copies it", () => {
    const { world, entities } = sampleWorld();
    const ctx = assembleContext({ world, template, entities, history: [{ role: "user", content: "I wait." }], corrections: [], nudge: true });
    const echoed = `[Three times in a row Tom Arden pressed for an answer. In this reply, make something give: have a character let go of part of what they were hiding.]\n\nMara put the mug down.`;
    expect(stripEcho(echoed, ctx.rules)).toBe("Mara put the mug down.");
  });

  test("secrets are shown as something to give up in order, and wants is part of a character", async () => {
    const t = await sampleApp();
    await play(t, ["I wait."]);
    const system = t.provider.streamCalls[0]!.messages[0]!.content;
    expect(system).toContain("given up one piece at a time, in the order written here");
    expect(system).toContain("wants: to get Arden off the rock");
    // The notes to the narrator carry no present-tense verbs, which it would copy into the story.
    expect(system).not.toMatch(/they (do not|deny|dodge|give|let go)/);
  });
});

describe("what the reader is shown of a secret", () => {
  test("the reader keeps its own plain note, and is not told how the narrator should play the secret", () => {
    const { world, entities } = sampleWorld();
    const sent = buildExtractionRequest({ model: "m", world, template, entities, userText: "I ask about Tuesday.", replyText: "Mara said nothing." })
      .request.messages.map((m) => m.content)
      .join("\n");
    expect(sent).toContain("secrets (hidden: they do not say this aloud or admit it unless the story forces it out of them)");
    expect(sent).not.toContain("given up one piece at a time");
  });
});

describe("the tense of the narration", () => {
  const past = 'Mara Venn looked at the log and said nothing. She turned the mug in her hands. "It is what it is," she said. The range ticked.';
  const present = 'Mara Venn looks at the log and says nothing. She turns the mug in her hands. "It was a fault," she says. The range ticks.';

  test("is judged outside quoted speech, and only when it is clear", () => {
    expect(narratedTense(past)).toBe("past");
    expect(narratedTense(present)).toBe("present");
    // Speech in the other tense does not count, and neither does a reply too short to tell.
    expect(narratedTense('"I was there. I saw it. It was dark and he was gone," she says.')).toBeUndefined();
    expect(narratedTense("Mara nods.")).toBeUndefined();
    expect(narratedTense("Mara looked up and says it again. She turned, then shakes her head.")).toBeUndefined();
  });

  test("the note to the narrator ends on the tense, with a verb in each form", () => {
    const style = "Narrate in third person, past tense.";
    const first = assemble([{ role: "user", content: "I sit down." }], { style }).messages.at(-1)!.content;
    expect(first.endsWith("do not offer choices. Past tense throughout (she said, she looked), never the present (she says, she looks).]")).toBe(true);
    const presentStyle = assemble([{ role: "user", content: "I sit down." }], { style: "Narrate in second person, present tense." }).messages.at(-1)!.content;
    expect(presentStyle.endsWith("Present tense throughout (she says, she looks), never the past (she said, she looked).]")).toBe(true);
    // A model that copies the reminder into its reply has it cleaned out again.
    const ctx = assemble([{ role: "user", content: "I sit down." }], { style });
    expect(stripEcho(`[Past tense throughout (she said, she looked), never the present (she says, she looks).]\n\n${past}`, ctx.rules)).toBe(past);
    const unnamed = assemble([{ role: "user", content: "I sit down." }], { style: "Keep it short." }).messages.at(-1)!.content;
    expect(unnamed).not.toContain("tense throughout");
  });

  test("a reply in the wrong tense is written once more, and the first try is kept in the debug record", async () => {
    const t = await sampleApp();
    t.provider.narration.push(present, past);
    const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I sit down." });
    expect(events.some((e) => e.type === "restart")).toBe(true);
    expect(t.provider.streamCalls).toHaveLength(2);
    expect(t.provider.streamCalls[1]!.messages.at(-1)!.content).toContain("[That reply was in the present tense. The same moment again, in the past tense throughout.]");
    const { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    const reply = messages.at(-1);
    expect(reply.content).toBe(past);
    expect(reply.debug.regenerated.previous).toBe(present);
    expect(reply.debug.regenerated.reason).toContain("present tense");
  });

  test("a reply in the right tense, or in a world whose style names no tense, is left alone", async () => {
    const t = await sampleApp();
    t.provider.narration.push(past);
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I sit down." });
    expect(t.provider.streamCalls).toHaveLength(1);

    const free = await sampleApp();
    await free.json("PATCH", `/api/worlds/${free.worldId}`, { style: "Keep it short." });
    free.provider.narration.push(present);
    await free.turn(`/api/sessions/${free.sessionId}/turn`, { text: "I sit down." });
    expect(free.provider.streamCalls).toHaveLength(1);
  });
});

describe("a narrator that speaks for the player", () => {
  const mara = 'Mara Venn looked at the range. "It failed," she said. Her hand shook.';

  test("a quoted line given to the player by name ends the reply there", () => {
    expect(cutPlayerSpeech(`${mara}\n\n"Why?" Tom Arden asked. He leaned in.\n\n"No reason," she said.`, "Tom Arden")).toBe(mara);
    expect(cutPlayerSpeech(`${mara} "Is that so?" said Tom. She shrugged.`, "Tom Arden")).toBe(mara);
    expect(cutPlayerSpeech(`${mara} Arden said quietly, "Go on." She did.`, "Tom Arden")).toBe(mara);
    expect(cutPlayerSpeech(`${mara} \u201cWhy?\u201d Tom asks gently.`, "Tom Arden")).toBe(mara);
  });

  test("what the player's character did just before the line goes with it", () => {
    expect(cutPlayerSpeech(`${mara} Arden shook his head. He looked up at her. "Not like this," he said.`, "Tom Arden", "he")).toBe(mara);
  });

  test("someone else's line, and a mention of the player, are left alone", () => {
    const other = `${mara} "Why?" Ilse asked. "Tell Tom the truth," she said to Mara.`;
    expect(cutPlayerSpeech(other, "Tom Arden")).toBe(other);
    const about = `${mara} She said nothing more to Tom Arden, and Tom Arden's tea went cold.`;
    expect(cutPlayerSpeech(about, "Tom Arden")).toBe(about);
    // The opening may repeat what the player just said; it is not a reason to throw the reply away.
    const echo = '"Why?" Tom Arden asked. Mara Venn looked at the range. "It failed," she said.';
    expect(playerSpeaksAt(echo, "Tom Arden")).toBe(-1);
    expect(cutPlayerSpeech("She waited.", undefined)).toBe("She waited.");
  });

  test('"he said" counts only when "he" can be nobody else', () => {
    const line = `${mara} "Maybe so," he said. "Show me the mechanism."`;
    expect(cutPlayerSpeech(line, "Tom Arden")).toBe(line);
    expect(cutPlayerSpeech(line, "Tom Arden", "he")).toBe(mara);

    const who = (name: string, data: Record<string, unknown>) => ({ id: name, worldId: "w", type: "character", name, data }) as any;
    const tom = who("Tom Arden", { description: "A surveyor in his thirties." });
    const maraE = who("Mara Venn", { pronouns: "she" });
    const jory = who("Jory Brandt", { description: "A smuggler, quick with his hands." });
    const stranger = who("The Pilot", {});
    expect(pronounOf(tom)).toBe("he");
    expect(pronounOf(maraE)).toBe("she");
    expect(pronounOf(stranger)).toBeUndefined();
    expect(pronounOf(who("Sam", { pronouns: "they", description: "He said so." }))).toBeUndefined();
    const all = [tom, maraE, jory, stranger];
    expect(onlyPronoun(tom, all, new Set(["Mara Venn"]), line)).toBe("he");
    // Another "he" in the scene, one named in the reply, or someone unknown, and the pronoun proves nothing.
    expect(onlyPronoun(tom, all, new Set(["Mara Venn", "Jory Brandt"]), line)).toBeUndefined();
    expect(onlyPronoun(tom, all, new Set(["Mara Venn"]), `${line} Jory laughed.`)).toBeUndefined();
    expect(onlyPronoun(tom, all, new Set(["Mara Venn", "The Pilot"]), line)).toBeUndefined();
    expect(onlyPronoun(tom, all, new Set(), "Nobody else is here.")).toBeUndefined();
  });

  test("in a turn, the reply is ended at the player's line and the rest is never stored", async () => {
    const t = await sampleApp();
    t.provider.narration.push(`${mara}\n\n"Why?" he asked. "Tell me."\n\n"I put it out myself," Mara Venn said.`);
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I sit down." });
    const { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages.at(-1).content).toBe(mara);

    // With the world's setting off, the reply is kept whole.
    const off = await sampleApp();
    await off.json("PATCH", `/api/worlds/${off.worldId}`, { settings: { stopAtPlayer: false } });
    const whole = `${mara}\n\n"Why?" he asked. "Tell me."`;
    off.provider.narration.push(whole);
    await off.turn(`/api/sessions/${off.sessionId}/turn`, { text: "I sit down." });
    expect((await off.json("GET", `/api/sessions/${off.sessionId}`)).messages.at(-1).content).toBe(whole);
  });
});

describe("example lines for a character's voice", () => {
  test("the narrator is shown them one to a line, with the caution; the reader is not shown them at all", async () => {
    const t = await sampleApp();
    t.provider.narration = ["Mara said nothing."];
    t.provider.extraction = [{ changes: [] }];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I sit down." });
    const system = t.provider.streamCalls[0]!.messages[0]!.content;
    expect(system).toContain(
      'example lines (samples of the voice, for its rhythm and choice of words. Not said in the story, and never to be reused word for word):\n  "Lamp was lit. That was my end of it, Arden."\n  "Ask the sea.',
    );
    const reader = t.provider.chatCalls.map((c) => c.messages.map((m) => m.content).join("\n")).join("\n");
    expect(reader).toContain("Mara Venn");
    expect(reader).not.toContain("Lamp was lit");
    expect(reader).not.toContain("example lines");
  });

  test("no more than five are shown, and quotation marks typed around a line are not doubled", async () => {
    const t = await sampleApp();
    await t.json("POST", `/api/worlds/${t.worldId}/changes`, {
      changes: [{ op: "set", entityId: t.id("Mara Venn"), field: "voice", value: ['"One."', "\u201cTwo.\u201d", "Three.", " ", "Four.", "Five.", "Six."] }],
    });
    t.provider.narration = ["Mara said nothing."];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I sit down." });
    const system = t.provider.streamCalls[0]!.messages[0]!.content;
    expect(system).toContain('  "One."\n  "Two."\n  "Three."\n  "Four."\n  "Five."');
    expect(system).not.toContain("Six.");
  });
});

describe("a direction for one reply", () => {
  test("it rides with the newest message, after the rules, and is gone on the next turn", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { extraction: "off" } });
    t.provider.narration.push("Mara Venn slammed the log shut.", "Mara Venn said nothing more.");
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about Tuesday.", direction: "  Make her [angrier]\nthis time.  " });
    const sent = t.provider.streamCalls[0]!.messages.at(-1)!.content;
    // After the player's own words and the standing rules, as the last thing the narrator reads.
    expect(sent).toStartWith("I ask about Tuesday.\n\n[");
    expect(sent).toEndWith("never the present (she says, she looks).]\n\n[A request for this one reply, from outside the story: Make her angrier this time.]");
    let { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages.at(-1).debug.direction).toBe("Make her angrier this time.");
    // The story itself keeps no trace of it.
    expect(messages.map((m: any) => m.content).join(" ")).not.toContain("angrier");

    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait." });
    expect(t.provider.streamCalls[1]!.messages.map((m) => m.content).join(" ")).not.toContain("angrier");
    ({ messages } = await t.json("GET", `/api/sessions/${t.sessionId}`));
    expect(messages.at(-1).debug.direction).toBeUndefined();
  });

  test("regenerate takes one too, and an empty or wrong-shaped one is no direction at all", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { extraction: "off" } });
    t.provider.narration.push("Mara Venn shrugged.", "Ilse Brandt came in from the stage, dripping.", "Mara Venn shrugged again.");
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about Tuesday.", direction: "   " });
    expect(t.provider.streamCalls[0]!.messages.at(-1)!.content).not.toContain("A request for this one reply");
    await t.turn(`/api/sessions/${t.sessionId}/regenerate`, { direction: "Bring Ilse in." });
    expect(t.provider.streamCalls[1]!.messages.at(-1)!.content).toContain("[A request for this one reply, from outside the story: Bring Ilse in.]");
    let { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages.at(-1).content).toBe("Ilse Brandt came in from the stage, dripping.");
    expect(messages.at(-1).debug.direction).toBe("Bring Ilse in.");
    await t.turn(`/api/sessions/${t.sessionId}/regenerate`, { direction: 42 });
    expect(t.provider.streamCalls[2]!.messages.at(-1)!.content).not.toContain("A request for this one reply");
    expect(cleanDirection("x".repeat(900))!.length).toBe(400);
    expect(cleanDirection(undefined)).toBeUndefined();
  });
});

describe("choosing who answers", () => {
  test("the narrator is asked, for that reply alone", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { extraction: "off" } });
    t.provider.narration.push("Ilse Brandt laughed from the doorway.", "Mara Venn said nothing.");
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask what happened on Tuesday.", speaker: t.id("Ilse Brandt"), direction: "She is in a hurry." });
    const sent = t.provider.streamCalls[0]!.messages.at(-1)!.content;
    // Ilse is down at the landing stage, so she has to come in first.
    expect(sent).toEndWith(
      "[A request for this one reply, from outside the story: Ilse Brandt arrives and is the one who answers. Begin the reply with Ilse Brandt coming in. She is in a hurry.]",
    );
    let { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages.at(-1).debug.speaker).toBe("Ilse Brandt");

    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait." });
    expect(t.provider.streamCalls[1]!.messages.at(-1)!.content).not.toContain("A request for this one reply");
    ({ messages } = await t.json("GET", `/api/sessions/${t.sessionId}`));
    expect(messages.at(-1).debug.speaker).toBeUndefined();
  });

  test("the player's own character, a thing, or a made-up id is no choice at all", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { extraction: "off" } });
    for (const speaker of [t.id("Tom Arden"), t.id("Brass Key"), "nobody", 7, null]) {
      t.provider.narration.push("Mara Venn shrugged.");
      const at = t.provider.streamCalls.length;
      await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask again.", speaker });
      expect(t.provider.streamCalls[at]!.messages.at(-1)!.content).not.toContain("A request for this one reply");
    }
    t.provider.narration.push("Mara Venn spoke at last.");
    await t.turn(`/api/sessions/${t.sessionId}/regenerate`, { speaker: t.id("Mara Venn") });
    expect(t.provider.streamCalls.at(-1)!.messages.at(-1)!.content).toContain("[A request for this one reply, from outside the story: Mara Venn to answer, with the reply opening on Mara Venn's own words or action.]");
  });
});
