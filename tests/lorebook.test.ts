import { describe, expect, test } from "bun:test";
import { MAX_LOREBOOK_ENTRIES, parseLorebook } from "../src/server/lorebook.ts";
import { sampleApp } from "./helpers.ts";

const bytes = (o: unknown) => new TextEncoder().encode(typeof o === "string" ? o : JSON.stringify(o));

/** The shape SillyTavern's World Info screen exports: entries keyed by number. */
const worldInfo = {
  entries: {
    "0": { uid: 0, key: ["Saltmarsh", "the marsh"], keysecondary: [], comment: "Saltmarsh", content: "Saltmarsh floods twice a day. {{user}} has been warned.", constant: false, selective: true, disable: false },
    "1": { uid: 1, key: [], comment: "Laws of the rock", content: "Nobody lights a fire on the rock after dark.", constant: true, disable: false },
    "2": { uid: 2, key: ["wreckers"], keysecondary: ["lantern"], comment: "", content: "Wreckers show false lights.", selective: true, disable: false },
    "3": { uid: 3, key: ["ghost"], comment: "Switched off", content: "Not used.", disable: true },
    "4": { uid: 4, key: ["/drown(ed|ing)/i"], comment: "A pattern", content: "The drowned come back." },
    "5": { uid: 5, key: ["empty"], comment: "Nothing in it", content: "   " },
    "6": { uid: 6, key: [], comment: "No keys", content: "Never shown." },
    "7": { uid: 7, key: ["tide", "/ebb.*/", "tide"], comment: "Saltmarsh", content: `${"The tide table. ".repeat(100)}` },
  },
};

describe("reading a lorebook file", () => {
  test("a SillyTavern world-info file becomes lore entries, and the notes say what was left out", () => {
    const r = parseLorebook(bytes(worldInfo), { playerName: "Tom Arden" });
    expect(r.entities.map((e) => [e.name, e.data!.keywords, e.data!.always])).toEqual([
      ["Saltmarsh", ["Saltmarsh", "the marsh"], undefined],
      ["Laws of the rock", [], true],
      ["wreckers", ["wreckers"], undefined],
      ["Saltmarsh (2)", ["tide"], undefined],
    ]);
    expect(r.entities[0]!.data!.text).toBe("Saltmarsh floods twice a day. Tom Arden has been warned.");
    expect((r.entities[3]!.data!.text as string).length).toBe(1200);
    expect(r.notes).toEqual([
      "Some entries were skipped: 1 disabled, 1 with no content, 1 with no keys, 1 whose keys are patterns, not words.",
      "1 entry was cut to 1200 characters.",
      expect.stringContaining("1 always-on entry is marked Always in view"),
      expect.stringContaining("1 entry needs a second keyword as well in the original"),
    ]);
  });

  test("a character book, a card with a book in it, and other tools' exports are read the same way", () => {
    const book = { name: "Greywick", entries: [{ keys: ["lamp"], content: "The lamp burns whale oil.", name: "The lamp", enabled: true }, { keys: "oil, wick", content: "Oil comes monthly.", enabled: true }] };
    expect(parseLorebook(bytes(book))).toMatchObject({ name: "Greywick", entities: [{ name: "The lamp" }, { name: "oil", data: { keywords: ["oil", "wick"] } }] });
    expect(parseLorebook(bytes({ spec: "chara_card_v2", data: { name: "Fenn", character_book: book } })).entities).toHaveLength(2);
    const novelai = { lorebookVersion: 4, entries: [{ text: "The harbour is closed in winter.", displayName: "Harbour", keys: ["harbour"], enabled: true }, { text: "Always true.", displayName: "Rule", keys: [], forceActivation: true }] };
    expect(parseLorebook(bytes(novelai)).entities.map((e) => [e.name, e.data!.always])).toEqual([["Harbour", undefined], ["Rule", true]]);
    const agnai = { kind: "memory", name: "Book", entries: [{ name: "Fog", entry: "Fog comes off the sea.", keywords: ["fog"], enabled: true }] };
    expect(parseLorebook(bytes(agnai)).entities).toEqual([{ type: "lore", name: "Fog", data: { text: "Fog comes off the sea.", keywords: ["fog"] } }]);
  });

  test("a very large book is cut off at a stated number of entries", () => {
    const many = { entries: Array.from({ length: MAX_LOREBOOK_ENTRIES + 25 }, (_, i) => ({ keys: [`k${i}`], content: `Fact ${i}.`, name: `Entry ${i}` })) };
    const r = parseLorebook(bytes(many));
    expect(r.entities).toHaveLength(MAX_LOREBOOK_ENTRIES);
    expect(r.notes).toContain(`Only the first ${MAX_LOREBOOK_ENTRIES} usable entries were imported; 25 more were left out.`);
  });

  test("a file that is not a lorebook is refused in plain words", () => {
    for (const [file, message] of [
      [new Uint8Array([0xff, 0xfe, 0x00]), "not UTF-8 JSON"],
      [bytes("{ nope"), "not valid JSON"],
      [bytes("[1, 2]"), "not a JSON object"],
      [bytes({ name: "A card with no book" }), "no lore entries"],
    ] as const) {
      expect(() => parseLorebook(file)).toThrow(message);
    }
  });
});

describe("importing a lorebook into a world", () => {
  test("the entries are added as lore, once, and the reply says how many", async () => {
    const t = await sampleApp();
    const res = await t.json("POST", `/api/worlds/${t.worldId}/lorebook`, worldInfo);
    expect(res.lorebook.added).toBe(4);
    const lore = res.entities.filter((e: any) => e.type === "lore").map((e: any) => e.name);
    expect(lore).toEqual(["The harbour board", "Saltmarsh", "Laws of the rock", "wreckers", "Saltmarsh (2)"]);
    const again = await t.json("POST", `/api/worlds/${t.worldId}/lorebook`, worldInfo);
    expect(again.lorebook.added).toBe(0);
    expect(again.lorebook.notes[0]).toBe("4 entries were skipped because the world already has lore with those names.");
    expect((await t.call("POST", `/api/worlds/${t.worldId}/lorebook`, { entries: [] })).status).toBe(200);
    expect((await t.call("POST", `/api/worlds/${t.worldId}/lorebook`, { no: "entries" })).status).toBe(400);
  });

  test("an always-on entry is shown to the narrator every turn, a keyed one only when its word comes up, and the flag itself never", async () => {
    const t = await sampleApp();
    await t.json("POST", `/api/worlds/${t.worldId}/lorebook`, worldInfo);
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { extraction: "off" } });
    t.provider.narration.push("Mara Venn poured the tea.", "Mara Venn looked up.");
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I sit down." });
    let prompt = t.provider.streamCalls[0]!.messages[0]!.content;
    expect(prompt).toContain("Nobody lights a fire on the rock after dark.");
    expect(prompt).not.toContain("Wreckers show false lights.");
    expect(prompt).not.toContain("always in view");
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about the wreckers." });
    prompt = t.provider.streamCalls[1]!.messages[0]!.content;
    expect(prompt).toContain("Wreckers show false lights.");
    expect(prompt).toContain("Nobody lights a fire on the rock after dark.");
  });
});
