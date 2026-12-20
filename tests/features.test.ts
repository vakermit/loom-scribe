import { describe, expect, test } from "bun:test";
import { estimateTokens } from "../src/server/util.ts";
import { change, pngWithText, sampleApp } from "./helpers.ts";
import { fitSummary, summaryCap, tidySummary } from "../src/server/summary.ts";

const moodOf = async (t: Awaited<ReturnType<typeof sampleApp>>) =>
  (await t.json("GET", `/api/worlds/${t.worldId}`)).entities.find((e: any) => e.name === "Mara Venn").data.mood;

describe("branching a world", () => {
  test("a branch from a checkpoint is a second world as it was saved, and the two then go their own ways", async () => {
    const t = await sampleApp();
    t.provider.narration = ["Mara laughed.", "Mara wept.", "Mara scowled."];
    t.provider.extraction = [
      { changes: [change({ entity: "Mara Venn", field: "mood", value: "amused", evidence: "Mara laughed" })] },
      { changes: [change({ entity: "Mara Venn", field: "mood", value: "grieving", evidence: "Mara wept" })] },
      { changes: [change({ entity: "Mara Venn", field: "mood", value: "angry", evidence: "Mara scowled" })] },
    ];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I tell a joke." });
    const fork = await t.json("POST", `/api/worlds/${t.worldId}/checkpoints`, { name: "The fork" });
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I tell her the news." });

    const branch = await t.json("POST", `/api/checkpoints/${fork.id}/branch`, {});
    expect(branch.world.id).not.toBe(t.worldId);
    expect(branch.world.name).toBe("Greywick Light (branch: The fork)");
    const mood = (view: any) => view.entities.find((e: any) => e.name === "Mara Venn").data.mood;
    // The branch stands where the save stood, not where the first world has got to since.
    expect(mood(branch)).toBe("amused");
    expect(mood(await t.json("GET", `/api/worlds/${t.worldId}`))).toBe("grieving");
    expect(branch.world.playerId).toBe(branch.entities.find((e: any) => e.name === "Tom Arden").id);
    expect(branch.sessions).toHaveLength(1);
    expect(branch.sessions[0].id).not.toBe(t.sessionId);
    const copied = await t.json("GET", `/api/sessions/${branch.sessions[0].id}`);
    expect(copied.messages.map((m: any) => m.content)).toEqual(["I tell a joke.", "Mara laughed."]);
    expect(await t.json("GET", `/api/worlds/${branch.world.id}/checkpoints`)).toEqual([]);

    // Playing on in the branch leaves the first world alone.
    await t.turn(`/api/sessions/${branch.sessions[0].id}/turn`, { text: "I mock her." });
    expect(mood(await t.json("GET", `/api/worlds/${branch.world.id}`))).toBe("angry");
    expect(mood(await t.json("GET", `/api/worlds/${t.worldId}`))).toBe("grieving");
    expect((await t.json("GET", `/api/sessions/${t.sessionId}`)).messages).toHaveLength(4);
    // A change copied into the branch can be undone there without touching the first world.
    await t.json("POST", `/api/events/${copied.messages[1].events[0].id}/undo`);
    expect(mood(await t.json("GET", `/api/worlds/${t.worldId}`))).toBe("grieving");
  });

  test("a world can be branched from where it stands, with a name of your own, twice over", async () => {
    const t = await sampleApp();
    const one = await t.json("POST", `/api/worlds/${t.worldId}/branch`, {});
    const two = await t.json("POST", `/api/worlds/${t.worldId}/branch`, { name: "  What if  " });
    expect(one.world.name).toBe("Greywick Light (branch: now)");
    expect(two.world.name).toBe("What if");
    expect(new Set([t.worldId, one.world.id, two.world.id]).size).toBe(3);
    expect(two.entities.map((e: any) => e.name).sort()).toEqual((await t.json("GET", `/api/worlds/${t.worldId}`)).entities.map((e: any) => e.name).sort());
    expect((await t.json("GET", "/api/worlds")).length).toBe(3);
    expect((await t.call("POST", "/api/checkpoints/nope/branch", {})).status).toBe(404);
  });
});

describe("checkpoints", () => {
  test("loading a checkpoint brings back the record and the conversation, and can itself be taken back", async () => {
    const t = await sampleApp();
    const start = await t.json("POST", `/api/worlds/${t.worldId}/checkpoints`, { name: "  Arrival  " });
    expect(start).toMatchObject({ name: "Arrival", auto: false, messages: 0 });

    t.provider.narration = ["Mara laughed."];
    t.provider.extraction = [{ changes: [change({ entity: "Mara Venn", field: "mood", value: "amused", evidence: "Mara laughed" })] }];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I tell a joke." });
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { premise: "Changed after the checkpoint." });
    expect(await moodOf(t)).toBe("amused");

    const back = await t.json("POST", `/api/checkpoints/${start.id}/load`);
    expect(back.world.id).toBe(t.worldId);
    expect(back.world.premise).toStartWith("Greywick Light is a lighthouse");
    expect(back.world.playerId).toBe(t.id("Tom Arden"));
    expect(back.sessions.map((s: any) => s.id)).toEqual([t.sessionId]);
    expect(await moodOf(t)).toBe("wary");
    expect((await t.json("GET", `/api/sessions/${t.sessionId}`)).messages).toEqual([]);

    const saved = await t.json("GET", `/api/worlds/${t.worldId}/checkpoints`);
    expect(saved.map((c: any) => [c.name, c.auto, c.messages])).toEqual([
      ['Before loading "Arrival"', true, 2],
      ["Arrival", false, 0],
    ]);

    await t.json("POST", `/api/checkpoints/${saved[0].id}/load`);
    expect(await moodOf(t)).toBe("amused");
    const { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages.map((m: any) => m.content)).toEqual(["I tell a joke.", "Mara laughed."]);
    // Changes stay attached to the reply that made them, and can still be undone.
    await t.json("POST", `/api/events/${messages[1].events[0].id}/undo`);
    expect(await moodOf(t)).toBe("wary");

    expect((await t.json("DELETE", `/api/checkpoints/${start.id}`)).some((c: any) => c.id === start.id)).toBe(false);
    expect((await t.call("POST", `/api/checkpoints/${start.id}/load`)).status).toBe(404);
  });

  test("only the newest automatic saves are kept", async () => {
    const t = await sampleApp();
    const mine = await t.json("POST", `/api/worlds/${t.worldId}/checkpoints`, { name: "Mine" });
    for (let i = 0; i < 8; i++) await t.json("POST", `/api/checkpoints/${mine.id}/load`);
    const saved = await t.json("GET", `/api/worlds/${t.worldId}/checkpoints`);
    expect(saved.filter((c: any) => c.auto)).toHaveLength(5);
    expect(saved.filter((c: any) => !c.auto)).toHaveLength(1);
    // Each is listed with a name and when it was made, newest first.
    expect(saved.every((c: any) => c.name && !Number.isNaN(Date.parse(c.createdAt)))).toBe(true);
    expect(saved.find((c: any) => !c.auto).name).toBe("Mine");
    expect(saved.map((c: any) => c.createdAt)).toEqual([...saved.map((c: any) => c.createdAt)].sort().reverse());
  });
});

describe("rolling summary", () => {
  test("messages that no longer fit are folded into a summary the narrator is given", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { contextLength: 2000, replyReserve: 200, extraction: "off" } });
    const long = (n: number) => `Reply ${n}. ${"The tide ran on past the rock and nobody spoke. ".repeat(14)}`;
    t.provider.summaries = ["Tom arrived and Mara stonewalled him."];

    let folded = 0;
    let turns = 0;
    while (folded === 0 && turns < 12) {
      t.provider.narration = [long(++turns)];
      const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: `Turn ${turns}: I wait.` });
      folded = (events.find((e) => e.type === "changes") as any).debug.summarized?.messages ?? 0;
    }
    expect(folded).toBeGreaterThan(1);
    expect(folded % 2).toBe(0);

    const request = t.provider.chatCalls.at(-1)!.messages[1]!.content;
    expect(request).toStartWith("SUMMARY SO FAR\n(nothing yet)\n\nNEW PASSAGE\nTom Arden: Turn 1: I wait.\n\nNarrator: Reply 1.");
    const { session, messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(session.summary).toBe("Tom arrived and Mara stonewalled him.");
    expect(session.summaryThrough).toBe(messages[folded - 1].id);
    expect(messages).toHaveLength(turns * 2);

    t.provider.narration = ["Mara shrugged."];
    const next = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I ask again." });
    const sent = t.provider.streamCalls.at(-1)!.messages;
    expect(sent[0]!.content).toContain("# The story so far\nTom arrived and Mara stonewalled him.");
    expect(sent[1]).toEqual({ role: "user", content: `Turn ${folded / 2 + 1}: I wait.` });
    expect((next.find((e) => e.type === "changes") as any).debug.historyDropped).toBe(0);
  });

  test("the summary can be corrected by hand, and turned off", async () => {
    const t = await sampleApp();
    const edited = await t.json("PATCH", `/api/sessions/${t.sessionId}`, { summary: "  Tom has already seen the lens.  ", title: "First night" });
    expect(edited).toMatchObject({ summary: "Tom has already seen the lens.", title: "First night", summaryThrough: null });
    t.provider.narration = ["Mara nodded."];
    await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I sit." });
    expect(t.provider.streamCalls[0]!.messages[0]!.content).toContain("# The story so far\nTom has already seen the lens.");

    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { contextLength: 1400, replyReserve: 200, extraction: "off", summarize: "off" } });
    const before = t.provider.chatCalls.length;
    for (let i = 0; i < 6; i++) {
      t.provider.narration = ["The tide ran on. ".repeat(40)];
      await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: "I wait." });
    }
    expect(t.provider.chatCalls).toHaveLength(before);
  });
});

describe("character cards", () => {
  const card = {
    spec: "chara_card_v2",
    spec_version: "2.0",
    data: {
      name: "Old Fenn",
      description: "{{char}} is the ferryman who rows {{user}} out to the rock.",
      personality: "gruff, superstitious, kind underneath",
      scenario: "A crossing in thick fog.",
      first_mes: "{{char}} spat over the side. \"You'll want to sit still, {{user}}.\"",
      character_book: { entries: [{ keys: ["ferry", "crossing"], content: "The ferry runs only at slack water.", name: "The ferry" }] },
    },
  };

  test("a card becomes a character, its lore and an opening message", async () => {
    const t = await sampleApp();
    const res = await t.json("POST", `/api/worlds/${t.worldId}/cards?session=${t.sessionId}`, card);
    const fenn = res.entities.find((e: any) => e.name === "Old Fenn");
    expect(fenn.type).toBe("character");
    expect(fenn.data.description).toBe("Old Fenn is the ferryman who rows Tom Arden out to the rock.");
    expect(fenn.data.personality).toEqual(["gruff", "superstitious", "kind underneath"]);
    expect(res.entities.find((e: any) => e.name === "The ferry").data.keywords).toEqual(["ferry", "crossing"]);
    expect(res.card).toMatchObject({ name: "Old Fenn", greeted: true });
    expect(res.card.notes.join(" ")).toContain("already has a premise");
    const { messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(messages.map((m: any) => [m.role, m.content])).toEqual([["assistant", "Old Fenn spat over the side. \"You'll want to sit still, Tom Arden.\""]]);

    const again = await t.json("POST", `/api/worlds/${t.worldId}/cards?session=${t.sessionId}`, card);
    expect(again.entities.filter((e: any) => e.name === "Old Fenn")).toHaveLength(1);
    expect(again.card.greeted).toBe(false);
    expect(again.card.notes[0]).toBe("2 entries were skipped because the world already has entries with those names.");
  });

  test("a card can start an empty world, and a bad file is refused plainly", async () => {
    const t = await sampleApp();
    const empty = await t.json("POST", "/api/worlds", { name: "Fog", templateId: "characters-narrative" });
    const res = await t.json("POST", `/api/worlds/${empty.world.id}/cards`, card);
    expect(res.world.premise).toBe("A crossing in thick fog.");
    expect(res.card.notes.at(-1)).toContain("no player character yet");

    const bad = await t.call("POST", `/api/worlds/${empty.world.id}/cards`, { nothing: "here" });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as any).error).toBe("The card has no character name.");
  });
});

describe("a second fold", () => {
  test("covers only what the first one did not, and builds on the summary so far", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { contextLength: 2000, replyReserve: 200, extraction: "off" } });
    const long = (n: number) => `Reply ${n}. ${"The tide ran on past the rock and nobody spoke. ".repeat(14)}`;
    t.provider.summaries = ["First summary.", "Second summary."];

    const folds: { messages: number; request: string }[] = [];
    for (let turn = 1; folds.length < 2 && turn <= 30; turn++) {
      t.provider.narration = [long(turn)];
      const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: `Turn ${turn}: I wait.` });
      const done = (events.find((e) => e.type === "changes") as any).debug.summarized;
      if (done?.messages) folds.push({ messages: done.messages, request: t.provider.chatCalls.at(-1)!.messages[1]!.content });
    }
    expect(folds).toHaveLength(2);
    const firstNew = folds[0]!.messages / 2 + 1;
    expect(folds[1]!.request).toStartWith(`SUMMARY SO FAR\nFirst summary.\n\nNEW PASSAGE\nTom Arden: Turn ${firstNew}: I wait.`);
    expect(folds[1]!.request).not.toContain("Reply 1.");
    const { session, messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(session.summary).toBe("Second summary.");
    expect(session.summaryThrough).toBe(messages[folds[0]!.messages + folds[1]!.messages - 1].id);
  });
});

describe("summaries under strain", () => {
  const long = (n: number) => `Reply ${n}. ${"The tide ran on past the rock and nobody spoke. ".repeat(14)}`;

  test("a failing summarizer does not fail the turn", async () => {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { contextLength: 2000, replyReserve: 200, extraction: "off" } });
    t.provider.summaryError = "Model server answered 500: out of memory";
    let summarized: any;
    let last: any;
    for (let n = 1; !summarized && n <= 12; n++) {
      t.provider.narration = [long(n)];
      const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: `Turn ${n}: I wait.` });
      last = events.at(-1);
      summarized = (events.find((e) => e.type === "changes") as any)?.debug.summarized;
      expect(last).toEqual({ type: "done" });
    }
    expect(summarized).toMatchObject({ messages: 0, error: "Model server answered 500: out of memory" });
    const { session, messages } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    expect(session.summary).toBe("");
    expect(session.summaryThrough).toBeNull();
    expect(messages.at(-1).debug.summarized.error).toContain("out of memory");
  });

  test("with a summary in place, system prompt, sent history and reply reserve still fit the context", async () => {
    const t = await sampleApp();
    const contextLength = 2000;
    const replyReserve = 200;
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { contextLength, replyReserve, extraction: "off" } });
    const summary = `Tom rowed out at slack water and Mara met him on the landing stage. ${"She would not say why the lamp was dark, and he wrote down everything. ".repeat(18)}`;
    await t.json("PATCH", `/api/sessions/${t.sessionId}`, { summary });
    t.provider.summaries = Array.from({ length: 30 }, () => summary);
    for (let n = 1; n <= 10; n++) {
      t.provider.narration = [long(n)];
      await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: `Turn ${n}: I wait.` });
    }
    expect(t.provider.chatCalls.length).toBeGreaterThan(0); // the summary was refolded along the way
    for (const call of t.provider.streamCalls) {
      const [system, ...history] = call.messages;
      // Longer than this context allows a summary to be, so only its newest sentences are sent.
      expect(system!.content).toContain("# The story so far\nShe would not say why the lamp was dark");
      expect(system!.content).not.toContain("Tom rowed out");
      const used = estimateTokens(system!.content) + history.reduce((n, m) => n + estimateTokens(m.content) + 4, 0) + replyReserve;
      expect(used).toBeLessThanOrEqual(contextLength);
    }
  });
});

describe("a summary that will not stay short", () => {
  const long = (n: number) => `Reply ${n}. ${"The tide ran on past the rock and nobody spoke. ".repeat(14)}`;
  const rambling = `Tom rowed out at slack water. ${"Mara would not say why the lamp was dark. ".repeat(40)}In the end she gave him the key.`;

  async function foldOnce(summaries: string[]) {
    const t = await sampleApp();
    await t.json("PATCH", `/api/worlds/${t.worldId}`, { settings: { contextLength: 2000, replyReserve: 200, extraction: "off" } });
    t.provider.summaries = summaries;
    let folded = 0;
    for (let n = 1; folded === 0 && n <= 12; n++) {
      t.provider.narration = [long(n)];
      const events = await t.turn(`/api/sessions/${t.sessionId}/turn`, { text: `Turn ${n}: I wait.` });
      folded = (events.find((e) => e.type === "changes") as any).debug.summarized?.messages ?? 0;
    }
    const { session } = await t.json("GET", `/api/sessions/${t.sessionId}`);
    return { t, summary: session.summary as string };
  }

  test("the room a summary may take grows with the context, within limits", () => {
    expect(summaryCap(2048)).toBe(307);
    expect(summaryCap(600)).toBe(150);
    expect(summaryCap(32768)).toBe(500);
  });

  test("an overlong summary is sent back once to be shortened", async () => {
    const { t, summary } = await foldOnce([rambling, "Tom rowed out. Mara stalled, then gave him the key."]);
    expect(summary).toBe("Tom rowed out. Mara stalled, then gave him the key.");
    expect(t.provider.chatCalls).toHaveLength(2);
    expect(t.provider.chatCalls[1]!.messages[0]!.content).toContain("has grown too long");
    expect(t.provider.chatCalls[1]!.messages[1]!.content).toBe(rambling);
  });

  test("one that is still too long keeps its newest sentences, and is never asked about a third time", async () => {
    const { t, summary } = await foldOnce([rambling, rambling, "unused"]);
    expect(t.provider.chatCalls).toHaveLength(2);
    expect(estimateTokens(summary)).toBeLessThanOrEqual(summaryCap(2000));
    expect(summary).toEndWith("In the end she gave him the key.");
    expect(summary).not.toContain("Tom rowed out");
  });

  test("a short summary costs no second call", async () => {
    const { t, summary } = await foldOnce(["Tom arrived and Mara stonewalled him."]);
    expect(summary).toBe("Tom arrived and Mara stonewalled him.");
    expect(t.provider.chatCalls).toHaveLength(1);
  });

  test("fitting keeps whole sentences from the end", () => {
    const text = "One thing happened. Then another thing happened. And at last a third.";
    expect(fitSummary(text, 500)).toBe(text);
    expect(fitSummary(text, 16)).toBe("Then another thing happened. And at last a third.");
    expect(fitSummary(text, 1)).toBe("And at last a third.");
  });

  test("a heading, a copy of the passage and a sentence cut off by the length limit are removed", () => {
    const speakers = ["Tom Arden", "Narrator"];
    expect(tidySummary("SUMMARY\nTom arrived. Mara stalled.", speakers)).toBe("Tom arrived. Mara stalled.");
    expect(tidySummary("**Updated summary:**\n\nTom arrived.", speakers)).toBe("Tom arrived.");
    expect(tidySummary("Tom arrived. Mara stalled.\n\nTom Arden: I ask whether anyone visits.\n\nMara nods. \"Aye, I", speakers)).toBe("Tom arrived. Mara stalled.");
    expect(tidySummary("Tom arrived. Mara stalled. And then she", speakers)).toBe("Tom arrived. Mara stalled.");
    expect(tidySummary("<think>hm</think>Tom Arden asked about the winters. Mara answered.", speakers)).toBe("Tom Arden asked about the winters. Mara answered.");
    expect(tidySummary("no full stop anywhere", speakers)).toBe("no full stop anywhere");
  });
});

describe("character cards, more", () => {
  const card = {
    spec: "chara_card_v2",
    spec_version: "2.0",
    data: {
      name: "Old Fenn",
      description: "{{char}} is the ferryman who rows {{user}} out to the rock.",
      personality: "gruff, superstitious, kind underneath",
      first_mes: "{{char}} spat over the side.",
    },
  };

  test("a card's character arrives through the event log and undoing its create removes it", async () => {
    const t = await sampleApp();
    await t.json("POST", `/api/worlds/${t.worldId}/cards`, card);
    const log = await t.json("GET", `/api/worlds/${t.worldId}/events?limit=500`);
    const created = log.find((e: any) => e.summary === "New character: Old Fenn");
    expect(created).toMatchObject({ source: "seed", status: "applied" });
    expect(created.change).toMatchObject({ op: "create", type: "character", name: "Old Fenn" });
    const after = await t.json("POST", `/api/events/${created.id}/undo`);
    expect(after.entities.some((e: any) => e.name === "Old Fenn")).toBe(false);
  });

  test("a PNG card posted as raw bytes makes the same character as the JSON card", async () => {
    const fromJson = await sampleApp();
    const fromPng = await sampleApp();
    const a = await fromJson.json("POST", `/api/worlds/${fromJson.worldId}/cards`, card);
    const bytes = pngWithText({ chara: Buffer.from(JSON.stringify(card), "utf8").toString("base64") });
    const res = await fromPng.send("POST", `/api/worlds/${fromPng.worldId}/cards`, bytes, { "content-type": "image/png" });
    expect(res.status).toBe(200);
    const b = (await res.json()) as any;
    const fenn = (view: any) => {
      const { id: _id, worldId: _w, ...rest } = view.entities.find((e: any) => e.name === "Old Fenn");
      return rest;
    };
    expect(fenn(b)).toEqual(fenn(a));
    expect(fenn(b).data.description).toBe("Old Fenn is the ferryman who rows Tom Arden out to the rock.");
    expect(b.card).toEqual(a.card);
  });
});
