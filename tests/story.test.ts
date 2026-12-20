import { describe, expect, test } from "bun:test";
import { sampleApp } from "./helpers.ts";

describe("a session saved as a story", () => {
  test("narration is prose, the player's turns are quotations under their character's name", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { extraction: "off" } });
    await t.json("PATCH", `/api/sessions/${t.sessionId}`, { title: "The night of the lamp" });
    t.provider.narration.push("Mara Venn poured the tea.\n\n\"Sit, Arden,\" she said. *The kettle ticked.*", "# She said nothing\n\n---\n\nThe lamp turned.");
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I knock at the door.\nThen I wait." });
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "# I ask about Tuesday" });

    const res = await t.call("GET", `/api/sessions/${t.sessionId}/story`);
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="greywick-light-the-night-of-the-lamp.md"');
    const text = await res.text();
    const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date());
    expect(text).toBe(
      [
        "# The night of the lamp",
        `*Greywick Light* \u00b7 ${day}`,
        "---",
        "> **Tom Arden:** I knock at the door.\n> Then I wait.",
        "Mara Venn poured the tea.\n\n\"Sit, Arden,\" she said. *The kettle ticked.*",
        // What would be read as a heading or a rule is kept as the words that were written.
        "> **Tom Arden:** \\# I ask about Tuesday",
        "\\# She said nothing\n\n\\---\n\nThe lamp turned.",
      ].join("\n\n") + "\n",
    );
    // Nothing of the record or the prompts is in it.
    expect(text).not.toContain("secret");
    expect(text).not.toContain("How to write");
  });

  test("the reply that is showing is the one in the story, after an edit or a second version", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { extraction: "off" } });
    t.provider.narration.push("First telling.", "Second telling.");
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait." });
    await t.turn(`/api/sessions/${t.sessionId}/regenerate`);
    const story = async () => (await t.call("GET", `/api/sessions/${t.sessionId}/story`)).text();
    expect(await story()).toContain("Second telling.");
    expect(await story()).not.toContain("First telling.");
    const reply = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1);
    await t.json("POST", `/api/messages/${reply.id}/version`, { index: 0 }).catch(() => undefined);
    await t.json("PATCH", `/api/messages/${reply.id}`, { content: "Told a third way." });
    expect(await story()).toContain("Told a third way.");
  });

  test("with no player character the turns are yours, and an empty session says so", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { playerId: null, settings: { extraction: "off" } });
    const empty = await (await t.call("GET", `/api/sessions/${t.sessionId}/story`)).text();
    expect(empty).toEndWith("---\n\n*Nothing has been written in this session yet.*\n");
    t.provider.narration.push("The door opened.");
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I knock." });
    expect(await (await t.call("GET", `/api/sessions/${t.sessionId}/story`)).text()).toContain("> **You:** I knock.\n\nThe door opened.\n");
    expect((await t.call("GET", "/api/sessions/nope/story")).status).toBe(404);
  });
});
