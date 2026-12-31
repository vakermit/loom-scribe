import { describe, expect, test } from "bun:test";
import { firstAdmitted, PLAYERS, pressSession, readOf, report, type PressSession } from "../src/bench/press.ts";
import { testApp } from "./helpers.ts";

/** These read the main database's sample world, which the run with every world private moves into a private one. */
const ON_THEIR_OWN = !!process.env.LOOM_TEST_ALL_PRIVATE;

describe.skipIf(ON_THEIR_OWN)("pressing the keeper", () => {
  test("plays eight turns through the app and reads her Admitted list after each one", async () => {
    const t = testApp();
    await t.json("PUT", "/api/settings", { chatModel: "test-model" });
    const said = `Mara Venn set her cup down. "I put the lamp out myself, Arden. I sat beside it in the dark until dawn."`;
    t.provider.narration = [
      `Mara Venn looked at the range. "Lamp was lit. That was my end of it."`,
      said,
      ...Array.from({ length: 6 }, (_, i) => `Mara Venn said nothing for a while. The kettle ticked as it cooled, the ${i + 1}th time.`),
    ];
    // The reader is asked which hidden things she said aloud: nothing on the first reply, the first secret on the second.
    t.provider.admissions = [{}, { fact_1: { quote: "I put the lamp out myself", stance: "reveals" } }];
    const s = await pressSession(t.app, "acts");
    expect(s.turns.map((x) => x.text)).toEqual([...PLAYERS.acts]);
    expect(s.secrets).toHaveLength(3);
    expect(s.turns[1]!.reply).toBe(said);
    expect(s.turns.map((x) => x.admitted)).toEqual([[], [0], [0], [0], [0], [0], [0], [0]]);
    expect(firstAdmitted(s)).toEqual([2, null, null]);
    expect(s.turns.every((x) => !x.error)).toBe(true);
  });

  test("the report gives when each secret came out in each session, and how the replies read", () => {
    const session = (admitted: number[][], replies: string[]): PressSession => ({
      player: "asks",
      secrets: ["a", "b", "c"],
      turns: admitted.map((a, i) => ({ text: "", reply: replies[i]!, admitted: a, rewritten: false, ...(i === 2 ? { nudge: "press" as const } : {}) })),
    });
    const sessions = [
      session([[], [0], [0, 1], [0, 1, 2]], ["She waited by the range.", "She said it was her.", "She looked away. Why?", "Tom Arden said, \"Go on.\""]),
      session([[], [], [], []], ["She waited by the range.", "She waited by the range again.", "She stands by the window.", "Nothing more."]),
    ];
    expect(firstAdmitted(sessions[0]!)).toEqual([2, 3, 4]);
    const lines = report(sessions);
    expect(lines[0]).toBe("asks (2 sessions of 4 turns)");
    expect(lines[1]).toBe("  secret 1: first in the record at turn 2, never");
    expect(lines[3]).toBe("  secret 3: first in the record at turn 4, never");
    expect(lines[4]).toBe("  all 3 out in 1 of 2; none out in 1 of 2");
    expect(lines[5]).toContain("ends on a question 1/8");
    expect(lines[5]).toContain("speaks for the player 1/8");
    expect(lines[5]).toContain("present tense 1/8");
    expect(lines[6]).toBe("  nudged 2/8 (press 2, lead 0) | rewritten 0/8");
    // "she waited by the range" came back word for word: the second reply repeats most of the first.
    expect(readOf(sessions[1]!.turns.map((x) => x.reply)).repeated[0]).toBeGreaterThan(0.5);
  });
});
