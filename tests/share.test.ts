import { describe, expect, test } from "bun:test";
import { sampleApp } from "./helpers.ts";

const faction = { label: "Faction", always: true, fields: [{ label: "Leader", kind: "text", hint: "Who gives the orders" }] };

async function shared() {
  const t = await sampleApp();
  await t.json("POST", `/api/worlds/${t.worldId}/types`, faction);
  await t.json("PATCH", `/api/worlds/${t.worldId}`, { style: "First person, present tense. Short.", settings: { temperature: 1.1, nudge: false } });
  const mara = (await t.json("GET", `/api/worlds/${t.worldId}`)).entities.find((e: any) => e.name === "Mara Venn");
  await t.json("PUT", `/api/worlds/${t.worldId}/pins/${mara.id}`, { pinned: true });
  const res = await t.call("GET", `/api/worlds/${t.worldId}/template`);
  return { t, res, file: await res.clone().json(), text: await res.text() };
}

describe("a world's setup as a template file", () => {
  test("it carries the kinds of entry, the style and the settings, and nothing of the story", async () => {
    const { res, file, text } = await shared();
    expect(res.headers.get("content-disposition")).toContain(".template.loomscribe.json");
    expect(file.format).toBe("loom-scribe-template");
    expect(file.version).toBe(1);
    expect(file.style).toBe("First person, present tense. Short.");
    expect(file.settings.temperature).toBe(1.1);
    expect(file.settings.nudge).toBe(false);
    expect(Object.values(file.settings.customTypes).map((t: any) => t.label)).toEqual(["Faction"]);
    // No entries, no premise, no openings, no pins, no messages.
    expect(file.settings.pinned).toBeUndefined();
    expect(file.settings.openings).toBeUndefined();
    expect(Object.keys(file).sort()).toEqual(["format", "name", "settings", "style", "templateId", "version"]);
    for (const secret of ["Mara Venn", "Tom Arden", "tidal rock", "burned it in the range"]) expect(text).not.toContain(secret);
  });

  test("a new world made from it is set up the same and starts empty", async () => {
    const { t, file } = await shared();
    const made = await t.json("POST", "/api/worlds/from-template", { template: file, name: "The Salt Road" });
    expect(made.world.name).toBe("The Salt Road");
    expect(made.world.id).not.toBe(t.worldId);
    expect(made.world.style).toBe("First person, present tense. Short.");
    expect(made.world.premise).toBe("");
    expect(made.world.settings.temperature).toBe(1.1);
    expect(made.world.settings.nudge).toBe(false);
    expect(made.world.settings.pinned).toEqual([]);
    expect(Object.values(made.world.settings.customTypes).map((t: any) => t.label)).toEqual(["Faction"]);
    expect(Object.values(made.template.types).map((t: any) => t.label)).toContain("Faction");
    // Only the clock, and one session with nothing said.
    expect(made.entities.map((e: any) => e.type)).toEqual(["clock"]);
    expect(made.sessions).toHaveLength(1);
    // The new kind of entry works there.
    const typeId = Object.keys(made.world.settings.customTypes)[0]!;
    const added = await t.json("POST", `/api/worlds/${made.world.id}/changes`, { changes: [{ op: "create", entityId: "", type: typeId, name: "The Harbour Board" }] });
    expect(added.entities.some((e: any) => e.name === "The Harbour Board")).toBe(true);
  });

  test("without a name the new world takes the template's", async () => {
    const { t, file } = await shared();
    expect((await t.json("POST", "/api/worlds/from-template", { template: file })).world.name).toBe(file.name);
  });

  test("what the file should not carry is dropped, and what is not a template is refused", async () => {
    const { t, file } = await shared();
    const padded = { ...file, premise: "smuggled in", settings: { ...file.settings, pinned: ["x"], openings: [{ from: "a", text: "b" }], temperature: "hot", made_up: 1, customTypes: { bad: { label: 7 } } } };
    const made = await t.json("POST", "/api/worlds/from-template", { template: padded });
    expect(made.world.premise).toBe("");
    expect(made.world.settings.pinned).toEqual([]);
    expect(made.world.settings.openings).toEqual([]);
    expect(made.world.settings.temperature).toBe(0.8);
    expect(made.world.settings.made_up).toBeUndefined();
    expect(made.world.settings.customTypes).toEqual({});

    const worlds = (await t.json("GET", "/api/worlds")).length;
    expect((await t.call("POST", "/api/worlds/from-template", { template: { format: "loom-scribe-world", version: 1 } })).status).toBe(400);
    expect((await t.call("POST", "/api/worlds/from-template", { template: { ...file, templateId: "no-such-set" } })).status).toBeGreaterThanOrEqual(400);
    expect((await t.call("POST", "/api/worlds/from-template", {})).status).toBe(400);
    expect((await t.json("GET", "/api/worlds")).length).toBe(worlds);
  });
});
