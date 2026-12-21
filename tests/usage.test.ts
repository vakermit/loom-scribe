import { describe, expect, test } from "bun:test";
import { contextUse, describeUse } from "../src/shared/usage.ts";
import { sampleApp } from "./helpers.ts";

const settings = { contextLength: 8000, replyReserve: 800 };

describe("how full the context is", () => {
  test("the record, the story and the reply room add up, and the rest is free", () => {
    const use = contextUse({ systemTokens: 2000, historyTokens: 1200, historyDropped: 0 }, settings, false);
    expect(use).toMatchObject({ length: 8000, record: 2000, story: 1200, reply: 800, free: 4000, percent: 50, leftOut: 0, state: "ok" });
    expect(describeUse(use, false)).toBe("The model's memory is about 50% full: 25% the record and rules, 15% the story so far, 10% kept free for the reply. Every message of this session is still sent word for word.");
  });

  test("from 85% it is tight; with nothing left, or messages left out and no summary, it is full", () => {
    expect(contextUse({ systemTokens: 2000, historyTokens: 4100, historyDropped: 0 }, settings, false).state).toBe("tight");
    expect(contextUse({ systemTokens: 2000, historyTokens: 5200, historyDropped: 0 }, settings, false).state).toBe("full");
    expect(contextUse({ systemTokens: 2000, historyTokens: 3000, historyDropped: 4 }, settings, false).state).toBe("full");
    // Messages the summary stands in for are the system working as meant.
    expect(contextUse({ systemTokens: 2000, historyTokens: 3000, historyDropped: 4 }, settings, true).state).toBe("ok");
  });

  test("it says what happened to the oldest messages", () => {
    const use = contextUse({ systemTokens: 2000, historyTokens: 3000, historyDropped: 4 }, settings, true);
    expect(describeUse(use, true)).toContain("The oldest 4 messages are no longer sent word for word; the summary stands in for them.");
    expect(describeUse(contextUse({ systemTokens: 2000, historyTokens: 3000, historyDropped: 1 }, settings, false), false)).toContain("The oldest 1 message was left out to make room, with no summary to stand in.");
  });

  test("odd numbers do not break it", () => {
    const use = contextUse({ systemTokens: 9000, historyTokens: 9000, historyDropped: -2 }, { contextLength: 0, replyReserve: 500 }, false);
    expect(use.percent).toBe(100);
    expect(use.free).toBe(0);
    expect(use.leftOut).toBe(0);
  });

  test("a real turn records what the meter needs", async () => {
    const t = await sampleApp();
    t.provider.narration = ["Mara nodded."];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I sit down." });
    const debug = (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages.at(-1).debug;
    const world = (await t.json("GET", `/api/worlds/${t.worldId}`)).world;
    const use = contextUse(debug, world.settings, false);
    expect(use.record).toBeGreaterThan(100);
    expect(use.story).toBeGreaterThan(0);
    expect(use.record + use.story + use.reply + use.free).toBe(use.length);
  });
});
