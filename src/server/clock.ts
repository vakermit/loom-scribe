import type { Entity, Template, World } from "../shared/types.ts";
import type { EntityMap, NewEvent } from "./events.ts";
import type { ChatRequest } from "./providers/types.ts";
import { norm } from "./util.ts";

/**
 * Keeping the story's clock.
 *
 * The first design put the day and the time of day on the reader's checklist with everything else. A 12B model read
 * them well, but in the one run made that way the rest of the reading came out a little lower on every count: 29 of
 * 32 expected changes found where it had been 30, and 4 wrong moves saved in the long replies where it had been 2.
 * One run cannot tell that from chance, and there is no need to: who is where matters more than what hour it is, so
 * the clock is asked about apart, in one small question, and only when the exchange uses a word about time. The
 * checklist, and the record the reader is shown, are exactly what they were (a test holds them to it).
 */

/** Words that make the question worth asking. Wide on purpose: a needless question costs a second, a missed night costs the day. */
const TIME_WORDS =
  /\b(dawn|daybreak|sunrise|first light|morning|noon|midday|afternoon|evening|dusk|sunset|sundown|twilight|night|nightfall|midnight|days?|weeks?|hours?|slept|sleeps?|asleep|woke|wakes?|awoke|later)\b/i;

export const CLOCK_LOOK = "You keep the clock of a story. Answer from what the narration shows, and nothing else.";

const UNKNOWN = "not shown";

export function clockOf(entities: EntityMap): Entity | undefined {
  for (const e of entities.values()) if (e.type === "clock") return e;
  return undefined;
}

/** The question, or nothing when the world keeps no clock or the exchange says nothing about time. */
export function buildClockLook(input: {
  model: string;
  world: World;
  template: Template;
  entities: EntityMap;
  userText: string;
  replyText: string;
}): { request: ChatRequest; clock: Entity; options: string[] } | undefined {
  const { world, template, entities, userText, replyText } = input;
  const clock = clockOf(entities);
  const options = template.types.clock?.fields.time_of_day?.options ?? [];
  if (!clock || options.length === 0 || !TIME_WORDS.test(`${userText}\n${replyText}`)) return undefined;
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");
  const day = text(clock.data.day);
  const hour = text(clock.data.time_of_day);
  const player = world.playerId ? entities.get(world.playerId) : undefined;
  const who = player ? `The player, as ${player.name}, wrote` : "The player wrote";
  const content = [
    `RECORD\nday: ${day || UNKNOWN}\ntime of day: ${hour || UNKNOWN}`,
    `EXCHANGE\n${who}:\n${userText}\n\nThe narrator replied:\n${replyText}`,
    [
      "QUESTIONS",
      '"quote": the few words of the narration that show what time it has become, or how much time has gone by, copied exactly. Empty when the narration shows neither.',
      '"time_of_day": the part of the day those words show it to be when the exchange ends.',
      `"day": the day it is when the exchange ends, written the way the record writes it${day ? ` ("${day}")` : ""}. A night passing makes it the next day; "three days passed" makes it three days on.`,
    ].join("\n"),
    'Only what the narration shows happening moves the clock. A time that somebody speaks of, remembers, expects or plans for does not: for those, and when nothing is said about time, leave "quote" empty and repeat the record.',
  ].join("\n\n");
  return {
    clock,
    options,
    request: {
      model: input.model,
      temperature: 0,
      max_tokens: 1200,
      messages: [
        { role: "system", content: CLOCK_LOOK },
        { role: "user", content },
      ],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "story_clock",
          strict: true,
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["quote", "time_of_day", "day"],
            // The words come first, so that the model has found them before it names the hour.
            properties: { quote: { type: "string" }, time_of_day: { type: "string", enum: [...options, UNKNOWN] }, day: { type: "string" } },
          },
        },
      },
    },
  };
}

/** Other words for the parts of the day the default list names. */
const NAMES: Record<string, string> = { daybreak: "dawn", sunrise: "dawn", midday: "noon", dusk: "evening", sunset: "evening", sundown: "evening", twilight: "evening", nightfall: "night", midnight: "night" };
const PARTS = "dawn|daybreak|sunrise|morning|noon|midday|afternoon|evening|dusk|sunset|sundown|twilight|night|nightfall|midnight";
const NAMED = new RegExp(`\\b(${PARTS})\\b`);
const NAMED_ALL = new RegExp(`\\b(${PARTS})\\b`, "g");
/** A part of the day named as a stretch of time or as another day's: "all morning", "since dawn", "last night", "every evening". */
const STRETCH = new RegExp(`\\b(all|the whole|since|every|each|last|yesterday|tomorrow|one|the previous) (the )?(${PARTS})\\b`, "g");

const SPEECH = /"[^"]*"|\u201c[^\u201d]*\u201d/g;

/**
 * Reads the answer. The clock moves only when the answer differs from the record and its quote is found in the
 * exchange outside anybody's speech: "Come back at dawn," she said, is talk about a time and not the time.
 */
export function parseClockLook(raw: string, clock: Entity, options: string[], userText: string, replyText: string): NewEvent[] {
  const text = raw.replace(/<think>[\s\S]*?<\/think>/g, "");
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  } catch {
    return [];
  }
  const quote = typeof parsed.quote === "string" ? parsed.quote.trim() : "";
  const told = ` ${norm(`${userText}\n${replyText}`.replace(SPEECH, " "))} `;
  const outside = quote.replace(SPEECH, " ");
  const words = norm(outside);
  if (!words || !told.includes(` ${words} `)) return [];
  // A quote that takes in somebody's speech has to show the time in the part that is not speech: '"At dawn," she said' does not.
  if (outside !== quote && !TIME_WORDS.test(outside)) return [];

  const events: NewEvent[] = [];
  const set = (field: string, value: string) =>
    void events.push({ change: { op: "set", entityId: clock.id, field, value }, source: "extraction", status: "applied", risk: "low", confidence: 0.9, evidence: quote });
  const hourWas = typeof clock.data.time_of_day === "string" ? clock.data.time_of_day : "";
  // When the quoted words name one part of the day, that is the answer, whatever the model made of them: it quoted
  // "Dawn." and answered "morning".
  // "Where it had been all morning" says how long, not when. With those set aside, a quote that named a part of the
  // day and now names none was never about the present.
  const present = words.replace(STRETCH, " ");
  if (NAMED.test(words) && !NAMED.test(present)) return [];
  const named = [...new Set([...present.matchAll(NAMED_ALL)].map((m) => NAMES[m[0]] ?? m[0]))].filter((n) => options.includes(n));
  const answered = typeof parsed.time_of_day === "string" && options.includes(parsed.time_of_day) ? parsed.time_of_day : "";
  const hour = named.length === 1 ? named[0]! : answered;
  if (hour && hour !== hourWas) set("time_of_day", hour);

  const count = (v: string) => /^(.*?)(\d+)$/.exec(v.trim());
  const dayWas = typeof clock.data.day === "string" ? clock.data.day.trim() : "";
  const day = typeof parsed.day === "string" ? parsed.day.trim().slice(0, 60) : "";
  const was = count(dayWas);
  const now = count(day);
  // A counted day never goes backwards, and an answer in another form ("the next day") is not a day at all.
  const dayMoved = day && norm(day) !== norm(dayWas) && day !== UNKNOWN && (!was || (now !== null && Number(now[2]) > Number(was[2])));
  if (dayMoved) set("day", was && now ? `${was[1]}${Number(now[2])}` : day);
  // A night passing is the part a small model leaves out: it answers "morning" and keeps "Day 1" (1 of 3 day changes
  // found, against 7 of 8 for the time of day). So when the time of day has gone back round and the day was left
  // alone, a counted day moves on by one.
  else if (hour && hourWas && was && options.indexOf(hour) < options.indexOf(hourWas)) set("day", `${was[1]}${Number(was[2]) + 1}`);
  return events;
}
