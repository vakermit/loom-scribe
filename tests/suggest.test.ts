import { describe, expect, test } from "bun:test";
import { inventsName, parseSuggestions, sendable, tidyQuotes } from "../src/server/suggest.ts";
import { sampleApp } from "./helpers.ts";

describe("reading the model's suggestions", () => {
  test("numbered lines, in several styles of numbering", () => {
    expect(parseSuggestions('1. I ask her again.\n2) I go to the window.\n3: "Tea?" I say.')).toEqual(["I ask her again.", "I go to the window.", '"Tea?" I say.']);
  });
  test("bullets, bold labels and chatter around them", () => {
    expect(parseSuggestions("Here are three ideas:\n\n- **Presses:** I ask her again.\n- Another way round: I go and find Ilse.\n- I pick up the key.\n\nHope that helps!")).toEqual(["I ask her again.", "I go and find Ilse.", "I pick up the key."]);
  });
  test("a suggestion wrapped whole in quotes loses them; a spoken line keeps its own", () => {
    expect(parseSuggestions('1. "I walk to the door."\n2. "Who was it?" I ask.')).toEqual(["I walk to the door.", '"Who was it?" I ask.']);
  });
  test("no more than three, no repeats, nothing from prose alone", () => {
    expect(parseSuggestions("1. I wait.\n2. I wait.\n3. I leave.\n4. I sing.\n5. I shout.")).toEqual(["I wait.", "I leave.", "I sing."]);
    expect(parseSuggestions("You could ask her again or leave.")).toEqual([]);
  });
  test("a model that thinks first has its thinking left out", () => {
    expect(parseSuggestions("<think>1. not this</think>\n1. I ask her again.")).toEqual(["I ask her again."]);
  });
});

describe("quotation marks the model added round its own idea", () => {
  test.each([
    ['""Where were you?" I ask."', '"Where were you?" I ask.'],
    ['""The board has a right to inspect," I say firmly, still holding out my hand.', '"The board has a right to inspect," I say firmly, still holding out my hand.'],
    ['"I walk to the door."', "I walk to the door."],
    ['"I lean forward in my chair."What do you have to hide?"', 'I lean forward in my chair. "What do you have to hide?"'],
    ['"Who was it?" I ask.', '"Who was it?" I ask.'],
    ['"I see," I say calmly, taking a seat.', '"I see," I say calmly, taking a seat.'],
    ['I reach for the key. "The only spare?" I ask.', 'I reach for the key. "The only spare?" I ask.'],
    ["I go to the window.", "I go to the window."],
  ])("%s", (raw, want) => expect(tidyQuotes(raw)).toBe(want));
});

describe("what is kept", () => {
  const story = 'Mara Venn looked up from the range. "Lamp was lit," she said. Tom Arden set his bag down on Tuesday.';
  test("a name the story never showed is an invention", () => {
    expect(inventsName("I ask whether Mr Greaves saw anything on his rounds.", story)).toBe(true);
    expect(inventsName('"Mara, is your assistant, Aiden, about?" I ask.', story)).toBe(true);
  });
  test("names from the story, sentence openings, days and I are not", () => {
    expect(inventsName('I ask Mara about Tuesday. Then I wait. "Tea?" I say.', story)).toBe(false);
    expect(inventsName("I pick up Mara's spoon.", story)).toBe(false);
    expect(inventsName('"Lamp was lit, you say. Show me," I tell her.', story)).toBe(false);
  });
  test("a move begins with I or with a spoken line; an instruction is not a move", () => {
    expect(sendable("I go to the window.")).toBe(true);
    expect(sendable('"Tea?" I say.')).toBe(true);
    expect(sendable("Ask her about the log.")).toBe(false);
    expect(sendable("Insist on seeing it.")).toBe(false);
  });
});

describe("asking for a move", () => {
  test("instructions and inventions are passed over and the next good ones taken", async () => {
    const t = await sampleApp();
    t.provider.narration = ['Mara Venn looked up from the range. "Lamp was lit," she said.'];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about the lamp." });
    t.provider.extraction = ["1. Ask her again.\n2. I ask her again.\n3. I go and find Aiden the assistant.\n4. I look at the range.\n5. \"Tea?\" I say."];
    expect((await t.json("POST", `/api/sessions/${t.sessionId}/suggest`, {})).suggestions).toEqual(["I ask her again.", "I look at the range.", '"Tea?" I say.']);
  });

  const ready = async () => {
    const t = await sampleApp();
    t.provider.narration = ['Mara Venn looked up from the range. "Lamp was lit," she said.'];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about the lamp." });
    return t;
  };

  test("three ideas come back, and nothing is added to the story or the record", async () => {
    const t = await ready();
    const before = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.length;
    t.provider.extraction = ["1. I ask to see the log.\n2. I go down to the landing stage.\n3. I put the kettle on."];
    const got = await t.json("POST", `/api/sessions/${t.sessionId}/suggest`, {});
    expect(got.suggestions).toEqual(["I ask to see the log.", "I go down to the landing stage.", "I put the kettle on."]);
    expect((await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.length).toBe(before);
  });

  test("the model sees the story and the scene, and none of what the characters hide", async () => {
    const t = await ready();
    t.provider.extraction = ["1. I wait."];
    await t.json("POST", `/api/sessions/${t.sessionId}/suggest`, {});
    const asked = t.provider.chatCalls.at(-1)!.messages.map((m) => m.content).join("\n");
    expect(asked).toContain("Tom Arden is the player's character.");
    expect(asked).toContain("Narrator: Mara Venn looked up from the range.");
    expect(asked).toContain("Tom Arden: I ask about the lamp.");
    expect(asked).toContain("With: Mara Venn");
    // Mara's secrets, from the sample world's record.
    expect(asked).not.toContain("Jory");
    expect(asked).not.toContain("brandy");
    expect(asked).not.toContain("put it out herself");
  });

  test("refused before the story starts, and while the player's message waits for its reply", async () => {
    const t = await sampleApp();
    expect((await t.call("POST", `/api/sessions/${t.sessionId}/suggest`, {})).status).toBe(400);
    t.provider.streamError = "server down";
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about the lamp." }).catch(() => {});
    const res = await t.call("POST", `/api/sessions/${t.sessionId}/suggest`, {});
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("waiting for its reply");
  });

  test("an answer with nothing usable in it is an error the player can act on", async () => {
    const t = await ready();
    t.provider.extraction = ["I'm not sure what you mean."];
    const res = await t.call("POST", `/api/sessions/${t.sessionId}/suggest`, {});
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("The model gave nothing usable. Try again.");
  });
});
