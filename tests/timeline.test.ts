import { describe, expect, test } from "bun:test";
import { change, sampleApp } from "./helpers.ts";

/** Plays one exchange in which the reader records a change, and the clock is moved if `clock` is given. */
async function exchange(t: Awaited<ReturnType<typeof sampleApp>>, sessionId: string, text: string, mood: string, clock?: { quote: string; time_of_day: string; day: string }) {
  const reply = clock ? `${clock.quote} Mara looked ${mood}.` : `Mara looked ${mood}.`;
  t.provider.narration = [reply];
  t.provider.extraction = [{ changes: [change({ entity: "Mara Venn", field: "mood", value: mood, evidence: `Mara looked ${mood}` })], conflicts: [] }];
  if (clock) t.provider.clock = [clock];
  await t.turn(`/api/sessions/${sessionId}/turn`, { text });
  return (await t.json("GET", `/api/sessions/${sessionId}`)).messages.at(-1).id as string;
}

describe("the story by its own days", () => {
  test("changes are grouped under the day and the time of day they happened in", async () => {
    const t = await sampleApp();
    const first = await exchange(t, t.sessionId, "I sit down.", "amused");
    const second = await exchange(t, t.sessionId, "I wait until dark.", "tired", { quote: "Night came down over the rock.", time_of_day: "night", day: "Day 1" });
    const third = await exchange(t, t.sessionId, "I sleep, and wake.", "rested", { quote: "Morning broke grey over the water.", time_of_day: "morning", day: "Day 2" });
    const line = await t.json("GET", `/api/worlds/${t.worldId}/timeline`);
    expect(line.kept).toBe(true);
    expect(line.days.map((d: any) => d.day)).toEqual(["Day 1", "Day 2"]);
    const [one, two] = line.days;
    expect(one.parts.at(-1).time).toBe("night");
    expect(one.parts.flatMap((p: any) => p.entries.map((e: any) => e.messageId))).toEqual([first, second]);
    // The exchange that slept through the night belongs to the morning it woke in.
    expect(two.parts).toHaveLength(1);
    expect(two.parts[0].time).toBe("morning");
    expect(two.parts[0].entries[0].messageId).toBe(third);
    expect(two.parts[0].entries[0].changes.join(" ")).toContain("rested");
    expect(two.parts[0].entries[0].changes.join(" ")).not.toMatch(/time of day|Day 2/i);
  });

  test("setting up the world is not part of its history, and an undone change drops out", async () => {
    const t = await sampleApp();
    expect((await t.json("GET", `/api/worlds/${t.worldId}/timeline`)).days).toEqual([]);
    await t.json("POST", `/api/worlds/${t.worldId}/changes`, { changes: [{ op: "create", entityId: "tl-crate", type: "item", name: "Crate", data: {} }] });
    expect((await t.json("GET", `/api/worlds/${t.worldId}/timeline`)).days).toEqual([]);
    await exchange(t, t.sessionId, "I sit down.", "amused");
    const shown = await t.json("GET", `/api/worlds/${t.worldId}/timeline`);
    expect(shown.days).toHaveLength(1);
    const event = (await t.json("GET", `/api/worlds/${t.worldId}/events`)).find((e: any) => e.change.field === "mood" && e.status === "applied");
    await t.json("POST", `/api/events/${event.id}/undo`, {});
    expect((await t.json("GET", `/api/worlds/${t.worldId}/timeline`)).days).toEqual([]);
  });

  test("time passing with nothing else recorded still shows", async () => {
    const t = await sampleApp();
    t.provider.narration = ["Night came down over the rock."];
    t.provider.clock = [{ quote: "Night came down over the rock.", time_of_day: "night", day: "Day 1" }];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait until night." });
    const line = await t.json("GET", `/api/worlds/${t.worldId}/timeline`);
    expect(line.days).toHaveLength(1);
    expect(line.days[0].parts[0].time).toBe("night");
    expect(line.days[0].parts[0].entries[0].changes).toHaveLength(1);
  });

  test("a second session's changes carry its id, and a world without a clock says so", async () => {
    const t = await sampleApp();
    await exchange(t, t.sessionId, "I sit down.", "amused");
    const other = await t.json("POST", `/api/worlds/${t.worldId}/sessions`, { title: "Another evening" });
    await exchange(t, other.id, "I come back.", "cold");
    const line = await t.json("GET", `/api/worlds/${t.worldId}/timeline`);
    const ids = line.days.flatMap((d: any) => d.parts.flatMap((p: any) => p.entries.map((e: any) => e.sessionId)));
    expect(ids).toEqual([t.sessionId, other.id]);

    const view = await t.json("GET", `/api/worlds/${t.worldId}`);
    const clock = view.entities.find((e: any) => e.type === "clock");
    await t.json("POST", `/api/worlds/${t.worldId}/changes`, { changes: [{ op: "delete", entityId: clock.id }] });
    expect((await t.json("GET", `/api/worlds/${t.worldId}/timeline`)).kept).toBe(false);
  });
});
