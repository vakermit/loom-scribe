import { describe, expect, test } from "bun:test";
import { sampleWorld } from "../src/bench/run.ts";
import { assembleContext } from "../src/server/context.ts";
import { getTemplate } from "../src/server/templates.ts";
import { estimateTokens } from "../src/server/util.ts";

const template = getTemplate("full-rpg");
type Turn = { role: "user" | "assistant"; content: string };

function assemble(history: Turn[], settings = {}, corrections: string[] = []) {
  const { world, entities } = sampleWorld();
  const ctx = assembleContext({ world: { ...world, settings: { ...world.settings, ...settings } }, template, entities, history, corrections });
  const section = (title: string) => ctx.debug.sections.find((s) => s.title === title);
  return { ...ctx, system: ctx.messages[0]!.content, section };
}

describe("context assembly", () => {
  test("the scene, the people in it and their belongings are always described", () => {
    const { system, section } = assemble([{ role: "user", content: "I look around." }]);
    expect(system).toContain("The player speaks and acts only as Tom Arden.");
    expect(system).toContain("### Keeper's Kitchen (location)");
    expect(system).toContain("appearance: hair: white, in a single long braid; eyes: grey");
    expect(system).toContain("relationships: Tom Arden: sees him as a board man");
    expect(system).toContain("- Brass Key (item): description: A heavy brass key to the lamp room door.; held by: Mara Venn");
    expect(system).toContain("### The dark night (plot thread)");
    expect(system).toContain("Foreshadow lightly");
    expect(section("Present: Mara Venn")!.included).toBe("full");
  });

  test("someone elsewhere is left out until the story names them", () => {
    expect(assemble([{ role: "user", content: "I look around." }]).system).not.toContain("Ilse Brandt (character)");
    const named = assemble([{ role: "user", content: "I ask whether Ilse has been out to the rock this week." }]);
    expect(named.section("Mentioned: Ilse Brandt")!.included).toBe("full");
    expect(named.system).toContain("location: Landing Stage");
  });

  test("lore comes in on its keywords", () => {
    expect(assemble([{ role: "user", content: "I pour the tea." }]).system).not.toContain("automatic lamp");
    expect(assemble([{ role: "user", content: "I say the board will dismiss her." }]).system).toContain("automatic lamp");
  });

  test("a tight budget shortens or drops lower priorities but never the corrections", () => {
    const fix = 'Mara Venn: appearance (eyes) is "grey", not "green".';
    const { section, system, debug } = assemble([{ role: "user", content: "I look around." }], { injectBudget: 250 }, [fix]);
    expect(section("Corrections")!.included).toBe("full");
    expect(system).toContain(fix);
    expect(section("Scene: Keeper's Kitchen")!.included).toBe("full");
    expect(section("Present: Mara Venn")!.included).toBe("brief");
    expect(debug.sections.some((s) => s.included === "dropped")).toBe(true);
    const spent = debug.sections.filter((s) => s.included !== "dropped" && s.title !== "Corrections").reduce((n, s) => n + s.tokens, 0);
    expect(spent).toBeLessThanOrEqual(250);
  });

  test("history is trimmed from the oldest end to fit the context length", () => {
    const history: Turn[] = Array.from({ length: 40 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `Turn ${i}. ${"The sea kept on at the rock. ".repeat(12)}`,
    }));
    const { messages, debug } = assemble(history, { contextLength: 4096 });
    expect(debug.historyDropped).toBeGreaterThan(0);
    expect(debug.historySent + debug.historyDropped).toBe(40);
    expect(messages.at(-1)!.content).toStartWith("Turn 39.");
    const total = messages.reduce((n, m) => n + estimateTokens(m.content), 0);
    expect(total).toBeLessThanOrEqual(4096 - 700);
  });
});
