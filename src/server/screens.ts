/**
 * Reading a chat from a screenshot, with a model that reads images. One screenshot per request: a small model copies
 * a few messages into a small JSON answer far more reliably than a whole chat at once. Joining the pages is
 * src/shared/transcript.ts, without a model.
 *
 * The picture goes to the model server the author chose and nowhere else, and is not kept: only the text read from
 * it is, once the author builds a world from it.
 */
import type { ChatLine } from "../shared/transcript.ts";
import { parseObject } from "./builder.ts";
import type { ChatRequest, Provider } from "./providers/types.ts";
import { HttpError, clip } from "./util.ts";

/** About 8 MiB of picture once decoded. A phone's screenshot is well under it. */
export const MAX_IMAGE_CHARS = 11_500_000;
const MAX_LINES = 60;

export const READ_PROMPT = [
  "You copy a roleplay chat from a screenshot of a chat app. Answer with JSON:",
  '- "messages": every chat message in the screenshot, from the top of the screen to the bottom, each with "speaker", "side" and "text". A screenshot usually holds several: go on to the last one above the box for typing.',
  '- "speaker": the name shown above or beside the message. Where the app shows no name for it, write an empty string; never guess a name from the words of the message.',
  '- "side": "left" or "right", the side of the screen its bubble sits against.',
  '- "text": the message exactly as written, every word, with its paragraphs. Keep *asterisks* and quotation marks as they are. A message cut off at the top or bottom edge: copy the part you can see.',
  "Leave out everything that is not a message: the app's buttons, menus, tabs, timestamps, counters, the box for typing, and notices from the app.",
].join("\n");

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["messages"],
  properties: { messages: { type: "array", items: { type: "object", additionalProperties: false, required: ["speaker", "side", "text"], properties: { speaker: { type: "string" }, side: { type: "string", enum: ["left", "right"] }, text: { type: "string" } } } } },
};

/** A picture as a data URL the model server will take: PNG, JPEG or WebP, and not too large. */
export function checkImage(image: unknown): string {
  if (typeof image !== "string" || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image)) throw new HttpError(400, "Send the screenshot as a PNG, JPEG or WebP picture.");
  if (image.length > MAX_IMAGE_CHARS) throw new HttpError(413, "That screenshot is too large. Anything up to 8 MB is fine.");
  return image;
}

/**
 * A small model now and then copies the scrap of a message cut off at the top of the screen and stops there. A
 * screenshot that gives fewer than two messages is read once more, and the reading with more of the chat is kept.
 */
export async function readScreenshot(deps: { provider: Provider; model: string; signal?: AbortSignal }, image: string): Promise<ChatLine[]> {
  const first = await readOnce(deps, image, 0.1);
  if (first.length >= 2) return first;
  const second = await readOnce(deps, image, 0.4);
  const size = (ls: ChatLine[]) => ls.reduce((n, l) => n + l.text.length, 0);
  return size(second) > size(first) ? second : first;
}

async function readOnce(deps: { provider: Provider; model: string; signal?: AbortSignal }, image: string, temperature: number): Promise<ChatLine[]> {
  const request: ChatRequest = {
    model: deps.model,
    temperature,
    max_tokens: 3000,
    messages: [
      { role: "system", content: READ_PROMPT },
      { role: "user", content: "Copy the chat in this screenshot.", images: [image] },
    ],
    response_format: { type: "json_schema", json_schema: { name: "chat_screenshot", strict: true, schema: SCHEMA } },
  };
  let raw: string;
  try {
    raw = await deps.provider.chat(request, deps.signal);
  } catch (err) {
    // A server without structured output rejects response_format: spell the shape out instead.
    if (deps.signal?.aborted || !/answered 4\d\d/.test(String(err))) throw err;
    if (/image|vision|multimodal/i.test(String(err))) throw new HttpError(400, `${deps.model} cannot read pictures. Choose a model that reads images.`);
    raw = await deps.provider.chat({ ...request, response_format: undefined, messages: [...request.messages, { role: "user", content: `Answer with one JSON object and nothing else, following this JSON schema: ${JSON.stringify(SCHEMA)}` }] }, deps.signal);
  }
  const answer = parseObject(raw);
  const list = Array.isArray(answer.messages) ? answer.messages : [];
  return list
    .map((m) => (m ?? {}) as Record<string, unknown>)
    .map((m): ChatLine => ({
      speaker: clip(String(m.speaker ?? "").trim(), 60),
      side: m.side === "left" || m.side === "right" ? m.side : "",
      text: clip(String(m.text ?? "").replace(/\r\n/g, "\n").trim(), 4000),
    }))
    .filter((l) => l.text)
    .slice(0, MAX_LINES);
}
