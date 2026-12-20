import { describe, expect, test } from "bun:test";
import { lastUserTurn, withRecord } from "../src/server/proxy.ts";
import { change, sampleApp, testApp } from "./helpers.ts";

const chatml = (turns: [string, string][], open = "assistant") => turns.map(([role, text]) => `<|im_start|>${role}\n${text}<|im_end|>\n`).join("") + `<|im_start|>${open}\n`;

describe("where the record goes in a prompt", () => {
  const R = "RECORD";
  test("after the system heading of the chat format in use", () => {
    expect(withRecord("<|im_start|>system\nBe brief.<|im_end|>\n", R)).toBe("<|im_start|>system\nRECORD\n\nBe brief.<|im_end|>\n");
    expect(withRecord("<|begin_of_text|><|start_header_id|>system<|end_header_id|>\n\nBe brief.<|eot_id|>", R)).toBe("<|begin_of_text|><|start_header_id|>system<|end_header_id|>\n\nRECORD\n\nBe brief.<|eot_id|>");
    expect(withRecord("<s>[SYSTEM_PROMPT] Be brief.[/SYSTEM_PROMPT][INST] Hi[/INST]", R)).toBe("<s>[SYSTEM_PROMPT] RECORD\n\nBe brief.[/SYSTEM_PROMPT][INST] Hi[/INST]");
  });

  test("at the head of the first turn when there is no system part", () => {
    expect(withRecord("<s>[INST] Hi[/INST]", R)).toBe("<s>[INST] RECORD\n\nHi[/INST]");
    expect(withRecord("<bos><start_of_turn>user\nHi<end_of_turn>\n", R)).toBe("<bos><start_of_turn>user\nRECORD\n\nHi<end_of_turn>\n");
    expect(withRecord("<|im_start|>user\nHi<|im_end|>\n", R)).toBe("<|im_start|>user\nRECORD\n\nHi<|im_end|>\n");
  });

  test("at the very top of a prompt in no format it knows, but after an opening token", () => {
    expect(withRecord("Mara: Evening.\nTom:", R)).toBe("RECORD\n\nMara: Evening.\nTom:");
    expect(withRecord("<s>Once upon a time", R)).toBe("<s>RECORD\n\nOnce upon a time");
  });
});

describe("finding the player's newest turn", () => {
  test("in each chat format", () => {
    expect(lastUserTurn(chatml([["system", "Be brief."], ["user", "I knock."], ["assistant", "The door opens."], ["user", "I step inside.\nI look around."]]))).toBe("I step inside.\nI look around.");
    expect(lastUserTurn("<|start_header_id|>user<|end_header_id|>\n\nI knock.<|eot_id|><|start_header_id|>assistant<|end_header_id|>\n\n")).toBe("I knock.");
    expect(lastUserTurn("<s>[INST] I knock.[/INST] The door opens.</s>[INST] I step inside.[/INST]")).toBe("I step inside.");
    expect(lastUserTurn("<start_of_turn>user\nI knock.<end_of_turn>\n<start_of_turn>model\n")).toBe("I knock.");
    expect(lastUserTurn("### Instruction:\nI knock.\n### Response:\n")).toBe("I knock.");
  });

  test("nothing when the prompt is in no format it knows", () => {
    expect(lastUserTurn("Mara: Evening.\nTom: I knock.\nMara:")).toBe("");
  });
});

describe("POST /v1/completions", () => {
  const completion = (text: string) => () => Response.json({ object: "text_completion", choices: [{ text, finish_reason: "stop" }] });

  test("the record is written into the prompt, the reply comes back unchanged, and it is read for changes", async () => {
    const t = await sampleApp();
    const reply = "Mara Venn handed Tom Arden the brass key without a word.";
    t.provider.forwardResponse = completion(reply);
    t.provider.extraction.push({ changes: [change({ entity: "Brass Key", entity_type: "item", field: "holder", value: "Tom Arden", evidence: "handed Tom Arden the brass key" })] });
    const prompt = chatml([["system", "You are a storyteller."], ["user", "I ask Mara Venn for the brass key."]]);
    const res = await t.call("POST", "/v1/completions", { model: "loom-scribe", prompt, max_tokens: 200, stop: ["<|im_end|>"] });
    expect(await res.json()).toEqual({ object: "text_completion", choices: [{ text: reply, finish_reason: "stop" }] });

    const sent = t.provider.forwarded[0]!;
    expect(sent.path).toBe("/completions");
    expect(sent.body.model).toBe("test-model");
    expect(sent.body.stop).toEqual(["<|im_end|>"]);
    expect(sent.body.max_tokens).toBe(200);
    expect(sent.body.prompt).toStartWith("<|im_start|>system\n");
    expect(sent.body.prompt).toContain("Mara Venn");
    expect(sent.body.prompt).toContain("# How to write");
    // The client's own prompt is all still there, in order, after the record.
    expect(sent.body.prompt).toEndWith("You are a storyteller.<|im_end|>\n<|im_start|>user\nI ask Mara Venn for the brass key.<|im_end|>\n<|im_start|>assistant\n");

    await Bun.sleep(30);
    // The reader was shown the player's turn and the reply, not the whole prompt.
    const reading = t.provider.chatCalls[0]!.messages.at(-1)!.content;
    expect(reading).toContain("I ask Mara Venn for the brass key.");
    expect(reading).toContain(reply);
    expect(reading).not.toContain("You are a storyteller.");
    const key = (await t.json("GET", `/api/worlds/${t.worldId}`)).entities.find((e: any) => e.name === "Brass Key");
    expect(key.data.holder).toBe(t.id("Tom Arden"));
  });

  test("a streamed reply is passed on as it came and read from its text pieces", async () => {
    const t = await sampleApp();
    const sse = ["Mara Venn ", "lit the lamp."].map((text) => `data: ${JSON.stringify({ choices: [{ text, finish_reason: null }] })}\n\n`).join("") + `data: ${JSON.stringify({ choices: [{ text: "", finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;
    t.provider.forwardResponse = () => new Response(sse, { headers: { "content-type": "text/event-stream" } });
    const res = await t.call("POST", "/v1/completions", { prompt: "Mara: Evening.\nTom: I wait.\nMara:", stream: true });
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(await res.text()).toBe(sse);
    await Bun.sleep(30);
    expect(t.provider.chatCalls[0]!.messages.at(-1)!.content).toContain("Mara Venn lit the lamp.");
    // A prompt in no known format: the record goes on top, and the reader is given the reply alone.
    expect(t.provider.forwarded[0]!.body.prompt).toEndWith("\n\nMara: Evening.\nTom: I wait.\nMara:");
  });

  test("with no world, or a prompt that is not one string, the request is passed through as it came", async () => {
    const bare = testApp();
    bare.provider.forwardResponse = completion("Hello.");
    await (await bare.call("POST", "/v1/completions", { model: "m", prompt: "Say hello." })).text();
    expect(bare.provider.forwarded[0]).toEqual({ path: "/completions", body: { model: "m", prompt: "Say hello." } });

    const t = await sampleApp();
    t.provider.forwardResponse = completion("Hello.");
    await (await t.call("POST", "/v1/completions", { model: "m", prompt: ["One.", "Two."] })).text();
    await (await t.call("POST", "/v1/completions", { model: "m", prompt: [1, 2, 3] })).text();
    expect(t.provider.forwarded.map((f) => f.body.prompt)).toEqual([["One.", "Two."], [1, 2, 3]]);
    await Bun.sleep(30);
    expect(t.provider.chatCalls).toHaveLength(0);
    // A list of one string is one prompt.
    await (await t.call("POST", "/v1/completions", { model: "m", prompt: ["I look at Mara Venn."] })).text();
    expect(t.provider.forwarded[2]!.body.prompt).toContain("# How to write");
    expect((await t.call("POST", "/v1/completions", { model: "m" })).status).toBe(400);
  });

  test("an error from the model server reaches the client as it is", async () => {
    const t = await sampleApp();
    t.provider.forwardResponse = () => Response.json({ error: { message: "Unexpected endpoint" } }, { status: 404 });
    const res = await t.call("POST", "/v1/completions", { prompt: "Hi" });
    expect(res.status).toBe(404);
    expect(((await res.json()) as any).error.message).toBe("Unexpected endpoint");
  });
});
