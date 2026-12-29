import { describe, expect, test } from "bun:test";
import { nameBySide, sameLine, speakersOf, stitch, type ChatLine } from "../src/shared/transcript.ts";
import { sameByWords, transcriptMessages, transcriptSketch, MAX_IMPORT_SKETCH } from "../src/server/builder.ts";
import { wire } from "../src/server/providers/openai-compat.ts";
import { testApp } from "./helpers.ts";

const L = (speaker: string, text: string): ChatLine => ({ speaker, text });
/** A one-pixel PNG, as a screenshot stand-in. */
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("joining screenshots", () => {
  test("the lines two pages share are kept once, the fuller reading of each", () => {
    const one = [L("Mara", "The light went out on Tuesday."), L("Tom", "Who was on watch?"), L("Mara", "*She looks away.* I was, but I was")];
    const two = [L("Mara", "*She looks away.* I was, but I was asleep by then, I swear it."), L("Tom", "Then who put it out?")];
    const { lines, repeated } = stitch([one, two]);
    expect(repeated).toBe(1);
    expect(lines).toEqual([L("Mara", "The light went out on Tuesday."), L("Tom", "Who was on watch?"), L("Mara", "*She looks away.* I was, but I was asleep by then, I swear it."), L("Tom", "Then who put it out?")]);
  });

  test("an overlap of several lines, and pages with none", () => {
    const a = [L("A", "one one one one"), L("B", "two two two two"), L("A", "three three three")];
    const b = [L("B", "two two two two"), L("A", "three three three"), L("B", "four four four four")];
    const c = [L("A", "five five five five")];
    expect(stitch([a, b, c])).toEqual({ lines: [...a, L("B", "four four four four"), L("A", "five five five five")], repeated: 2 });
  });

  test("the same words from someone else, or a short reply said twice, are not a repeat", () => {
    expect(sameLine(L("Mara", "Yes."), L("Tom", "Yes."))).toBe(false);
    expect(sameLine(L("Mara", "Yes, it was."), L("", "yes it was"))).toBe(true);
    expect(sameLine(L("Mara", "Yes"), L("Mara", "Yes, and then the lamp went dark and nobody came."))).toBe(false);
    // "Yes." at the end of one page and the start of the next is one line; said again later, it is kept.
    const { lines } = stitch([[L("Tom", "Yes."), L("Mara", "Go on then.")], [L("Tom", "Yes.")]]);
    expect(lines.length).toBe(3);
  });

  // These come from a real run of GLM-4.6V Flash on three screenshots of one chat.
  test("what a real model got wrong: a name on one page and none on the next, a scrap at the top, one bubble read as two", () => {
    const S = (speaker: string, side: "left" | "right", text: string): ChatLine => ({ speaker, side, text });
    const pages = [
      [
        S("Rhea", "left", "'Calling it?' She squints into the dark. 'Nobody has lived there since the Lantern Guild burned their own tower down.'"),
        S("Juniper", "right", "Then who lit the beacon on top of it?"),
        S("Rhea", "left", "Juniper points at a steady green light, far too calm for a storm like this."),
      ],
      [
        S("Rhea", "left", "their own tower down."),
        S("", "right", '"Then who lit the beacon on top of it?" Juniper points at a steady green light, far too calm for a storm like this.'),
        S("Rhea", "left", "Rhea goes very still. 'Green. The Guild's colour.'"),
        S("", "right", "Juniper hammers on the engine room hatch."),
      ],
      [S("Juniper", "right", "Juniper hammers on the engine room hatch."), S("Rhea", "left", "Rhea grins. 'We land on the mountain.'")],
    ];
    const { lines } = stitch(pages);
    const named = nameBySide(lines);
    expect(named.map((l) => [l.speaker, l.text.slice(0, 24)])).toEqual([
      ["Rhea", "'Calling it?' She squint"],
      ["Juniper", '"Then who lit the beacon'],
      ["Rhea", "Rhea goes very still. 'G"],
      ["Juniper", "Juniper hammers on the e"],
      ["Rhea", "Rhea grins. 'We land on "],
    ]);
  });

  test("a side with no name anywhere is left for the author to name", () => {
    const lines = nameBySide([
      { speaker: "Rhea", side: "left", text: "a" },
      { speaker: "", side: "right", text: "b" },
    ]);
    expect(lines.map((l) => l.speaker)).toEqual(["Rhea", "right"]);
  });

  test("speakers, most lines first", () => {
    expect(speakersOf([L("Mara", "a"), L("Tom", "b"), L("Mara", "c"), L("", "d")])).toEqual([
      { name: "Mara", lines: 2 },
      { name: "Tom", lines: 1 },
    ]);
  });
});

describe("an imported chat in a draft", () => {
  test("the sketch is every line, and a long chat keeps its start and more of its end", () => {
    const short = transcriptSketch([L("Tom", "Hello."), L("Mara", "Sit.\n\nNow.")], "Tom");
    expect(short).toContain("The author plays Tom.");
    expect(short).toContain("Tom: Hello.\nMara: Sit. Now.");
    const long = Array.from({ length: 400 }, (_, i) => L(i % 2 ? "Mara" : "Tom", `Line ${i} of the chat, with a few words more.`));
    const sketch = transcriptSketch(long, "Tom");
    expect(sketch.length).toBeLessThanOrEqual(MAX_IMPORT_SKETCH);
    expect(sketch).toContain("Tom: Line 0 of the chat");
    expect(sketch).toContain("Mara: Line 399 of the chat");
    expect(sketch).toContain("[…]");
  });

  test("woven in, the author's lines are theirs and the rest the narrator's, lines in a row joined", () => {
    expect(transcriptMessages([L("Mara", "a"), L("Mara", "b"), L("tom", "c"), L("Mara", "d")], "Tom")).toEqual([
      { role: "assistant", content: "a\n\nb" },
      { role: "user", content: "c" },
      { role: "assistant", content: "d" },
    ]);
    // With two others speaking, each of their lines says who.
    expect(transcriptMessages([L("Mara", "a"), L("Ilse", "b"), L("Tom", "c")], "Tom")).toEqual([
      { role: "assistant", content: "Mara: a\n\nIlse: b" },
      { role: "user", content: "c" },
    ]);
  });

  test("a name with a title or surname added is the same person, by whole words", () => {
    expect(sameByWords("Old Barnaby", "Barnaby")).toBe(true);
    expect(sameByWords("Rhea", "Captain Rhea Solano")).toBe(true);
    expect(sameByWords("Mount Verrow", "Verrow")).toBe(true);
    expect(sameByWords("Ann", "Ann Lee")).toBe(false);
    expect(sameByWords("Barnaby", "Barnabyson")).toBe(false);
    expect(sameByWords("Tom", "Tom")).toBe(false);
  });

  test("a picture goes to the model server as an image part after the text", () => {
    expect(wire({ role: "user", content: "Copy it.", images: [PNG] })).toEqual({
      role: "user",
      content: [
        { type: "text", text: "Copy it." },
        { type: "image_url", image_url: { url: PNG } },
      ],
    });
    expect(wire({ role: "user", content: "Plain." })).toEqual({ role: "user", content: "Plain." });
  });
});

describe("the screenshot routes", () => {
  test("reading needs a model chosen for pictures, and a picture", async () => {
    const t = testApp();
    let res = await t.call("POST", "/api/screens/read", { image: PNG });
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error).toContain("Choose a model that reads images");
    await t.json("PUT", "/api/settings", { visionModel: "glm-4.6v-flash" });
    res = await t.call("POST", "/api/screens/read", { image: "data:text/html;base64,PGI+" });
    expect(res.status).toBe(400);
    expect(t.provider.chatCalls).toEqual([]);
  });

  test("reads a screenshot with the picture model and gives back its lines", async () => {
    const t = testApp();
    await t.json("PUT", "/api/settings", { chatModel: "test-model", visionModel: "glm-4.6v-flash" });
    t.provider.screens.push({ messages: [{ speaker: " Mara ", text: "Sit down." }, { speaker: "right", text: "Thanks." }, { speaker: "Mara", text: "  " }] });
    const read = await t.json("POST", "/api/screens/read", { image: PNG });
    expect(read.lines).toEqual([{ ...L("Mara", "Sit down."), side: "" }, { ...L("right", "Thanks."), side: "" }]);
    const call = t.provider.chatCalls[0]!;
    expect(call.model).toBe("glm-4.6v-flash");
    expect(call.messages[1]!.images).toEqual([PNG]);
  });

  test("a screenshot that gives fewer than two messages is read once more, and the fuller reading kept", async () => {
    const t = testApp();
    await t.json("PUT", "/api/settings", { chatModel: "test-model", visionModel: "glm-4.6v-flash" });
    t.provider.screens.push({ messages: [{ speaker: "Mara", side: "left", text: "down." }] });
    t.provider.screens.push({ messages: [{ speaker: "Mara", side: "left", text: "down." }, { speaker: "", side: "right", text: "Who was on watch?" }] });
    const read = await t.json("POST", "/api/screens/read", { image: PNG });
    expect(read.lines.length).toBe(2);
    expect(t.provider.chatCalls.length).toBe(2);
    expect(t.provider.chatCalls[1]!.temperature).toBeGreaterThan(t.provider.chatCalls[0]!.temperature!);
  });

  test("a chat becomes a draft, then a world whose session is the chat so far", async () => {
    const t = testApp();
    await t.json("PUT", "/api/settings", { chatModel: "test-model" });
    const transcript = [L("Mara", "The light went out on Tuesday."), L("Tom", "Who was on watch?"), L("Mara", "I was.")];
    const res = await t.call("POST", "/api/builder", { transcript, player: "Ilse" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error).toContain("Choose which speaker in the chat is you");

    t.provider.builder.sketch.push({ facts: [{ fact: "The light went out on Tuesday.", quote: "The light went out on Tuesday" }], names: [], questions: [] });
    let draft = await t.json("POST", "/api/builder", { transcript, player: "Tom" });
    expect(draft.player).toBe("Tom");
    expect(draft.facts.map((f: any) => f.text)).toEqual(["The light went out on Tuesday."]);
    expect(JSON.stringify(t.provider.chatCalls.at(-1)!.messages)).toContain("in which they are Tom");

    t.provider.builder.outline.push({
      title: "Greywick Light",
      premise: "A lighthouse.",
      truth: "Mara lied.",
      player: "Mara",
      time_of_day: "night",
      characters: [{ name: "Mara", role: "The keeper." }],
      locations: [{ name: "Lamp Room", role: "Where it went dark." }],
      items: [],
      threads: [],
      lore: [],
    });
    draft = await t.json("POST", `/api/builder/${draft.id}/outline`, {});
    // The model said Mara; the author said Tom, and the author wins.
    expect(draft.player).toBe("Tom");
    expect(draft.pieces.some((p: any) => p.name === "Tom")).toBe(true);

    const woven = await t.json("POST", `/api/builder/${draft.id}/weave`, {});
    const story = await t.json("GET", `/api/sessions/${woven.sessionId}`);
    const messages = (story.messages ?? story).map((m: any) => [m.role, m.content]);
    expect(messages).toEqual([
      ["assistant", "The light went out on Tuesday."],
      ["user", "Who was on watch?"],
      ["assistant", "I was."],
    ]);
    expect(woven.world.settings.openings).toEqual([]);
    expect(woven.entities.find((e: any) => e.id === woven.world.playerId)?.name).toBe("Tom");
  });
});
