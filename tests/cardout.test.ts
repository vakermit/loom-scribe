import { describe, expect, test } from "bun:test";
import { parseCard } from "../src/server/cards.ts";
import { cardOf, withPngText } from "../src/server/cardout.ts";
import { pngWithText, sampleApp } from "./helpers.ts";

async function mara() {
  const t = await sampleApp();
  const view = await t.json("GET", `/api/worlds/${t.worldId}`);
  const entity = view.entities.find((e: any) => e.name === "Mara Venn");
  return { t, view, entity };
}

describe("a character as a card", () => {
  test("what lasts goes in, what the story changes stays out", async () => {
    const { view, entity } = await mara();
    const { card } = cardOf({ world: view.world, entity, entities: view.entities });
    const data = (card as any).data;
    expect((card as any).spec).toBe("chara_card_v2");
    expect(data.name).toBe("Mara Venn");
    expect(data.description).toContain(entity.data.description);
    expect(data.description).toContain("Wants:");
    expect(data.description).toContain("Hidden, denied or dodged at first");
    // The first name alone stands for the player too.
    expect(data.scenario).toBe(view.world.premise.replaceAll("Tom Arden", "{{user}}").replaceAll("Tom", "{{user}}"));
    if (entity.data.mood) expect(data.description).not.toContain(entity.data.mood);
    expect(JSON.stringify(card)).not.toContain("sees him as a board man");
    expect(data.mes_example.startsWith("<START>\n{{char}}: ")).toBe(true);
    expect(data.mes_example.split("<START>").length - 1).toBe(entity.data.voice.length);
  });

  test("the player's name becomes {{user}}, whole names only", async () => {
    const { view, entity } = await mara();
    const withTom = { ...entity, data: { ...entity.data, description: "She has no time for Tom Arden, or for Tom, or for tomfoolery. Tomas is another man." } };
    const { card } = cardOf({ world: view.world, entity: withTom, entities: view.entities });
    expect((card as any).data.description).toContain("She has no time for {{user}}, or for {{user}}, or for tomfoolery. Tomas is another man.");
  });

  test("secrets can be left out, and the notes say which way it went", async () => {
    const { view, entity } = await mara();
    const open = cardOf({ world: view.world, entity, entities: view.entities });
    expect(open.notes.join(" ")).toContain("3 secrets are written into the card's description");
    const closed = cardOf({ world: view.world, entity, entities: view.entities, secrets: false });
    expect(JSON.stringify(closed.card)).not.toContain("burned it in the range");
    expect(closed.notes.join(" ")).toContain("3 secrets were left out");
  });

  test("the world's opening from this character is the greeting, and lore goes in as the character book", async () => {
    const { t, view, entity } = await mara();
    await t.json("POST", `/api/worlds/${t.worldId}/changes`, {
      changes: [
        { op: "create", entityId: "co-lore-1", type: "lore", name: "The Greywick light", data: { text: "A fixed white light, visible eleven miles.", keywords: ["light", "Greywick"] } },
        { op: "create", entityId: "co-lore-2", type: "lore", name: "House rule", data: { text: "Nobody on the rock carries a gun." } },
      ],
    });
    const again = await t.json("GET", `/api/worlds/${t.worldId}`);
    const world = { ...again.world, settings: { ...again.world.settings, openings: [{ from: "Mara Venn", text: "Mara looked up as Tom Arden came in." }, { from: "Mara Venn", text: "The kitchen was empty." }, { from: "Somebody else", text: "Not hers." }] } };
    const { card, notes } = cardOf({ world, entity, entities: again.entities });
    const data = (card as any).data;
    expect(data.first_mes).toBe("Mara looked up as {{user}} came in.");
    expect(data.alternate_greetings).toEqual(["The kitchen was empty."]);
    const entries = data.character_book.entries;
    expect(entries.map((e: any) => e.name)).toContain("The Greywick light");
    expect(entries.find((e: any) => e.name === "The Greywick light").keys).toEqual(["light", "Greywick"]);
    expect(entries.find((e: any) => e.name === "House rule").constant).toBe(true);
    expect(notes.join(" ")).toContain("1 lore entry has no keywords");
  });

  test("a card written out is read back as the same character", async () => {
    const { view, entity } = await mara();
    const { card } = cardOf({ world: view.world, entity, entities: view.entities });
    const back = parseCard(new TextEncoder().encode(JSON.stringify(card)), { playerName: "Tom Arden" });
    expect(back.name).toBe("Mara Venn");
    const made = back.entities[0]!.data!;
    expect(String(made.description)).toContain(entity.data.description);
    expect(made.voice).toEqual(entity.data.voice.slice(0, 5));
    expect(made.personality).toEqual(entity.data.personality);
    // "Tom" went out as {{user}} and comes back as the full name.
    expect(back.scenario).toBe(view.world.premise.replace(/\bTom\b(?! Arden)/g, "Tom Arden"));
  });

  test("only characters have cards", async () => {
    const { t, view } = await mara();
    const item = view.entities.find((e: any) => e.type === "item");
    expect(() => cardOf({ world: view.world, entity: item, entities: view.entities })).toThrow("Only a character");
    expect((await t.call("GET", `/api/worlds/${t.worldId}/entities/${item.id}/card`)).status).toBe(400);
    expect((await t.call("GET", `/api/worlds/${t.worldId}/entities/nobody/card`)).status).toBe(404);
  });
});

describe("the card file", () => {
  test("with no picture it is JSON, named after the character", async () => {
    const { t, entity } = await mara();
    const res = await t.call("GET", `/api/worlds/${t.worldId}/entities/${entity.id}/card`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="mara-venn.card.json"');
    expect((await res.json()).data.name).toBe("Mara Venn");
    const plain = await t.call("GET", `/api/worlds/${t.worldId}/entities/${entity.id}/card?secrets=0`);
    expect(await plain.text()).not.toContain("burned it in the range");
  });

  test("with a PNG picture the card rides inside it, and reads back", async () => {
    const { t, entity } = await mara();
    const picture = pngWithText({});
    const put = await t.send("PUT", `/api/worlds/${t.worldId}/portraits/${entity.id}`, picture);
    expect(put.status).toBe(200);
    const res = await t.call("GET", `/api/worlds/${t.worldId}/entities/${entity.id}/card`);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("content-disposition")).toContain("mara-venn.card.png");
    const bytes = new Uint8Array(await res.arrayBuffer());
    const back = parseCard(bytes, { playerName: "Tom Arden" });
    expect(back.name).toBe("Mara Venn");
    expect(back.entities[0]!.data!.voice).toBeDefined();
  });

  test("a chunk is written before the end of the picture and nothing else moves", () => {
    const picture = pngWithText({});
    const out = withPngText(picture, "chara", "aGVsbG8=");
    expect(out.length).toBe(picture.length + 12 + "chara".length + 1 + "aGVsbG8=".length);
    // The end marker is still the last twelve bytes.
    expect([...out.subarray(-12)]).toEqual([...picture.subarray(-12)]);
    expect(() => withPngText(new Uint8Array([1, 2, 3]), "chara", "x")).toThrow("not a PNG");
  });
});
