import { describe, expect, test } from "bun:test";
import { SEARCH_LIMIT, searchTerms, snippet } from "../src/server/search.ts";
import { change, sampleApp } from "./helpers.ts";

describe("what a search looks for", () => {
  test("words, and phrases in double quotes, in lower case and once each", () => {
    expect(searchTerms('  Brass  "the Harbour board" brass key ')).toEqual(["brass", "the harbour board", "key"]);
    expect(searchTerms('""  ')).toEqual([]);
    expect(searchTerms("a b c d e f g h i j")).toHaveLength(8);
  });

  test("the words around the first match are shown, on whole words, with line breaks flattened", () => {
    const text = `${"Rain fell on the rock all morning. ".repeat(4)}Mara set the\nbrass key on the table and said nothing. ${"The lamp turned. ".repeat(12)}`;
    const s = snippet(text, ["brass key"]);
    expect(s).toStartWith("\u2026");
    expect(s).toEndWith("\u2026");
    expect(s).toContain("Mara set the brass key on the table");
    expect(s.length).toBeLessThan(180);
    expect(snippet("Short and plain.", ["plain"])).toBe("Short and plain.");
  });
});

describe("searching a world", () => {
  const setUp = async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { extraction: "off" } });
    const find = (q: string, world = t.worldId) => t.json("GET", `/api/worlds/${world}/search?q=${encodeURIComponent(q)}`);
    return { t, find };
  };

  test("messages are found in every session, whatever the case, newest first", async () => {
    const { t, find } = await setUp();
    t.provider.narration.push("Mara Venn laid a tarnished SEXTANT on the table.", "Ilse Brandt asked after the sextant, and the tide tables.");
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask what she found on the shore." });
    const second = await t.json("POST", `/api/worlds/${t.worldId}/sessions`, { title: "Second night" });
    await t.turn(`/api/sessions/${second.id}/turn`, { text: "I wait by the stairs." });

    const found = await find("Sextant");
    expect(found.terms).toEqual(["sextant"]);
    expect(found.messages.map((m: any) => [m.sessionTitle, m.role])).toEqual([["Second night", "assistant"], ["Session 1", "assistant"]]);
    expect(found.messages[0].sessionId).toBe(second.id);
    expect(found.messages[1].text).toContain("tarnished SEXTANT");
    // Every word must be there; a quoted phrase must be there whole.
    expect((await find("sextant tide")).messages).toHaveLength(1);
    expect((await find('"sextant on"')).messages).toHaveLength(1);
    expect((await find('"sextant tide"')).messages).toHaveLength(0);
    // The player's own turns are searched too.
    expect((await find("shore")).messages.map((m: any) => m.role)).toEqual(["user"]);
  });

  test("the record is searched as it reads: names, text, and links by the name they point to", async () => {
    const { t, find } = await setUp();
    const key = await find("brass key");
    expect(key.entries.map((e: any) => e.name)).toContain("Brass Key");
    const item = key.entries.find((e: any) => e.name === "Brass Key");
    expect(item).toMatchObject({ entityId: t.id("Brass Key"), type: "Item", field: "Name" });
    // Whoever is in a place is found by the place's name, through the link.
    const there = await find("keeper's kitchen");
    expect(there.entries.some((e: any) => e.type === "Character" && e.field !== "Name")).toBe(true);
    // Secrets are searched: this is the user's own record.
    expect((await find("zzz-not-in-the-record")).entries).toEqual([]);
    const lore = await find("harbour board");
    expect(lore.entries.map((e: any) => e.type)).toContain("Lore");
  });

  test("the log is searched, and a change says which message it came from", async () => {
    const { t, find } = await setUp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { extraction: "auto" } });
    t.provider.narration.push("Mara Venn handed Tom Arden the brass key.");
    t.provider.extraction.push({ changes: [change({ entity: "Brass Key", entity_type: "item", field: "holder", value: "Tom Arden", evidence: "handed Tom Arden the brass key" })] });
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I look away." });
    const found = await find("handed");
    expect(found.events.length).toBeGreaterThan(0);
    const reply = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1);
    expect(found.events[0]).toMatchObject({ messageId: reply.id, sessionId: t.sessionId });
    expect(found.events[0].evidence).toContain("handed Tom Arden the brass key");
  });

  test("one world's search never reaches into another", async () => {
    const { t, find } = await setUp();
    t.provider.narration.push("A gull called over the quillon rocks.");
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I listen." });
    const other = await t.json("POST", "/api/worlds", { name: "Elsewhere", templateId: "characters-narrative" });
    expect((await find("quillon")).messages).toHaveLength(1);
    expect((await find("quillon", other.world.id)).messages).toHaveLength(0);
    expect((await t.call("GET", "/api/worlds/nope/search?q=quillon")).status).toBe(404);
  });

  test("nothing to look for finds nothing, one letter is refused, and a long list is cut with a note", async () => {
    const { t, find } = await setUp();
    expect(await find("   ")).toMatchObject({ terms: [], messages: [], events: [], entries: [] });
    expect((await t.call("GET", `/api/worlds/${t.worldId}/search?q=a`)).status).toBe(400);
    for (let i = 0; i < SEARCH_LIMIT + 3; i++) t.db.query("INSERT INTO messages (id, session_id, role, content, created_at) VALUES (?, ?, 'assistant', ?, ?)").run(`bulk-${i}`, t.sessionId, `The foghorn sounded, count ${i}.`, new Date().toISOString());
    const many = await find("foghorn");
    expect(many.messages).toHaveLength(SEARCH_LIMIT);
    expect(many.more.messages).toBe(true);
    expect(many.messages[0].text).toContain(`count ${SEARCH_LIMIT + 2}`);
  });
});
