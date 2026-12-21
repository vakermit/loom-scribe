import { describe, expect, test } from "bun:test";
import { imageType, stripPngText } from "../src/server/portraits.ts";
import { pngWithText, sampleApp } from "./helpers.ts";

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64");
const cardPng = (name: string) => pngWithText({ chara: b64({ spec: "chara_card_v2", data: { name, description: `${name} keeps the ferry.`, system_prompt: "SECRET PROMPT" } }) });
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const has = (bytes: Uint8Array, text: string) => new TextDecoder("latin1").decode(bytes).includes(text);

describe("what counts as a picture", () => {
  test("the type is told from the first bytes", () => {
    expect(imageType(cardPng("Fenn"))).toBe("image/png");
    expect(imageType(jpeg)).toBe("image/jpeg");
    expect(imageType(new TextEncoder().encode("GIF89a...."))).toBe("image/gif");
    expect(imageType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(imageType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toBeUndefined();
    expect(imageType(new Uint8Array(0))).toBeUndefined();
  });

  test("a PNG's text is taken out and the rest is left byte for byte", () => {
    const file = cardPng("Fenn");
    expect(has(file, "chara")).toBe(true);
    const clean = stripPngText(file);
    expect(has(clean, "chara")).toBe(false);
    expect(has(clean, "IHDR")).toBe(true);
    expect(has(clean, "IEND")).toBe(true);
    expect(clean.length).toBeLessThan(file.length);
    expect(stripPngText(clean)).toEqual(clean);
    // A file cut short is handed back as it came, not half a picture.
    const broken = file.slice(0, file.length - 20);
    expect(stripPngText(broken)).toEqual(broken);
  });
});

describe("characters' pictures", () => {
  const portrait = (t: any, entityId: string) => t.call("GET", `/api/worlds/${t.worldId}/portraits/${entityId}`);

  test("a PNG card's picture becomes the character's portrait, without the card that was written into it", async () => {
    const t = await sampleApp();
    const res = await (await t.send("POST", `/api/worlds/${t.worldId}/cards`, cardPng("Old Fenn"))).json();
    const fenn = res.entities.find((e: any) => e.name === "Old Fenn");
    expect(Object.keys(res.portraits)).toEqual([fenn.id]);
    const served = await portrait(t, fenn.id);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(served.headers.get("x-content-type-options")).toBe("nosniff");
    const bytes = new Uint8Array(await served.arrayBuffer());
    expect(imageType(bytes)).toBe("image/png");
    expect(has(bytes, "chara")).toBe(false);
    expect(has(bytes, b64({ x: "SECRET PROMPT" }).slice(8, 20))).toBe(false);
    // A card that is plain JSON has no picture to keep.
    const plain = await t.json("POST", `/api/worlds/${t.worldId}/cards`, { name: "Wren", description: "A gull-catcher." });
    expect(Object.keys(plain.portraits)).toEqual([fenn.id]);
  });

  test("a picture can be set by hand, replaced and removed", async () => {
    const t = await sampleApp();
    const mara = t.id("Mara Venn");
    expect((await portrait(t, mara)).status).toBe(404);
    const set = await (await t.send("PUT", `/api/worlds/${t.worldId}/portraits/${mara}`, jpeg)).json();
    const first = set.portraits[mara];
    expect(first).toMatch(/^[0-9a-f]{12}$/);
    expect((await portrait(t, mara)).headers.get("content-type")).toBe("image/jpeg");
    const again = await (await t.send("PUT", `/api/worlds/${t.worldId}/portraits/${mara}`, cardPng("x"))).json();
    expect(again.portraits[mara]).not.toBe(first);
    const gone = await t.json("DELETE", `/api/worlds/${t.worldId}/portraits/${mara}`);
    expect(gone.portraits).toEqual({});
    expect((await portrait(t, mara)).status).toBe(404);
  });

  test("what is not a picture, is too large, or is for nobody is refused", async () => {
    const t = await sampleApp();
    const mara = t.id("Mara Venn");
    const put = (id: string, bytes: BodyInit) => t.send("PUT", `/api/worlds/${t.worldId}/portraits/${id}`, bytes);
    expect((await put(mara, new TextEncoder().encode("<svg></svg>"))).status).toBe(400);
    const big = new Uint8Array(4 * 1024 * 1024 + 10);
    big.set(jpeg);
    expect((await put(mara, big)).status).toBe(413);
    expect((await put("nobody", jpeg)).status).toBe(404);
    expect((await t.json("GET", `/api/worlds/${t.worldId}`)).portraits).toEqual({});
  });

  test("pictures go with a downloaded world and a branch, and stay out of checkpoints", async () => {
    const t = await sampleApp();
    const mara = t.id("Mara Venn");
    await t.send("PUT", `/api/worlds/${t.worldId}/portraits/${mara}`, jpeg);
    const bundle = await (await t.call("GET", `/api/worlds/${t.worldId}/export`)).json();
    expect(bundle.portraits).toEqual([{ entityId: mara, mime: "image/jpeg", data: Buffer.from(jpeg).toString("base64") }]);
    bundle.portraits.push({ entityId: mara, mime: "image/png", data: "not an image" }, { entityId: "nobody", mime: "image/jpeg", data: bundle.portraits[0].data }, "junk");
    const copy = await t.json("POST", "/api/worlds/import", bundle);
    expect(Object.keys(copy.portraits)).toEqual([mara]);
    const branch = await t.json("POST", `/api/worlds/${t.worldId}/branch`, {});
    expect(Object.keys(branch.portraits)).toEqual([mara]);

    // A checkpoint is about the story. Loading one leaves the pictures as they are now.
    const saved = await t.json("POST", `/api/worlds/${t.worldId}/checkpoints`, { name: "Before" });
    await t.json("DELETE", `/api/worlds/${t.worldId}/portraits/${mara}`);
    const loaded = await t.json("POST", `/api/checkpoints/${saved.id}/load`);
    expect(loaded.portraits).toEqual({});
  });

  test("deleting a world takes its pictures with it", async () => {
    const t = await sampleApp();
    await t.send("PUT", `/api/worlds/${t.worldId}/portraits/${t.id("Mara Venn")}`, jpeg);
    await t.json("DELETE", `/api/worlds/${t.worldId}?forever=1`);
    expect(t.db.query("SELECT COUNT(*) AS n FROM portraits").get()).toEqual({ n: 0 });
  });
});
