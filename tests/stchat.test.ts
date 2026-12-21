import { describe, expect, test } from "bun:test";
import { parseChat } from "../src/server/stchat.ts";
import { sampleApp } from "./helpers.ts";

const line = (o: unknown) => JSON.stringify(o);
const head = { user_name: "Sam", character_name: "Seren", create_date: "2026-01-02@10h00m00s", chat_metadata: {} };
const chat = (...rows: unknown[]) => [head, ...rows].map(line).join("\n");
const bot = (mes: string, extra: object = {}) => ({ name: "Seren", is_user: false, is_system: false, send_date: "January 2, 2026 10:01am", mes, ...extra });
const me = (mes: string, extra: object = {}) => ({ name: "Sam", is_user: true, is_system: false, send_date: "January 2, 2026 10:02am", mes, ...extra });

describe("reading a SillyTavern chat", () => {
  test("messages come across in order, each on its own side", () => {
    const out = parseChat(chat(bot("Seren looked up. \"You came.\""), me("I sit down."), bot("\"Tea?\" she asked.")));
    expect(out.title).toBe("Chat with Seren");
    expect(out.messages.map((m) => m.role)).toEqual(["assistant", "user", "assistant"]);
    expect(out.messages[1]!.content).toBe("I sit down.");
    expect(out.notes[0]).toBe("3 messages imported from a chat with Seren.");
    expect(out.notes.at(-1)).toContain("Only the words were imported");
  });

  test("{{user}} and {{char}} are filled in, with this world's player where there is one", () => {
    const text = chat(bot("{{char}} waved at {{user}}."), me("I wave back at {{char}}."));
    expect(parseChat(text).messages[0]!.content).toBe("Seren waved at Sam.");
    const here = parseChat(text, { playerName: "Tom Arden" });
    expect(here.messages[0]!.content).toBe("Seren waved at Tom Arden.");
    expect(here.notes.join(" ")).toContain("In that chat you were called Sam; in this world the player character is Tom Arden.");
  });

  test("system notes and empty messages are left out, and say so", () => {
    const out = parseChat(chat(bot("Hello."), { name: "System", is_user: false, is_system: true, mes: "Chat branch created." }, me("   "), me("Hello back.")));
    expect(out.messages.map((m) => m.content)).toEqual(["Hello.", "Hello back."]);
    expect(out.notes.join(" ")).toContain("1 system or hidden message was left out.");
    expect(out.notes.join(" ")).toContain("1 empty message was left out.");
  });

  test("two in a row from one side are joined, as in a group chat", () => {
    const out = parseChat(chat(bot("Seren nodded."), { ...bot("Brann grunted."), name: "Brann" }, me("I look at them both.")));
    expect(out.messages).toHaveLength(2);
    expect(out.messages[0]!.content).toBe("Seren nodded.\n\nBrann grunted.");
    expect(out.notes.join(" ")).toContain("1 message was joined to the one before");
    expect(out.notes.join(" ")).toContain("More than one character spoke (Seren, Brann)");
  });

  test("the other swipes of a reply are kept as its other versions, with the chosen one shown", () => {
    const out = parseChat(chat(me("I knock."), bot("She opened the door.", { swipe_id: 1, swipes: ["Nobody answered.", "She opened the door.", "A dog barked inside."] })));
    const reply = out.messages[1]!;
    expect(reply.content).toBe("She opened the door.");
    expect(reply.versions!.map((v) => v.content)).toEqual(["Nobody answered.", "A dog barked inside.", "She opened the door."]);
    expect(reply.version).toBe(2);
    expect(out.notes.join(" ")).toContain("2 other versions of replies (swipes) were kept");
    // One swipe is no choice at all.
    expect(parseChat(chat(bot("Hello.", { swipes: ["Hello."] }))).messages[0]!.versions).toBeUndefined();
  });

  test("a chat with no first line about itself still reads, and a broken line is skipped", () => {
    const out = parseChat([line(bot("Hello.")), "{not json", line(me("Hi."))].join("\r\n"));
    expect(out.title).toBe("Chat with Seren");
    expect(out.messages).toHaveLength(2);
    expect(out.notes.join(" ")).toContain("1 line of the file could not be read and was skipped.");
  });

  test("what is not a chat is refused in plain words", () => {
    expect(() => parseChat("")).toThrow("empty");
    expect(() => parseChat(JSON.stringify({ format: "loom-scribe-session", version: 1 }))).toThrow("not a SillyTavern chat");
    expect(() => parseChat("hello\nthere")).toThrow("not a SillyTavern chat");
    expect(() => parseChat(chat({ name: "System", is_system: true, mes: "only this" }))).toThrow("no messages to import");
  });
});

describe("importing a chat into a world", () => {
  test("it becomes a new session with its messages and versions, and the record is left alone", async () => {
    const t = await sampleApp();
    const before = await t.json("GET", `/api/worlds/${t.worldId}`);
    const res = await t.send("POST", `/api/worlds/${t.worldId}/sessions/chat`, chat(bot("Seren looked up."), me("I sit."), bot("She poured.", { swipe_id: 0, swipes: ["She poured.", "She waited."] })));
    expect(res.status).toBe(200);
    const { session, notes } = await res.json();
    expect(session.title).toBe("Chat with Seren");
    expect(session.id).not.toBe(t.sessionId);
    expect(notes[0]).toBe("3 messages imported from a chat with Seren.");
    const got = await t.json("GET", `/api/sessions/${session.id}`);
    expect(got.messages.map((m: any) => [m.role, m.content])).toEqual([["assistant", "Seren looked up."], ["user", "I sit."], ["assistant", "She poured."]]);
    expect(got.messages[2].versions.map((v: any) => v.content)).toEqual(["She waited.", "She poured."]);
    expect(got.messages[2].version).toBe(1);
    const after = await t.json("GET", `/api/worlds/${t.worldId}`);
    expect(after.entities).toEqual(before.entities);
  });

  test("the story can go on from it", async () => {
    const t = await sampleApp();
    const { session } = await (await t.send("POST", `/api/worlds/${t.worldId}/sessions/chat`, chat(bot("Seren looked up."), me("I sit.")))).json();
    t.provider.narration = ["Seren pushed the pot across."];
    await t.turn(`/api/sessions/${session.id}/turn`, { text: "I ask for tea." });
    const got = await t.json("GET", `/api/sessions/${session.id}`);
    expect(got.messages.at(-1).content).toBe("Seren pushed the pot across.");
    // The imported words were in front of the narrator.
    expect(JSON.stringify(t.provider.streamCalls.at(-1)!.messages)).toContain("Seren looked up.");
  });

  test("a file that is not a chat changes nothing", async () => {
    const t = await sampleApp();
    const res = await t.send("POST", `/api/worlds/${t.worldId}/sessions/chat`, "not a chat");
    expect(res.status).toBe(400);
    expect((await t.json("GET", `/api/worlds/${t.worldId}`)).sessions).toHaveLength(1);
  });
});
