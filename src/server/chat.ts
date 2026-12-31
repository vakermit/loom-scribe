import type { Entity, Message, MessageVersion, Session, TurnDebug, TurnEvent, WorldEvent } from "../shared/types.ts";
import { assembleContext, sceneOf, stripEcho, styleTense } from "./context.ts";
import type { DB } from "./db.ts";
import { loadEntities, rebuild, recordEvents, retractMessageEvents, supersedeMessageEvents } from "./events.ts";
import { correctionText, runExtraction } from "./extract.ts";
import type { ChatMessage, Provider } from "./providers/types.ts";
import {
  type ProviderConfig,
  addMessage,
  deleteMessage,
  getMessage,
  getSession,
  getWorld,
  listMessages,
  setCorrections,
  setVersions,
  setWorldModels,
  updateMessage,
  samplerParams,
} from "./store.ts";
import { MIN_FOR_MEANING, allPieces, recall, recallBudget, terms } from "./recall.ts";
import { similarities } from "./embeddings.ts";
import { hiddenOf, toldOf } from "./admit.ts";
import { type Shape, shapeReply, styleParagraphs, tailBegun } from "./shape.ts";
import { restyleOpening } from "./opening.ts";
import { cleanRoll, ruling } from "./dice.ts";
import { foldHistory, unsummarized } from "./summary.ts";
import { wornPhrases } from "./worn.ts";
import { LOOP_WORDS, MAX_SWAPS, loopAt, pickOther, runsOf } from "./loops.ts";
import { templateOf } from "./templates.ts";
import { HttpError, norm } from "./util.ts";

export interface TurnDeps {
  db: DB;
  provider: Provider;
  config: ProviderConfig;
}

/**
 * Roleplay finetunes like to close with a prompt to the player: "What will you do next?", "The choice is yours.",
 * "[Tom's decision]". The narration rules forbid it and small models do it anyway, so it is trimmed off the end.
 * A question a character asks aloud is left alone.
 */
export function trimPrompting(text: string, player?: string): string {
  const names = player ? norm(player).split(" ") : [];
  const about = (s: string) =>
    norm(s)
      .split(" ")
      .some((w) => w === "you" || w === "your" || names.includes(w.replace(/'s$/, "")));
  const spoken = (s: string) => /["\u201c\u201d]/.test(s);
  /** Hands the story back in so many words: "[Tom's decision]", "The choice is yours.", "Tom has a choice: …", "It is Tom's turn to act." */
  const handsBack = (sentence: string) => {
    const s = sentence.trim();
    if (/^[\[(].*[\])]$/.test(s)) return true;
    if (spoken(s)) return false;
    if (/\bchoice is (yours|his|hers|theirs)\b/i.test(s) || /\bthe story (now )?a?waits\b/i.test(s)) return true;
    return about(s) && (/\b(has|have) a choice\b/i.test(s) || /\b(\w+'s|your|his|her|their) turn( to (speak|act|respond|reply|decide|move|choose)\b|[.!]?$)/i.test(s));
  };
  /** Asks the player what comes next: "What does he do next?", "Will you follow her?" */
  const asks = (sentence: string) => {
    const s = sentence.trim();
    if (spoken(s) || !s.endsWith("?")) return false;
    if (/^(so,? |now,? |and )?what (will|does|do|would|should|shall) .{0,80}\b(do|say|choose|decide|response)\b/i.test(s)) return true;
    return about(s) && /\b(will|do|does|would|should|shall|next)\b/i.test(s);
  };

  /** A line that is nothing but the question, as a game puts it above a menu: "# What does Tom Arden do next?" */
  const menuHeading = (line: string) => {
    const s = line.replace(/^[\s#*_>-]+|[\s*_]+$/g, "");
    return !spoken(s) && /^(so,? |now,? |and )?what (will|does|do|would|should|shall) [^.!?]{0,80}\b(do|say|choose|decide)\b[^.!?]{0,20}\?$/i.test(s);
  };

  let lines = text.trimEnd().split("\n");
  // A menu of choices goes whole: the question, the options under it and the line about typing a number.
  const menu = lines.findIndex(menuHeading);
  if (menu > 0) lines = lines.slice(0, menu);
  while (lines.length > 0) {
    const sentences = lines.at(-1)!.split(/(?<=[.!?])\s+/).filter((s) => s.trim());
    const last = sentences.at(-1);
    // A prompt at the very end goes. So does everything after a line that hands the story back, since it only elaborates on the choice.
    const cut = last === undefined ? 0 : handsBack(last) || asks(last) ? sentences.length - 1 : sentences.findIndex(handsBack);
    if (cut < 0) break;
    if (cut <= 0) lines.pop();
    else lines[lines.length - 1] = sentences.slice(0, cut).join(" ");
  }
  return lines.join("\n").trim() || text.trim();
}

/** The same reply again, or one that opens with the same long stretch of words. */
export function repeats(reply: string, previous: string): boolean {
  const a = norm(reply);
  const b = norm(previous);
  return a === b || (a.length > 200 && b.length > 200 && a.slice(0, 200) === b.slice(0, 200));
}

const TENSE_PAIRS =
  "says/said looks/looked turns/turned glances/glanced shakes/shook is/was has/had sits/sat stands/stood leans/leaned takes/took meets/met shifts/shifted flickers/flickered rests/rested watches/watched pauses/paused moves/moved reaches/reached speaks/spoke answers/answered begins/began sighs/sighed narrows/narrowed tightens/tightened does/did goes/went comes/came keeps/kept holds/held nods/nodded asks/asked"
    .split(" ")
    .map((p) => p.split("/") as [string, string]);

/**
 * The tense the narration is in, judged outside quoted speech by counting a few dozen common verbs in each form.
 * English only, and deliberately cautious: it answers only when one tense outnumbers the other two to one and there are
 * at least three verbs to go on.
 */
export function narratedTense(text: string): "past" | "present" | undefined {
  const prose = text.replace(/"[^"]*"|\u201c[^\u201d]*\u201d/g, " ").toLowerCase();
  const count = (word: string) => (prose.match(new RegExp(`\\b${word}\\b`, "g")) ?? []).length;
  const present = TENSE_PAIRS.reduce((n, [a]) => n + count(a), 0);
  const past = TENSE_PAIRS.reduce((n, [, b]) => n + count(b), 0);
  if (present >= 3 && present >= 2 * past) return "present";
  if (past >= 3 && past >= 2 * present) return "past";
  return undefined;
}

/**
 * Narration that speaks of the player character as "you", judged outside quoted speech. One stray "you" can be free
 * indirect speech; two or more, or one at the head of a sentence, is the narrator addressing the player.
 */
export function narratesAsYou(text: string): boolean {
  const prose = text.replace(/"[^"\n]*"|\u201c[^\u201d\n]*\u201d/g, " ");
  const all = prose.match(/\b(you|your|yours|yourself)\b/gi) ?? [];
  return all.length >= 2 || /(^|[.!?]\s+)You(r)?\b/.test(prose);
}

const TITLES = new Set("the a an sir lady lord dr mr mrs ms miss captain old young brother sister father mother".split(" "));

/**
 * Paragraph openings that mean the narrator has begun to write the player's part: "Tom Arden nodded. …".
 * Small roleplay models do this whatever the rules say, so generation is ended there. The first paragraph is exempt,
 * since it usually picks up the action the player just described.
 */
export function playerStops(name: string | undefined, style: string): string[] | undefined {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return undefined;
  // "Tom" covers "Tom Arden" as well; a title ("The Stranger", "Dr Hale") is no use on its own.
  const lead = words.length > 1 && !TITLES.has(words[0]!.toLowerCase().replace(/\.$/, "")) ? words[0]! : words.join(" ");
  const starts = [`\n${lead} `, `\n${lead}'s `, `\n${lead}, `];
  if (/second person/i.test(style)) starts.push("\nYou ");
  return starts;
}

/**
 * A reply that ran into the length limit stops mid-sentence. Back to the last full stop, when there is one.
 * Only an ending on a letter, digit or comma counts as cut off: a dash or a colon may be how the writer meant to stop.
 */
export function trimToSentence(text: string): string {
  if (!/[\p{L}\p{N},]$/u.test(text.trimEnd())) return text.trimEnd();
  const end = Math.max(...[...text.matchAll(/[.!?…]["'\u201d\u2019)*_]*(?=\s)/g)].map((m) => m.index! + m[0].length), 0);
  return end > 0 ? text.slice(0, end) : text;
}

/**
 * The player has asked a question in each of their last three messages, and none of the last three replies was nudged.
 * Measured on the record instead (no one moved, nothing changed hands), a stalled scene could not be told from a
 * moving one: the reader notes something on nearly every reply. Three questions running is what a stalled scene looks
 * like from the player's side, and it needs no model to see.
 */
export function pressing(messages: Message[]): boolean {
  if (messages.filter((m) => m.role === "assistant").slice(-3).some((m) => m.debug?.nudged)) return false;
  const asked = messages.filter((m) => m.role === "user").slice(-3);
  return asked.length === 3 && asked.every((m) => m.content.includes("?"));
}

/**
 * Two of the player's last three messages came back to something a character in the scene is hiding, and nobody owned
 * up to anything in answer. Three questions running was the first sign of a stalled scene; this is the same stall for a
 * player who does not write in questions ("I open the log and point at the stub where the page was torn out"). Pressed
 * like that for eight turns, with the torn page shown and the revenue men named, the sample world's keeper gave
 * nothing away in one session of three, and the player has no way through that but to give up.
 *
 * "Came back to" is a shared word of substance between the message and the secret, names aside. Two of three and
 * not all three, because the message between is often the push itself and shares nothing: "You were here alone. So
 * it was you." Talk about other things never counts, however much of it there is. What they have already told counts
 * as well as what they still hide: a player pressing on the revenue men, once the boat is known, is still pressing.
 *
 * Only the reply just before is looked at for a nudge or an admission, so a scene pressed without let-up is nudged
 * every other turn. Waiting three replies, the keeper could be asked twice in eight turns, which is two of three
 * secrets at one a time, and a player who never asked a question was nudged about once a session.
 */
export function circling(messages: Message[], hidden: string[], names: string[], told: string[] = []): boolean {
  if (hidden.length === 0) return false;
  const last = messages.filter((m) => m.role === "assistant").at(-1);
  if (last?.debug?.nudged || last?.events.some((e) => e.change.field === "admitted" && e.status === "applied")) return false;
  const asked = messages.filter((m) => m.role === "user").slice(-3);
  if (asked.length < 3) return false;
  return asked.filter((m) => touches(m.content, [...hidden, ...told], names)).length >= 2;
}

/** The message shares a word of substance with one of the secrets, names aside. */
function touches(text: string, secrets: string[], names: string[]): boolean {
  const own = new Set(terms(names.join(" ")));
  const secret = new Set(secrets.flatMap((s) => terms(s)).filter((t) => !own.has(t)));
  return terms(text).some((t) => secret.has(t));
}

/**
 * Whose secret a press is about, and the next of it to let go: of the characters in the scene who still hide
 * something, the one whose secrets the player's last three messages come back to most often. Undefined when they come
 * back to none, so that questions about the tower's age never draw out the keeper's.
 */
export function nextToGive(messages: Message[], talking: Entity[], names: string[]): { name: string; secret: string } | undefined {
  const asked = messages.filter((m) => m.role === "user").slice(-3);
  let best: { name: string; secret: string; score: number } | undefined;
  for (const e of talking) {
    const hidden = hiddenOf(e);
    if (hidden.length === 0) continue;
    const all = [...hidden, ...toldOf(e)];
    const score = asked.filter((m) => touches(m.content, all, names)).length;
    if (score > 0 && (!best || score > best.score)) best = { name: e.name, secret: hidden[0]!, score };
  }
  return best && { name: best.name, secret: best.secret };
}

const HOLDING =
  /\b(wait(s|ed|ing)?|watch(es|ed|ing)?|listen(s|ed|ing)?|nod(s|ded|ding)?|shrug(s|ged|ging)?|(say|says|said|saying) nothing|(stay|stays|keep|keeps|remain|remains) (silent|quiet|still)|let (her|him|them) (go on|talk|speak|finish|continue)|go on|continue)\b/i;

/**
 * A message that leaves the next move to someone else: a few words of waiting, watching or nodding, with nothing said
 * aloud and nothing asked. English only. "I try the lamp room door" is short too, but it is a move of the player's own.
 */
export function holdsBack(text: string): boolean {
  const t = text.trim();
  if (/[?"\u201c\u201d]/.test(t)) return false;
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length > 12) return false;
  return HOLDING.test(t) || !/[\p{L}]/u.test(t);
}

/** The player's newest message holds back, and the reply before it was not already asked to move the story. */
export function passive(messages: Message[]): boolean {
  if (messages.filter((m) => m.role === "assistant").slice(-1).some((m) => m.debug?.nudged)) return false;
  const last = messages.findLast((m) => m.role === "user");
  return last !== undefined && holdsBack(last.content);
}

const SPEECH_VERBS =
  "said|says|asked|asks|replied|replies|answered|answers|pressed|presses|began|begins|continued|continues|went on|goes on|murmured|murmurs|whispered|whispers|added|adds|called|calls|told|tells|muttered|mutters|insisted|insists|repeated|repeats|demanded|demands|countered|counters|ventured|ventures|prompted|prompts|urged|urges|agreed|agrees|admitted|admits|remarked|remarks|observed|observes|interrupted|interrupts|snapped|snaps|sighed|sighs|shouted|shouts|cried|cries|spoke|speaks|offered|offers|suggested|suggests|persisted|persists|echoed|echoes";

/**
 * Where the narrator starts to speak for the player: the first quoted line attributed to the player's character
 * ("Why?" Tom Arden asked. / "Why?" asked Tom. / Tom said, "Why?"). Returns where that line begins, or -1.
 * A line at the very start of the reply is left alone, since the opening often repeats what the player just said.
 * "he said" counts only when the caller passes a pronoun that can mean nobody else in the scene: see `onlyPronoun`.
 */
export function playerSpeaksAt(text: string, player?: string, pronoun?: string): number {
  const words = (player ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return -1;
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const cased = pronoun ? [pronoun, pronoun[0]!.toUpperCase() + pronoun.slice(1)] : [];
  const name = [...new Set([words.join(" "), words[0]!, words.at(-1)!]), ...cased].map(esc).join("|");
  const q = `["\u201c\u201d]`;
  const quote = `(${q})[^"\u201c\u201d]*${q}`;
  const found = [
    new RegExp(`${quote},?\\s+(?:${name})\\s+(?:${SPEECH_VERBS})\\b`),
    new RegExp(`${quote},?\\s+(?:${SPEECH_VERBS})\\s+(?:${name})\\b`),
    new RegExp(`(?<=^|[.!?\u2026]["\u201d]?\\s+)(?:${name})\\s+(?:${SPEECH_VERBS})\\b[^.!?"\u201c\u201d\\n]{0,80}[,:]\\s*${q}`),
  ]
    .map((re) => text.match(re)?.index ?? -1)
    .filter((i) => i > 0);
  return found.length ? Math.min(...found) : -1;
}

const HE = /\b(he|his|him|himself)\b/gi;
const SHE = /\b(she|her|hers|herself)\b/gi;

/** "he" or "she" for a character, from an explicit Pronouns value or from how their own description speaks of them. */
export function pronounOf(e: Entity | undefined): "he" | "she" | undefined {
  if (!e) return undefined;
  const stated = String(e.data.pronouns ?? "").toLowerCase();
  if (/\bshe\b|\bher\b/.test(stated)) return "she";
  if (/\bhe\b|\bhim\b/.test(stated)) return "he";
  if (stated) return undefined; // "they", or anything else, is never guessed at
  const about = String(e.data.description ?? "");
  const he = (about.match(HE) ?? []).length;
  const she = (about.match(SHE) ?? []).length;
  return he > 0 && she === 0 ? "he" : she > 0 && he === 0 ? "she" : undefined;
}

/**
 * The player's pronoun, when it can mean nobody else: every other character who is in the scene, or named in the text,
 * is known to go by the other one. One unknown, or one character sharing it, and "he said" is left alone.
 * `others` is every other character in the world; `presentIds` says which of them are in the scene.
 */
/** Whether a text in lower case names a character: by their full name, or by its first word unless that is a title or an article ("The Pilot"). */
function namedIn(lower: string, c: Entity): boolean {
  const first = (c.name.split(/\s+/)[0] ?? "").toLowerCase();
  return lower.includes(c.name.toLowerCase()) || (first.length > 2 && !TITLES.has(first) && new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(lower));
}

export function onlyPronoun(player: Entity | undefined, others: Entity[], presentIds: Set<string>, text: string): string | undefined {
  const mine = pronounOf(player);
  if (!mine) return undefined;
  const lower = text.toLowerCase();
  const around = others.filter((c) => c.id !== player!.id && (presentIds.has(c.id) || namedIn(lower, c)));
  const clear = around.every((c) => {
    const theirs = pronounOf(c);
    return theirs !== undefined && theirs !== mine;
  });
  return around.length > 0 && clear ? mine : undefined;
}

/** The reply up to where the narrator starts to speak for the player. */
export function cutPlayerSpeech(text: string, player?: string, pronoun?: string): string {
  const at = playerSpeaksAt(text, player, pronoun);
  if (at <= 0) return text;
  // The sentence or two before the line are usually the player's too ("Arden shook his head."): they go with it.
  const words = (player ?? "").trim().split(/\s+/).filter(Boolean);
  const lead = new Set([words[0], words.at(-1), pronoun].filter(Boolean).map((w) => w!.toLowerCase()));
  let kept = text.slice(0, at).trimEnd();
  for (;;) {
    const cut = Math.max(...[...kept.matchAll(/[.!?\u2026]["'\u201d\u2019)*_]*\s+(?=\S)/g)].map((m) => m.index! + m[0].length), 0);
    const first = (kept.slice(cut).match(/^[A-Za-z']+/)?.[0] ?? "").toLowerCase();
    if (cut === 0 || !lead.has(first)) break;
    kept = kept.slice(0, cut).trimEnd();
  }
  return kept || text;
}

const cleanReply = (text: string, rules: string, player?: string, stopped = false, guard = true, pronoun?: string, shape?: Shape) => {
  const plain = stripEcho(text.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim(), rules);
  // What the player stopped by hand is kept exactly as it stood.
  if (stopped) return plain;
  const spoke = guard ? cutPlayerSpeech(plain, player, pronoun) : plain;
  // A reply that ran into the length limit is taken back to a full sentence before its paragraphs are weighed.
  const own = shape ? shapeReply(spoke === plain ? trimToSentence(plain) : spoke, shape) : spoke;
  // A reply cut at the player's line ends where someone else finished, so it is not trimmed back to a sentence end again.
  return trimPrompting(own === plain ? trimToSentence(plain) : own, player);
};

/** What the player may ask of a single reply. Nothing here outlives the reply it was sent with. */
export interface TurnOptions {
  /** A request from outside the story: "make her angrier", "bring the pilot in". */
  direction?: string;
  /** The id of the character who should answer. Anything that is not a character other than the player is ignored. */
  speaker?: string;
  /** `true` to roll a twenty-sided die for the player's move, or the number they rolled themselves. The reply is held to it. */
  roll?: unknown;
}

/** A direction as it is sent: one line, no brackets of its own, and not long enough to crowd out the story. */
export function cleanDirection(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const text = raw.replace(/[\[\]]/g, "").replace(/\s+/g, " ").trim().slice(0, 400);
  return text || undefined;
}

/** A player message in, a narrated reply out, with the world record updated from what was written. */
export async function* runTurn(deps: TurnDeps, sessionId: string, userText: string, signal?: AbortSignal, options: TurnOptions = {}): AsyncGenerator<TurnEvent> {
  const text = userText.trim();
  if (!text) throw new HttpError(400, "Message is empty");
  if (!deps.config.chatModel) throw new HttpError(400, "Choose a chat model in Settings first");
  getSession(deps.db, sessionId);
  yield { type: "user", message: addMessage(deps.db, sessionId, "user", text) };
  yield* generateReply(deps, sessionId, signal, options);
}

/** What the reader is shown as the player's part of an exchange when the player sent nothing and asked the narrator to go on. */
export const WAITED = "(nothing this time: the scene went on)";

/** The narrator carries the scene on from its own last reply. Nothing is added on the player's side. */
export async function* continueTurn(deps: TurnDeps, sessionId: string, signal?: AbortSignal, options: TurnOptions = {}): AsyncGenerator<TurnEvent> {
  if (!deps.config.chatModel) throw new HttpError(400, "Choose a chat model in Settings first");
  if (listMessages(deps.db, sessionId).at(-1)?.role !== "assistant") throw new HttpError(400, "There is no reply to carry on from");
  yield* generateReply(deps, sessionId, signal, options);
}

/** Replaces the latest reply with a fresh one, withdrawing whatever the old reply changed. */
export async function* regenerateTurn(deps: TurnDeps, sessionId: string, signal?: AbortSignal, options: TurnOptions = {}): AsyncGenerator<TurnEvent> {
  if (!deps.config.chatModel) throw new HttpError(400, "Choose a chat model in Settings first");
  // An opening passage is not a reply to anything: asking for another must not cost the player the one they have.
  const before = listMessages(deps.db, sessionId);
  if (before.length === 0 || (before.length === 1 && before[0]!.role === "assistant")) throw new HttpError(400, "Nothing to regenerate");
  // What was there is kept beside the new reply, so the player can go back to it.
  const last = listMessages(deps.db, sessionId).at(-1);
  const earlier: MessageVersion[] =
    last?.role === "assistant" ? (last.versions ?? [{ content: last.content, ...(last.debug?.direction ? { direction: last.debug.direction } : {}) }]) : [];
  const putBack = takeOutLastReply(deps.db, sessionId);
  // The die is not rolled again: another telling of the same move has the same outcome.
  const kept = options.roll === undefined && last?.role === "assistant" && last.debug?.roll ? { ...options, roll: last.debug.roll.value } : options;
  try {
    yield* generateReply(deps, sessionId, signal, kept, earlier);
  } finally {
    // A model server that fails, or a stop before the first word, must not cost the player the reply they had.
    if (putBack && listMessages(deps.db, sessionId).at(-1)?.role !== "assistant") putBack();
  }
}

/** More than this many versions of one reply and the oldest is let go. */
const MAX_VERSIONS = 8;

/**
 * Reads a reply for changes outside a turn: after the player went back to an earlier version of it, or edited it.
 *
 * For the newest reply, what it changed before is set aside and the new reading takes its place. With `hold`, for a
 * reply the story has gone on from, nothing it changed is touched (correcting a typo must not hand a key back) and
 * whatever the new reading finds waits for review: laid straight over the record, a change read out of old text
 * would overwrite newer facts.
 */
async function readAgain(deps: TurnDeps, session: Session, message: { id: string; content: string }, hold: boolean, signal?: AbortSignal): Promise<void> {
  const { db, provider, config } = deps;
  const world = getWorld(db, session.worldId);
  const template = templateOf(world);
  if (!hold) supersedeMessageEvents(db, world.id, template, message.id);
  if (world.settings.extraction !== "auto" || !config.chatModel) return;
  const messages = listMessages(db, session.id);
  const at = messages.findIndex((m) => m.id === message.id);
  // A reply the narrator carried on with has no message of the player's before it.
  const userText = at > 0 && messages[at - 1]!.role === "user" ? messages[at - 1]!.content : at > 0 ? WAITED : "";
  const model = config.extractModel || config.chatModel;
  const result = await runExtraction({ provider, model, world, template, entities: loadEntities(db, world.id), userText, replyText: message.content, signal, limitMs: config.readLimit * 1000 });
  recordEvents(
    db,
    world.id,
    template,
    result.events.map((e) => ({ ...e, sessionId: session.id, messageId: message.id, ...(hold ? { status: "pending" as const } : {}) })),
  );
  if (!hold) setCorrections(db, session.id, result.clashes.map(correctionText));
  const debug = getMessage(db, message.id).debug;
  if (debug) updateMessage(db, message.id, { debug: { ...debug, extraction: { model, raw: result.raw, dropped: result.dropped, clashes: result.clashes, error: result.error, ms: result.ms } } });
}

/**
 * Rewrites a message where it stands. The player's own lines just change. A reply is read for changes again: if it is
 * the newest message they are applied as usual, and if the story has gone on since they wait for review.
 * Returns the id of the session it belongs to.
 */
export async function editMessage(deps: TurnDeps, messageId: string, raw: unknown, signal?: AbortSignal): Promise<string> {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) throw new HttpError(400, "A message cannot be empty. To remove the newest one, delete it.");
  const message = getMessage(deps.db, messageId);
  if (text === message.content) return message.sessionId;
  const session = getSession(deps.db, message.sessionId);
  const messages = listMessages(deps.db, session.id);
  const full = messages.find((m) => m.id === messageId)!;
  updateMessage(deps.db, messageId, { content: text });
  if (message.role === "user") return session.id;
  // The version on show is the one that was edited.
  if (full.versions) setVersions(deps.db, messageId, full.versions.map((v, i) => (i === full.version ? { ...v, content: text } : v)), full.version ?? 0);
  await readAgain(deps, session, { id: messageId, content: text }, messages.at(-1)?.id !== messageId, signal);
  return session.id;
}

/**
 * Reads the newest reply for changes once more: for a reading that failed or was given up, and for a reply the server
 * stopped before it got to read. Whatever an earlier reading saved is set aside first.
 */
export async function readLastAgain(deps: TurnDeps, sessionId: string, signal?: AbortSignal): Promise<void> {
  const session = getSession(deps.db, sessionId);
  const last = listMessages(deps.db, sessionId).at(-1);
  if (last?.role !== "assistant") throw new HttpError(400, "The newest message is not a reply");
  if (!deps.config.chatModel) throw new HttpError(400, "Choose a chat model in Settings first");
  // A reply that was never finished off has no record of its turn; it gets an empty one, for the reading to be noted in.
  if (!last.debug) updateMessage(deps.db, last.id, { debug: { system: "", sections: [], systemTokens: 0, historyTokens: 0, historySent: 0, historyDropped: 0 } });
  await readAgain(deps, session, { id: last.id, content: last.content }, false, signal);
}

/** Puts another version of the newest reply back in its place, and reads it for changes as if it had just been written. */
export async function showVersion(deps: TurnDeps, sessionId: string, index: number, signal?: AbortSignal): Promise<void> {
  const session = getSession(deps.db, sessionId);
  const last = listMessages(deps.db, sessionId).at(-1);
  if (last?.role !== "assistant" || !last.versions) throw new HttpError(400, "The newest reply has no other versions");
  const chosen = Number.isInteger(index) ? last.versions[index] : undefined;
  if (!chosen) throw new HttpError(400, "No such version");
  if (index === last.version) return;
  const { direction: _was, regenerated: _replaced, ...debug } = last.debug ?? ({} as TurnDebug);
  updateMessage(deps.db, last.id, { content: chosen.content, ...(last.debug ? { debug: { ...debug, ...(chosen.direction ? { direction: chosen.direction } : {}) } as TurnDebug } : {}) });
  setVersions(deps.db, last.id, last.versions, index);
  await readAgain(deps, session, { id: last.id, content: chosen.content }, false, signal);
}

/** Shows the opening passage as it was written (0) or as it was reworded for the world's voice (1). Nothing is read from either. */
export function showOpening(db: DB, sessionId: string, index: number): void {
  const first = listMessages(db, sessionId)[0];
  if (first?.role !== "assistant" || !first.versions) throw new HttpError(400, "This session's opening has only the one wording");
  const chosen = Number.isInteger(index) ? first.versions[index] : undefined;
  if (!chosen) throw new HttpError(400, "No such version");
  updateMessage(db, first.id, { content: chosen.content });
  setVersions(db, first.id, first.versions, index);
}

/**
 * Takes the newest reply out, with whatever it changed, and hands back a way to put both back exactly as they were:
 * the same message in the same place, and each of its changes in the state it was in (applied, waiting, undone).
 */
function takeOutLastReply(db: DB, sessionId: string): (() => void) | undefined {
  const session = getSession(db, sessionId);
  const last = listMessages(db, sessionId).at(-1);
  if (last?.role !== "assistant") return undefined;
  const template = templateOf(getWorld(db, session.worldId));
  const row = db.query<Record<string, string | number | null>, [string]>("SELECT * FROM messages WHERE id = ?").get(last.id)!;
  const was = db.query<{ id: number; status: string }, [string]>("SELECT id, status FROM events WHERE message_id = ?").all(last.id);
  retractMessageEvents(db, session.worldId, template, last.id);
  deleteMessage(db, last.id);
  return () => {
    const columns = Object.keys(row);
    db.query(`INSERT INTO messages (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...columns.map((c) => row[c]!));
    for (const ev of was) db.query("UPDATE events SET status = ? WHERE id = ?").run(ev.status, ev.id);
    rebuild(db, session.worldId, template);
  };
}

/** Removes the most recent message, and with it anything it changed in the world. */
export function deleteLastMessage(db: DB, sessionId: string): void {
  const session = getSession(db, sessionId);
  const last = listMessages(db, sessionId).at(-1);
  if (!last) return;
  retractMessageEvents(db, session.worldId, templateOf(getWorld(db, session.worldId)), last.id);
  deleteMessage(db, last.id);
}

async function* generateReply(
  deps: TurnDeps,
  sessionId: string,
  signal?: AbortSignal,
  options: TurnOptions = {},
  earlier: MessageVersion[] = [],
): AsyncGenerator<TurnEvent> {
  const { db, provider, config } = deps;
  const session = getSession(db, sessionId);
  const world = getWorld(db, session.worldId);
  const template = templateOf(world);
  let stored = listMessages(db, sessionId);
  // The first reply takes its voice from the opening passage. One written to the reader ("You step off the boat")
  // in a world told in the third person is put into the world's voice first; the passage as written is kept beside it.
  const opening = stored[0]?.role === "assistant" && !stored[0].versions && (stored.length === 1 || (stored.length === 2 && stored[1]!.role === "user")) ? stored[0] : undefined;
  const openingPlayer = world.playerId ? loadEntities(db, world.id).get(world.playerId)?.name : undefined;
  if (opening && openingPlayer && config.chatModel) {
    try {
      const voiced = await restyleOpening({ provider, model: config.chatModel, style: world.style, player: openingPlayer, text: opening.content, signal });
      if (voiced) {
        updateMessage(db, opening.id, { content: voiced });
        setVersions(db, opening.id, [{ content: opening.content }, { content: voiced }], 1);
        yield { type: "opening", message: getMessage(db, opening.id) };
        stored = listMessages(db, sessionId);
      }
    } catch {
      // The opening stays as written; the turn goes on, and a model server that is down says so below.
    }
  }
  const history = unsummarized(session, stored).map((m) => ({ role: m.role, content: m.content }));
  // No message from the player since the last reply: they asked the narrator to carry on.
  const carryOn = stored.at(-1)?.role === "assistant";
  const userText = carryOn ? "" : (history.findLast((m) => m.role === "user")?.content ?? "");

  async function* narrate(messages: ChatMessage[]): AsyncGenerator<TurnEvent, string> {
    let out = "";
    lastLoops = [];
    const request = {
      model: config.chatModel,
      temperature: world.settings.temperature,
      ...samplerParams(world.settings.sampler),
      stop: world.settings.stopAtPlayer ? playerStops(world.playerId ? entities.get(world.playerId)?.name : undefined, world.style) : undefined,
    };
    // Runs of words the narrator has written before, to keep it from copying them again (loops.ts).
    let lettingRun = false;
    let choicesSeen = false;
    let written = world.settings.breakLoops && provider.nextWords ? runsOf(history.filter((m) => m.role === "assistant").map((m) => m.content)) : undefined;
    try {
      // Each pass streams on from the reply so far; a repeat broken part-way starts another pass from the word taken.
      for (;;) {
        const begun = out;
        const asked = begun ? [...messages, { role: "assistant" as const, content: begun }] : messages;
        const stream = provider.chatStream({ ...request, messages: asked, max_tokens: Math.max(16, world.settings.replyReserve - Math.round(begun.length / 4)) }, signal);
        let swap: string | undefined;
        for await (const token of stream) {
          out += token;
          yield { type: "token", text: token };
          // A model server that keeps sending after a stop is not waited on.
          if (signal?.aborted) break;
          // Nor is a narrator that has begun to speak for the player: what follows would be cut anyway.
          if (world.settings.stopAtPlayer && playerSpeaksAt(out, playerName, onlyPronoun(player, cast, inScene, out)) > 0) break;
          // Nor one that has run on past where it will be cut.
          if (world.settings.toThePoint && /\s$/.test(token) && tailBegun(out, shapeOf(out))) break;
          // Nor one that has started to copy itself: the word that finished the repeat is swapped for another.
          // A token that holds anything but letters means the word before it is finished (tokens mostly start with the space).
          if (written && lastLoops.length < MAX_SWAPS && /[^A-Za-z'\u2019]/.test(token)) {
            const found = loopAt(out, written, LOOP_WORDS);
            // A copy that could not be broken is let run to its end, and not asked about at every word of it.
            if (!found) lettingRun = false;
            else if (!lettingRun) {
              const head = out.slice(0, found.cut);
              const choices = await provider.nextWords!({ ...request, messages: [...messages, { role: "assistant", content: head }] }, signal);
              choicesSeen ||= choices.length > 0;
              const other = pickOther(choices, found.word, found.run, written);
              lastLoops.push({ run: found.run, took: other?.trim() ?? "" });
              if (other) {
                swap = head + other;
                break;
              }
              // No other word worth taking (none on offer, or every one carries the repeat on or is too unlikely): this
              // copy goes on as it is being written. A server that offers no choices at all is not asked again this reply.
              lettingRun = true;
              if (!choicesSeen) written = undefined;
            }
          }
        }
        if (swap === undefined || signal?.aborted) break;
        out = swap;
        yield { type: "restart" };
        yield { type: "token", text: out };
      }
    } catch (err) {
      // Stopping mid-reply keeps what was written so far.
      if (!signal?.aborted) throw err;
    }
    const pronoun = onlyPronoun(player, cast, inScene, out);
    const clean = cleanReply(out, ctx.rules, playerName, signal?.aborted, world.settings.stopAtPlayer, pronoun, world.settings.toThePoint ? shapeOf(out) : undefined);
    // The paragraphs that came off are kept where the player can look at them.
    lastCut = "";
    if (world.settings.toThePoint && !signal?.aborted) {
      const unshaped = cleanReply(out, ctx.rules, playerName, false, world.settings.stopAtPlayer, pronoun);
      lastCut = unshaped
        .split(/\n\s*\n+/)
        .map((p) => p.trim())
        .filter((p) => p && !clean.includes(p))
        .join("\n\n");
    }
    return clean;
  }
  let lastCut = "";
  let lastLoops: { run: string; took: string }[] = [];
  const limit = styleParagraphs(world.style);
  const shapeOf = (text: string): Shape => ({ limit, player: playerName, pronoun: onlyPronoun(player, cast, inScene, text), playerActs: rolled });
  let rolled = false;

  const entities = loadEntities(db, world.id);
  const player = world.playerId ? entities.get(world.playerId) : undefined;
  const playerName = player?.name;
  // Whoever could be meant by a bare "he" or "she": the characters in the scene, and any other the reply names.
  const cast = [...entities.values()].filter((e) => e.type === "character");
  const inScene = new Set(sceneOf(world, template, entities).present.map((c) => c.id));
  const others = [...inScene].filter((id) => id !== world.playerId).map((id) => entities.get(id)).filter((e): e is Entity => e !== undefined);
  // Whoever the newest reply's narration names is there for this purpose, whatever the record says. The reader sometimes
  // moves the player to the next room and leaves behind the person they are talking to, and the scene is no less stuck
  // for that. A name inside someone's speech does not count: being talked about is not being there.
  const newest = (stored.findLast((m) => m.role === "assistant")?.content ?? "").replace(/"[^"\n]*"|\u201c[^\u201d\n]*\u201d/g, " ").toLowerCase();
  const talking = [...others, ...cast.filter((c) => c.id !== world.playerId && !inScene.has(c.id) && namedIn(newest, c))];
  const talkNames = [...talking.map((e) => e.name), entities.get(world.playerId ?? "")?.name ?? ""];
  const stuck = () => circling(stored, talking.flatMap(hiddenOf), talkNames, talking.flatMap(toldOf));
  const nudge = carryOn ? ("lead" as const) : !world.settings.nudge ? undefined : pressing(stored) || stuck() ? ("press" as const) : passive(stored) ? ("lead" as const) : undefined;
  // A model that thinks before it answers needs that much more of the context kept free.
  const reserve = world.settings.replyReserve + (provider.reasoningAllowance?.(config.chatModel) ?? 0);
  // For the Debug tab only. Naming these to the narrator made it use them more, not less (BENCH.md).
  const worn = wornPhrases(history.filter((m) => m.role === "assistant").map((m) => m.content), [...entities.values()].map((e) => e.name));
  const direction = cleanDirection(options.direction);
  // A roll is for a move the player made: with no message of theirs there is nothing to roll for.
  const roll = carryOn ? undefined : cleanRoll(options.roll);
  rolled = roll !== undefined;
  const wanted = typeof options.speaker === "string" ? entities.get(options.speaker) : undefined;
  const speaker = wanted?.type === "character" && wanted.id !== world.playerId ? { name: wanted.name, here: inScene.has(wanted.id) } : undefined;
  // Replies that follow one another are shown to the model as one: many chat templates refuse two turns running from
  // the same side. A reply asked for without a message gets a stand-in for the player's turn, with no verb in it to
  // set the tense; the note that rides with it says the next move is the others'.
  const turns: typeof history = [];
  for (const m of history) {
    const prev = turns.at(-1);
    if (prev && prev.role === "assistant" && m.role === "assistant") prev.content = `${prev.content}\n\n${m.content}`;
    else turns.push({ ...m });
  }
  if (carryOn) turns.push({ role: "user", content: `(Nothing from ${playerName ?? "the player"} this time.)` });
  const give = nudge === "press" ? nextToGive(stored, talking, talkNames) : undefined;
  const told: Parameters<typeof assembleContext>[0] = { world: { ...world, settings: { ...world.settings, replyReserve: reserve } }, template, entities, history: turns, summary: session.summary, nudge, give, corrections: [], direction, speaker, ruling: roll ? ruling(roll, playerName) : undefined };
  let ctx = assembleContext({ ...told, corrections: session.corrections });
  // Recall: what the narrator wrote earlier and can no longer see, either folded into the summary or left out for room.
  if (world.settings.recall) {
    const folded = stored.slice(0, stored.length - history.length);
    const leftOut = history.slice(0, ctx.debug.historyDropped);
    const unseen = [...folded, ...leftOut].filter((m) => m.role === "assistant").map((m) => m.content);
    // By meaning as well as by words when an embedding model is chosen. If it cannot be reached the turn goes on with words alone.
    let similarity: number[] | undefined;
    let recallNote: string | undefined;
    const parts = allPieces(unseen);
    if (config.embedModel && parts.length >= MIN_FOR_MEANING) {
      try {
        similarity = await similarities({ db, provider, model: config.embedModel, worldId: world.id, pieces: parts, query: userText, signal });
      } catch (err) {
        if (signal?.aborted) throw err;
        recallNote = `Recall matched words only: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    const found = recall(unseen, userText, { maxTokens: recallBudget(world.settings.contextLength), similarity });
    if (recallNote) ctx.debug.recallNote = recallNote;
    if (found.length > 0) {
      told.recalled = found.map((p) => p.text);
      ctx = assembleContext({ ...told, corrections: session.corrections });
      ctx.debug.recalled = found;
      if (recallNote) ctx.debug.recallNote = recallNote;
    }
  }
  const debug = ctx.debug;
  if (nudge) (debug.nudged = true), (debug.nudgeKind = nudge);
  if (give) debug.give = give.secret;
  if (worn.length > 0) debug.worn = worn;
  if (direction) debug.direction = direction;
  if (roll) debug.roll = roll;
  if (speaker) debug.speaker = speaker.name;
  debug.model = config.chatModel;
  let reply = yield* narrate(ctx.messages);
  // A small model now and then hands back a reply it has already given, word for word: most often the one before, and
  // in a scene that stands still one from a few turns back. It gets one more try, told what went wrong.
  const given = history.filter((m) => m.role === "assistant").map((m) => m.content);
  const repeated = reply && !signal?.aborted ? given.slice(-6).findLastIndex((p) => repeats(reply, p)) : -1;
  if (repeated >= 0) {
    yield { type: "restart" };
    const nudge = `[Your reply repeated ${repeated === Math.min(given.length, 6) - 1 ? "the one before it" : "one you gave a few turns ago"}. Write what happens next instead.]`;
    const again = ctx.messages.map((m, i) => (i === ctx.messages.length - 1 ? { ...m, content: `${m.content}\n\n${nudge}` } : m));
    reply = (yield* narrate(again)) || reply;
  }
  // A reply in the wrong tense sets the tense of everything after it, so it is written once more before it is kept.
  // The same goes for one that addresses the player as "you" when the style asks for the third person. The player
  // writes "I set my bag down", an imported greeting often says "You step into the tavern", and a small model follows
  // either: after a second-person opening a 12B wrote "you" in 24 of 24 replies. Both faults share the one retry.
  const asked = styleTense(world.style);
  const third = !!playerName && /third person/i.test(world.style) && !/second person/i.test(world.style);
  const faults = (text: string) => {
    const got = narratedTense(text);
    return { tense: asked && got && got !== asked ? got : undefined, you: third && narratesAsYou(text) };
  };
  const count = (f: ReturnType<typeof faults>) => (f.tense ? 1 : 0) + (f.you ? 1 : 0);
  const first = reply ? faults(reply) : { tense: undefined, you: false };
  if (count(first) > 0 && !signal?.aborted) {
    yield { type: "restart" };
    const was = [first.tense ? `was in the ${first.tense} tense` : "", first.you ? `spoke of ${playerName} as "you"` : ""].filter(Boolean).join(" and ");
    const want = [first.tense ? `in the ${asked} tense throughout` : "", first.you ? `in the third person, with ${playerName} by name and never "you"` : ""].filter(Boolean).join(", ");
    const fix = `[That reply ${was}. The same moment again, ${want}.]`;
    const again = ctx.messages.map((m, i) => (i === ctx.messages.length - 1 ? { ...m, content: `${m.content}\n\n${fix}` } : m));
    const second = yield* narrate(again);
    // A second try that still addresses the player as "you" is no gain; the first is kept and nothing is claimed.
    if (second && (!first.you || count(faults(second)) < count(first))) {
      const why = [first.tense ? `was written in the ${first.tense} tense and the style asks for the ${asked} tense` : "", first.you ? `spoke of ${playerName} as "you" and the style asks for the third person` : ""].filter(Boolean).join(", and ");
      debug.regenerated = { reason: `The reply ${why}.`, previous: reply };
      reply = second;
    }
  }
  if (!reply) {
    if (signal?.aborted) return;
    throw new HttpError(502, "The model returned an empty reply");
  }
  setCorrections(db, sessionId, []);
  // The world remembers what it was played with, so opening it again can offer to load the same.
  setWorldModels(db, world.id, { chat: config.chatModel, extract: config.extractModel });
  let message = addMessage(db, sessionId, "assistant", reply);
  // A regenerated reply goes to the end of the versions that came before it.
  const keepVersion = (text: string) => {
    if (earlier.length === 0) return;
    const list = [...earlier, { content: text, ...(direction ? { direction } : {}) }].slice(-MAX_VERSIONS);
    setVersions(db, message.id, list, list.length - 1);
    message = { ...message, versions: list, version: list.length - 1 };
  };
  keepVersion(reply);
  yield { type: "assistant", message };

  let events: WorldEvent[] = [];
  if (world.settings.extraction === "auto" && !signal?.aborted) {
    const extractor = { provider, model: config.extractModel || config.chatModel, world, template, entities, userText: carryOn ? WAITED : userText, signal, limitMs: config.readLimit * 1000 };
    yield { type: "status", text: "Reading the reply for changes" };
    let result = await runExtraction({ ...extractor, replyText: reply });

    const hard = result.clashes.filter((c) => c.policy === "regenerate");
    if (hard.length > 0 && world.settings.regenerateOnClash) {
      yield { type: "revise", clashes: hard };
      const fixes = hard.map(correctionText);
      const retry = assembleContext({ ...told, corrections: [...session.corrections, ...fixes] });
      const second = yield* narrate(retry.messages);
      if (second && !signal?.aborted) {
        debug.regenerated = { reason: fixes.join(" "), previous: reply };
        debug.system = retry.debug.system;
        debug.sections = retry.debug.sections;
        reply = second;
        updateMessage(db, message.id, { content: reply });
        keepVersion(reply);
        yield { type: "assistant", message: { ...message, content: reply } };
        yield { type: "status", text: "Checking the revised reply" };
        result = await runExtraction({ ...extractor, replyText: reply });
      }
    }

    // Whatever still conflicts is carried into the next turn as a quiet reminder.
    setCorrections(db, sessionId, result.clashes.map(correctionText));
    events = recordEvents(
      db,
      world.id,
      template,
      result.events.map((e) => ({ ...e, sessionId, messageId: message.id })),
    );
    debug.extraction = {
      model: extractor.model,
      raw: result.raw,
      dropped: result.dropped,
      clashes: result.clashes,
      error: result.error,
      ms: result.ms,
    };
  }

  if (world.settings.summarize === "auto" && debug.historyDropped > 0 && !signal?.aborted) {
    yield { type: "status", text: "Condensing the earlier story" };
    debug.summarized = await foldHistory({
      db,
      provider,
      model: config.extractModel || config.chatModel,
      world,
      session,
      playerName: world.playerId ? entities.get(world.playerId)?.name : undefined,
      room: world.settings.contextLength - reserve - debug.systemTokens,
      signal,
    });
  }

  if (lastCut) debug.cut = lastCut;
  if (lastLoops.length) debug.loops = lastLoops;
  updateMessage(db, message.id, { debug });
  yield { type: "changes", messageId: message.id, events, debug };
  yield { type: "done" };
}
