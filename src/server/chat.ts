import type { Message, TurnEvent, WorldEvent } from "../shared/types.ts";
import { assembleContext, stripEcho, styleTense } from "./context.ts";
import type { DB } from "./db.ts";
import { loadEntities, recordEvents, retractMessageEvents } from "./events.ts";
import { correctionText, runExtraction } from "./extract.ts";
import type { ChatMessage, Provider } from "./providers/types.ts";
import {
  type ProviderConfig,
  addMessage,
  deleteMessage,
  getSession,
  getWorld,
  listMessages,
  setCorrections,
  updateMessage,
} from "./store.ts";
import { foldHistory, unsummarized } from "./summary.ts";
import { getTemplate } from "./templates.ts";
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

const cleanReply = (text: string, rules: string, player?: string, stopped = false) => {
  const plain = stripEcho(text.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim(), rules);
  // What the player stopped by hand is kept exactly as it stood.
  return stopped ? plain : trimPrompting(trimToSentence(plain), player);
};

/** A player message in, a narrated reply out, with the world record updated from what was written. */
export async function* runTurn(deps: TurnDeps, sessionId: string, userText: string, signal?: AbortSignal): AsyncGenerator<TurnEvent> {
  const text = userText.trim();
  if (!text) throw new HttpError(400, "Message is empty");
  if (!deps.config.chatModel) throw new HttpError(400, "Choose a chat model in Settings first");
  getSession(deps.db, sessionId);
  yield { type: "user", message: addMessage(deps.db, sessionId, "user", text) };
  yield* generateReply(deps, sessionId, signal);
}

/** Replaces the latest reply with a fresh one, withdrawing whatever the old reply changed. */
export async function* regenerateTurn(deps: TurnDeps, sessionId: string, signal?: AbortSignal): AsyncGenerator<TurnEvent> {
  if (!deps.config.chatModel) throw new HttpError(400, "Choose a chat model in Settings first");
  // An opening passage is not a reply to anything: asking for another must not cost the player the one they have.
  if (!listMessages(deps.db, sessionId).some((m) => m.role === "user")) throw new HttpError(400, "Nothing to regenerate");
  removeLastReply(deps.db, sessionId);
  yield* generateReply(deps, sessionId, signal);
}

function removeLastReply(db: DB, sessionId: string): void {
  const session = getSession(db, sessionId);
  const last = listMessages(db, sessionId).at(-1);
  if (last?.role !== "assistant") return;
  retractMessageEvents(db, session.worldId, getTemplate(getWorld(db, session.worldId).templateId), last.id);
  deleteMessage(db, last.id);
}

/** Removes the most recent message, and with it anything it changed in the world. */
export function deleteLastMessage(db: DB, sessionId: string): void {
  const session = getSession(db, sessionId);
  const last = listMessages(db, sessionId).at(-1);
  if (!last) return;
  retractMessageEvents(db, session.worldId, getTemplate(getWorld(db, session.worldId).templateId), last.id);
  deleteMessage(db, last.id);
}

async function* generateReply(deps: TurnDeps, sessionId: string, signal?: AbortSignal): AsyncGenerator<TurnEvent> {
  const { db, provider, config } = deps;
  const session = getSession(db, sessionId);
  const world = getWorld(db, session.worldId);
  const template = getTemplate(world.templateId);
  const stored = listMessages(db, sessionId);
  const history = unsummarized(session, stored).map((m) => ({ role: m.role, content: m.content }));
  const userText = history.findLast((m) => m.role === "user")?.content ?? "";

  async function* narrate(messages: ChatMessage[]): AsyncGenerator<TurnEvent, string> {
    let out = "";
    try {
      const stream = provider.chatStream(
        {
          model: config.chatModel,
          messages,
          temperature: world.settings.temperature,
          max_tokens: world.settings.replyReserve,
          stop: world.settings.stopAtPlayer ? playerStops(world.playerId ? entities.get(world.playerId)?.name : undefined, world.style) : undefined,
        },
        signal,
      );
      for await (const token of stream) {
        out += token;
        yield { type: "token", text: token };
        // A model server that keeps sending after a stop is not waited on.
        if (signal?.aborted) break;
      }
    } catch (err) {
      // Stopping mid-reply keeps what was written so far.
      if (!signal?.aborted) throw err;
    }
    return cleanReply(out, ctx.rules, world.playerId ? entities.get(world.playerId)?.name : undefined, signal?.aborted);
  }

  const entities = loadEntities(db, world.id);
  const nudge = world.settings.nudge && pressing(stored);
  const told = { world, template, entities, history, summary: session.summary, nudge };
  const ctx = assembleContext({ ...told, corrections: session.corrections });
  const debug = ctx.debug;
  if (nudge) debug.nudged = true;
  let reply = yield* narrate(ctx.messages);
  // A small model now and then hands back its previous reply word for word. It gets one more try, told what went wrong.
  const previous = history.findLast((m) => m.role === "assistant")?.content;
  if (reply && previous && !signal?.aborted && repeats(reply, previous)) {
    yield { type: "restart" };
    const nudge = "[Your reply repeated the one before it. Write what happens next instead.]";
    const again = ctx.messages.map((m, i) => (i === ctx.messages.length - 1 ? { ...m, content: `${m.content}\n\n${nudge}` } : m));
    reply = (yield* narrate(again)) || reply;
  }
  // A reply in the wrong tense sets the tense of everything after it, so it is written once more before it is kept.
  const asked = styleTense(world.style);
  const got = reply ? narratedTense(reply) : undefined;
  if (asked && got && got !== asked && !signal?.aborted) {
    yield { type: "restart" };
    const fix = `[That reply was in the ${got} tense. The same moment again, in the ${asked} tense throughout.]`;
    const again = ctx.messages.map((m, i) => (i === ctx.messages.length - 1 ? { ...m, content: `${m.content}\n\n${fix}` } : m));
    const second = yield* narrate(again);
    if (second) {
      debug.regenerated = { reason: `The reply was written in the ${got} tense and the style asks for the ${asked} tense.`, previous: reply };
      reply = second;
    }
  }
  if (!reply) {
    if (signal?.aborted) return;
    throw new HttpError(502, "The model returned an empty reply");
  }
  setCorrections(db, sessionId, []);
  const message = addMessage(db, sessionId, "assistant", reply);
  yield { type: "assistant", message };

  let events: WorldEvent[] = [];
  if (world.settings.extraction === "auto" && !signal?.aborted) {
    const extractor = { provider, model: config.extractModel || config.chatModel, world, template, entities, userText, signal };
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
      room: world.settings.contextLength - world.settings.replyReserve - debug.systemTokens,
      signal,
    });
  }

  updateMessage(db, message.id, { debug });
  yield { type: "changes", messageId: message.id, events, debug };
  yield { type: "done" };
}
