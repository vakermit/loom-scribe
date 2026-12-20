import { describe, expect, test } from "bun:test";
import { parseCard } from "../src/server/cards.ts";
import { seedChanges } from "../src/server/seed.ts";
import { getTemplate } from "../src/server/templates.ts";
import { HttpError } from "../src/server/util.ts";

const enc = new TextEncoder();
const json = (v: unknown) => enc.encode(JSON.stringify(v));

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  new DataView(out.buffer).setUint32(0, data.length);
  out.set(enc.encode(type), 4);
  out.set(data, 8);
  return out; // CRC left as zeros
}

function png(text: Record<string, string>): Uint8Array {
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", new Uint8Array(13))];
  for (const [key, value] of Object.entries(text)) parts.push(chunk("tEXt", enc.encode(`${key}\0${value}`)));
  parts.push(chunk("IEND", new Uint8Array(0)));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of parts) (out.set(p, pos), (pos += p.length));
  return out;
}

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v), "utf8").toString("base64");

const cook = {
  name: "Wren Halloway",
  description: "{{char}} is the cook aboard the Saltmarsh, a coastal trader. She feeds <USER> before anyone else.",
  personality: "cheerful, nosy; stubborn",
  scenario: "{{user}} has just signed on as a deckhand.",
  first_mes: "*{{char}} ladles out stew.* Eat up, {{USER}}.",
  mes_example: "<START>\n{{user}}: What's for supper?\n{{char}}: Fish. Again.",
};

const v2 = {
  spec: "chara_card_v2",
  spec_version: "2.0",
  data: {
    ...cook,
    alternate_greetings: ["Morning.", "Back again?"],
    system_prompt: "Stay in character.",
    creator_notes: "A friendly cook.",
    character_book: {
      entries: [
        { keys: ["Saltmarsh", " ship "], content: "A two-masted trader that works the {{char}}'s home coast.", name: "The Saltmarsh" },
        { keys: ["galley"], content: "The galley is cramped and always warm.", comment: "Galley" },
        { keys: ["galley", "stove", "galley"], content: "The stove was salvaged from a wreck.", comment: "Galley" },
        { keys: ["captain"], content: "Hidden.", enabled: false },
        { keys: ["empty"], content: "  " },
        { keys: [], content: "No keys here." },
      ],
    },
  },
};

function expectBadRequest(fn: () => unknown, text: string) {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(HttpError);
    expect((e as HttpError).status).toBe(400);
    expect((e as HttpError).message).toContain(text);
    return;
  }
  throw new Error("expected an error");
}

describe("character card import", () => {
  test("a V1 card becomes one character with placeholders filled", () => {
    const r = parseCard(json(cook), { playerName: "Sam" });
    expect(r.name).toBe("Wren Halloway");
    expect(r.entities).toHaveLength(1);
    const c = r.entities[0]!;
    expect(c.type).toBe("character");
    expect(c.data!.description).toBe("Wren Halloway is the cook aboard the Saltmarsh, a coastal trader. She feeds Sam before anyone else.");
    expect(c.data!.status).toBe("alive");
    // The character's own turn in the example dialogue becomes an example line; the player's turn is not kept.
    expect(c.data!.voice).toEqual(["Fish. Again."]);
    expect(c.data).not.toHaveProperty("speech");
    expect(r.greeting).toBe("*Wren Halloway ladles out stew.* Eat up, Sam.");
    expect(r.scenario).toBe("Sam has just signed on as a deckhand.");
    expect(c.data).not.toHaveProperty("appearance");
    expect(c.data).not.toHaveProperty("mood");
  });

  test("without a player name the player is called the player", () => {
    expect(parseCard(json(cook)).scenario).toBe("the player has just signed on as a deckhand.");
  });

  test("short traits go to the personality list", () => {
    const c = parseCard(json(cook)).entities[0]!;
    expect(c.data!.personality).toEqual(["cheerful", "nosy", "stubborn"]);
    expect(c.data!.description).not.toContain("cheerful");
  });

  test("prose personality is appended to the description", () => {
    const prose = "Wren is warm with the crew but guards her recipes, and she has never forgiven the last captain for what happened.";
    const c = parseCard(json({ ...cook, personality: prose })).entities[0]!;
    expect(c.data).not.toHaveProperty("personality");
    expect(c.data!.description).toEndWith(`\n\n${prose}`);
  });

  test("a V2 card brings its book as lore and reports what was left out", () => {
    const r = parseCard(json(v2));
    const lore = r.entities.slice(1);
    expect(lore.map((e) => e.name)).toEqual(["The Saltmarsh", "Galley", "Galley (2)"]);
    expect(lore.every((e) => e.type === "lore")).toBe(true);
    expect(lore[0]!.data).toEqual({ text: "A two-masted trader that works the Wren Halloway's home coast.", keywords: ["Saltmarsh", "ship"] });
    expect(lore[2]!.data!.keywords).toEqual(["galley", "stove"]);
    expect(r.notes).toContain("Some character book entries were skipped: 1 disabled, 1 with no content, 1 with no keys.");
    expect(r.notes).toContain("2 alternate greetings were kept as openings: an empty session offers them to start from.");
    expect(r.greetings).toHaveLength(3);
    expect(r.notes).toContain("These card fields were ignored: system_prompt, creator_notes.");
  });

  test("long text is clipped and the clipping noted", () => {
    const long = "The stew simmers. ".repeat(120);
    const r = parseCard(
      json({
        ...cook,
        description: long,
        mes_example: long,
        character_book: { entries: [{ keys: ["stew"], content: long, name: "x".repeat(80) }] },
      }),
    );
    const [c, l] = r.entities;
    expect((c!.data!.description as string).length).toBe(1500);
    expect((c!.data!.speech as string).length).toBe("Example lines: ".length + 600);
    expect((l!.data!.text as string).length).toBe(1200);
    expect(l!.name.length).toBe(60);
    expect(r.notes.some((n) => n.startsWith("The description was cut"))).toBe(true);
    expect(r.notes.some((n) => n.startsWith("The example dialogue was cut"))).toBe(true);
    expect(r.notes.some((n) => n.startsWith("The lore entry"))).toBe(true);
  });

  test("a V2 card inside a PNG is read", () => {
    const r = parseCard(png({ chara: b64(v2) }));
    expect(r.name).toBe("Wren Halloway");
    expect(r.entities).toHaveLength(4);
  });

  test("a V3 ccv3 chunk is preferred over chara", () => {
    const v3 = { spec: "chara_card_v3", spec_version: "3.0", data: { ...cook, name: "Wren the Third" } };
    expect(parseCard(png({ chara: b64(v2), ccv3: b64(v3) })).name).toBe("Wren the Third");
    expect(parseCard(png({ ccv3: b64(v3), chara: b64(v2) })).name).toBe("Wren the Third");
  });

  test("the entities seed cleanly into both templates", () => {
    const { entities } = parseCard(json(v2));
    for (const id of ["characters-narrative", "full-rpg"]) {
      const changes = seedChanges(getTemplate(id), entities);
      expect(changes[0]).toMatchObject({ op: "create", type: "character", name: "Wren Halloway" });
      expect(changes).toHaveLength(4);
    }
  });

  test("bad input is refused with a 400", () => {
    expectBadRequest(() => parseCard(new Uint8Array(0)), "empty");
    expectBadRequest(() => parseCard(new Uint8Array(10 * 1024 * 1024 + 1)), "10 MiB");
    expectBadRequest(() => parseCard(png({ comment: "hello" })), "does not contain a character card");
    expectBadRequest(() => parseCard(png({ chara: "not base64 !!" })), "base64");
    expectBadRequest(() => parseCard(png({ chara: Buffer.from("{oops").toString("base64") })), "not valid JSON");
    expectBadRequest(() => parseCard(enc.encode("{oops")), "not valid JSON");
    expectBadRequest(() => parseCard(json({ ...cook, name: "  " })), "no character name");
    expectBadRequest(() => parseCard(json(["a"])), "not a JSON object");
  });

  test("a chunk length running past the end of the file does not crash", () => {
    const file = png({ chara: b64(v2) });
    new DataView(file.buffer).setUint32(33, 0xffffffff); // the tEXt chunk's length field
    expectBadRequest(() => parseCard(file), "does not contain a character card");
    expectBadRequest(() => parseCard(file.subarray(0, 20)), "does not contain a character card");
  });
});

describe("cards as the specs and older tools really write them", () => {
  test("an old TavernAI or Pygmalion export is read through its own field names", () => {
    const card = parseCard(json({ char_name: "Pell", char_persona: "A ferryman. {{char}} trusts nobody.", world_scenario: "A river in flood.", char_greeting: "Pell looks at {{user}}.", example_dialogue: "{{char}}: Mind the rope." }), { playerName: "Tom" });
    expect(card.name).toBe("Pell");
    expect(card.entities[0]!.data!.description).toBe("A ferryman. Pell trusts nobody.");
    expect(card.scenario).toBe("A river in flood.");
    expect(card.greeting).toBe("Pell looks at Tom.");
    expect(card.entities[0]!.data!.voice).toEqual(["Mind the rope."]);
  });

  test("a V3 card: nickname for {{char}}, comments removed, unknown placeholders reported", () => {
    const card = parseCard(
      json({
        spec: "chara_card_v3",
        spec_version: "3.0",
        data: {
          name: "Captain Idris Vane",
          nickname: "Idris",
          description: "{{// author note, not for the model}}{{ char }} commands the cutter. {{comment: hidden}}Mood today: {{random:calm,sharp}}.",
          first_mes: "{{char}} salutes {{ user }}.",
          group_only_greetings: ["Hello all."],
          alternate_greetings: [],
        },
      }),
      { playerName: "Tom" },
    );
    expect(card.name).toBe("Captain Idris Vane");
    expect(card.entities[0]!.data!.description).toBe("Idris commands the cutter. Mood today: {{random:calm,sharp}}.");
    expect(card.greeting).toBe("Idris salutes Tom.");
    expect(card.notes.join(" ")).toContain('nickname "Idris"');
    expect(card.notes.join(" ")).toContain("{{random}}");
    expect(card.notes.join(" ")).toContain("1 group-only greeting was not imported");
  });

  test("an always-on book entry follows the character, and pattern keys are skipped with a note", () => {
    const card = parseCard(
      json({
        spec: "chara_card_v2",
        data: {
          name: "Pell",
          character_book: {
            entries: [
              { keys: [], constant: true, content: "Pell never crosses after dark.", comment: "Rule" },
              { keys: ["/ferr(y|ies)/i"], use_regex: true, content: "The ferry is chained." },
              { keys: [], content: "Orphan entry." },
            ],
          },
        },
      }),
    );
    const lore = card.entities.filter((e) => e.type === "lore");
    expect(lore).toHaveLength(1);
    expect(lore[0]!.data).toEqual({ text: "Pell never crosses after dark.", keywords: ["Pell"] });
    const notes = card.notes.join(" ");
    expect(notes).toContain("1 always-on character book entry was given the character's name as keyword");
    expect(notes).toContain("1 with no keys");
    expect(notes).toContain("1 whose keys are patterns, not words");
  });
});

describe("example dialogue on a card", () => {
  test("the character's turns become example lines: several blocks, turns over more than one line, stage directions dropped", () => {
    const card = parseCard(
      json({
        name: "Wren Halloway",
        nickname: "Wren",
        mes_example: [
          "<START>",
          "{{user}}: What's for supper?",
          '{{char}}: *She bangs the pot.* "Fish. Again."',
          "And don't ask twice.",
          "{{user}}: Fine.",
          "<START>",
          "{{char}}: Mind the step, it bites.",
          "{{char}}: Fish. Again.",
          ...[1, 2, 3, 4, 5].map((n) => `{{char}}: Line number ${n} of the extras.`),
        ].join("\n"),
      }),
      { playerName: "Sam" },
    );
    const data = card.entities[0]!.data!;
    expect(data.voice).toEqual(["Fish. Again. And don't ask twice.", "Mind the step, it bites.", "Fish. Again.", "Line number 1 of the extras.", "Line number 2 of the extras."]);
    expect(card.notes.join(" ")).toContain("5 of the card's 8 example lines were kept");
  });

  test("dialogue that is not written as turns is kept whole under Speech, as before", () => {
    const card = parseCard(json({ name: "Wren", mes_example: "She talks in short barks and never finishes a" }));
    expect(card.entities[0]!.data!.speech).toBe("Example lines: She talks in short barks and never finishes a");
    expect(card.entities[0]!.data).not.toHaveProperty("voice");
  });
});
