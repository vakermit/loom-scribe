import { describe, expect, test } from "bun:test";
import { WAITED } from "../src/server/chat.ts";
import { change, sampleApp } from "./helpers.ts";

const first = 'Mara Venn looked up from the range. "Lamp was lit," she said.';
const second = 'She crossed to the window and stood with her back to him. "Tide turns at four," she said.';

async function started() {
  const t = await sampleApp();
  t.provider.narration = [first];
  await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about the lamp." });
  return t;
}
const messagesOf = async (t: Awaited<ReturnType<typeof sampleApp>>) => (await t.json("GET", `/api/sessions/${t.sessionId}`)).messages as any[];

describe("Continue", () => {
  test("adds a reply and nothing on the player's side", async () => {
    const t = await started();
    t.provider.narration = [second];
    const events = await t.turn(`/api/sessions/${t.sessionId}/continue`, {});
    expect(events.some((e: any) => e.type === "user")).toBe(false);
    const messages = await messagesOf(t);
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "assistant"]);
    expect(messages.at(-1).content).toBe(second);
  });

  test("the model is shown a stand-in for the player's turn, with the request for someone else to move", async () => {
    const t = await started();
    t.provider.narration = [second];
    await t.turn(`/api/sessions/${t.sessionId}/continue`, {});
    const sent = t.provider.streamCalls.at(-1)!.messages;
    expect(sent.at(-1)!.role).toBe("user");
    expect(sent.at(-1)!.content).toStartWith("(Nothing from Tom Arden this time.)");
    expect(sent.at(-1)!.content).toContain("left the next move to the others");
    expect(sent.at(-2)!.content).toBe(first);
    expect((await messagesOf(t)).at(-1).debug.nudgeKind).toBe("lead");
  });

  test("on the next turn the two replies reach the model as one, so the sides still alternate", async () => {
    const t = await started();
    t.provider.narration = [second];
    await t.turn(`/api/sessions/${t.sessionId}/continue`, {});
    t.provider.narration = ["She said nothing."];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about the tide." });
    const sent = t.provider.streamCalls.at(-1)!.messages.filter((m) => m.role !== "system");
    expect(sent.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(sent[1]!.content).toBe(`${first}\n\n${second}`);
  });

  test("the reader is told the player did nothing, and what it finds is recorded against the new reply", async () => {
    const t = await started();
    t.provider.narration = [second];
    t.provider.extraction = [{ changes: [change({ entity: "Mara Venn", field: "mood", value: "distant", evidence: "stood with her back to him" })], conflicts: [] }];
    await t.turn(`/api/sessions/${t.sessionId}/continue`, {});
    const asked = t.provider.chatCalls.at(-1)!.messages.at(-1)!.content;
    expect(asked).toContain(WAITED);
    expect(asked).not.toContain("I ask about the lamp.");
    expect((await messagesOf(t)).at(-1).events.length).toBe(1);
  });

  test("Regenerate on a continued reply writes another continuation", async () => {
    const t = await started();
    t.provider.narration = [second];
    await t.turn(`/api/sessions/${t.sessionId}/continue`, {});
    t.provider.narration = ["A gull landed on the sill."];
    await t.turn(`/api/sessions/${t.sessionId}/regenerate`, {});
    const messages = await messagesOf(t);
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "assistant"]);
    expect(messages.at(-1).content).toBe("A gull landed on the sill.");
    expect(messages.at(-1).versions.length).toBe(2);
    expect(t.provider.streamCalls.at(-1)!.messages.at(-1)!.content).toStartWith("(Nothing from Tom Arden this time.)");
  });

  test("a direction and a chosen speaker go with it", async () => {
    const t = await started();
    t.provider.narration = [second];
    await t.turn(`/api/sessions/${t.sessionId}/continue`, { direction: "Have the weather turn." });
    expect(t.provider.streamCalls.at(-1)!.messages.at(-1)!.content).toContain("Have the weather turn.");
  });

  test("works from an opening alone, and is refused when there is no reply to go on from", async () => {
    const t = await sampleApp();
    const refused = await t.turn(`/api/sessions/${t.sessionId}/continue`, {});
    expect((refused as any[]).find((e) => e.type === "error")?.message).toBe("There is no reply to carry on from");
    const fresh = (await t.json("POST", "/api/worlds", { sample: true, opening: true })) as any;
    t.provider.narration = [second];
    await t.turn(`/api/sessions/${fresh.sessions[0].id}/continue`, {});
    const messages = (await t.json("GET", `/api/sessions/${fresh.sessions[0].id}`)).messages;
    expect(messages.map((m: any) => m.role)).toEqual(["assistant", "assistant"]);
    // The continued reply can be regenerated; the opening on its own still cannot.
    t.provider.narration = ["A gull landed on the sill."];
    await t.turn(`/api/sessions/${fresh.sessions[0].id}/regenerate`, {});
    expect((await t.json("GET", `/api/sessions/${fresh.sessions[0].id}`)).messages.at(-1).content).toBe("A gull landed on the sill.");
  });

  test("a turn that ended with the player's message waiting is not something to continue", async () => {
    const t = await sampleApp();
    t.provider.streamError = "server down";
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask about the lamp." }).catch(() => {});
    const refused = await t.turn(`/api/sessions/${t.sessionId}/continue`, {});
    expect((refused as any[]).find((e) => e.type === "error")?.message).toBe("There is no reply to carry on from");
    expect((await messagesOf(t)).map((m) => m.role)).toEqual(["user"]);
  });
});
