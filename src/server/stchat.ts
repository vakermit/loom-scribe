import type { MessageVersion, Session } from "../shared/types.ts";
import type { DB } from "./db.ts";
import { getSession, getWorld, setVersions } from "./store.ts";
import { HttpError, clip, newId, now } from "./util.ts";

/**
 * Reads a chat saved by SillyTavern (a `.jsonl` file: one line about the chat, then one line per message) and makes
 * a session of it, so that a story begun there can go on here.
 *
 * Only the words come across. Nothing is read out of them into the record: the world's entries stay as they were,
 * and the notes say so. The last reply shows as not yet read, and "Read again" reads that one.
 */
export interface ChatImport {
  title: string;
  messages: { role: "user" | "assistant"; content: string; versions?: MessageVersion[]; version?: number }[];
  /** What the person importing should know: what was skipped, joined or cut. */
  notes: string[];
}

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_MESSAGES = 5000;
const MAX_LENGTH = 20_000;
/** As many other versions of a reply as Regenerate keeps. */
const MAX_VERSIONS = 8;

const str = (v: unknown) => (typeof v === "string" ? v : "");

export function parseChat(text: string, options?: { playerName?: string }): ChatImport {
  if (text.length === 0) throw new HttpError(400, "The chat file is empty.");
  if (text.length > MAX_BYTES) throw new HttpError(400, "The chat file is larger than 10 MiB.");
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim());
  const rows: Record<string, unknown>[] = [];
  let unreadable = 0;
  for (const line of lines) {
    try {
      const row: unknown = JSON.parse(line);
      if (row && typeof row === "object" && !Array.isArray(row)) rows.push(row as Record<string, unknown>);
      else unreadable++;
    } catch {
      unreadable++;
    }
  }
  const head = rows[0] && typeof rows[0].mes !== "string" ? rows.shift() : undefined;
  const said = rows.filter((r) => typeof r.mes === "string");
  if (said.length === 0) throw new HttpError(400, "That is not a SillyTavern chat: no line of it is a message. A chat is a .jsonl file with one message to a line.");

  const character = clip(str(head?.character_name).trim() || str(said.find((r) => r.is_user !== true && r.is_system !== true)?.name).trim(), 80);
  const theirs = str(head?.user_name).trim() || str(said.find((r) => r.is_user === true)?.name).trim();
  const player = options?.playerName?.trim() || theirs || "the player";
  const fill = (v: string) =>
    v
      .replace(/\{\{\s*char\s*\}\}|<bot>/gi, character || "the character")
      .replace(/\{\{\s*user\s*\}\}|<user>/gi, player)
      .replace(/\r\n/g, "\n")
      .trim();

  const notes: string[] = [];
  const messages: ChatImport["messages"] = [];
  const speakers = new Set<string>();
  let system = 0;
  let empty = 0;
  let joined = 0;
  let cut = 0;
  let alternates = 0;
  for (const row of said) {
    // Notes the program wrote into the chat itself, and messages hidden from the model, are not part of the story.
    if (row.is_system === true) {
      system++;
      continue;
    }
    let content = fill(str(row.mes));
    if (!content) {
      empty++;
      continue;
    }
    if (content.length > MAX_LENGTH) {
      content = clip(content, MAX_LENGTH);
      cut++;
    }
    const role = row.is_user === true ? ("user" as const) : ("assistant" as const);
    if (role === "assistant" && str(row.name).trim()) speakers.add(str(row.name).trim());
    const last = messages.at(-1);
    // Two in a row from the same side (a group chat, or a reply sent in pieces) become one, since a turn here is one message each way.
    if (last && last.role === role) {
      last.content = clip(`${last.content}\n\n${content}`, MAX_LENGTH);
      delete last.versions;
      delete last.version;
      joined++;
      continue;
    }
    const message: ChatImport["messages"][number] = { role, content };
    // The other swipes of a reply are kept as its other versions.
    const swipes = Array.isArray(row.swipes) ? row.swipes.map((s) => fill(str(s))).filter(Boolean) : [];
    if (role === "assistant" && swipes.length > 1) {
      const others = swipes.filter((s) => s !== content).slice(-(MAX_VERSIONS - 1));
      if (others.length > 0) {
        message.versions = [...others.map((s) => ({ content: clip(s, MAX_LENGTH) })), { content }];
        message.version = message.versions.length - 1;
        alternates += others.length;
      }
    }
    messages.push(message);
  }
  if (messages.length === 0) throw new HttpError(400, "That chat has no messages to import: every line was empty or a system note.");
  if (messages.length > MAX_MESSAGES) throw new HttpError(400, `That chat has ${messages.length} messages, and at most ${MAX_MESSAGES} can be imported at once.`);

  const turns = messages.length;
  notes.push(`${turns} message${turns === 1 ? "" : "s"} imported${character ? ` from a chat with ${character}` : ""}.`);
  if (joined) notes.push(`${joined} message${joined === 1 ? " was" : "s were"} joined to the one before, where the same side spoke twice running.`);
  if (speakers.size > 1) notes.push(`More than one character spoke (${[...speakers].slice(0, 6).join(", ")}): all of them are the narrator's side here.`);
  if (alternates) notes.push(`${alternates} other version${alternates === 1 ? "" : "s"} of replies (swipes) ${alternates === 1 ? "was" : "were"} kept; step through them with the arrows under a reply.`);
  if (system) notes.push(`${system} system or hidden message${system === 1 ? " was" : "s were"} left out.`);
  if (empty) notes.push(`${empty} empty message${empty === 1 ? " was" : "s were"} left out.`);
  if (cut) notes.push(`${cut} message${cut === 1 ? " was" : "s were"} cut to ${MAX_LENGTH} characters.`);
  if (unreadable) notes.push(`${unreadable} line${unreadable === 1 ? "" : "s"} of the file could not be read and ${unreadable === 1 ? "was" : "were"} skipped.`);
  if (theirs && options?.playerName?.trim() && theirs.toLowerCase() !== options.playerName.trim().toLowerCase())
    notes.push(`In that chat you were called ${theirs}; in this world the player character is ${options.playerName.trim()}. Where the text names ${theirs}, it still does.`);
  notes.push("Only the words were imported. The world's entries were not changed by them: bring the World tab up to where the story stands, or let the next replies do it.");
  return { title: character ? `Chat with ${character}` : "Imported chat", messages, notes };
}

/** Makes a new session in the world out of a parsed chat. */
export function importChat(db: DB, worldId: string, chat: ChatImport): Session {
  getWorld(db, worldId);
  return db.transaction(() => {
    const id = newId();
    db.query("INSERT INTO sessions (id, world_id, title, corrections, summary, summary_through, created_at) VALUES (?, ?, ?, '[]', '', NULL, ?)").run(id, worldId, clip(chat.title, 80), now());
    for (const m of chat.messages) {
      const messageId = newId();
      db.query("INSERT INTO messages (id, session_id, role, content, debug, created_at) VALUES (?, ?, ?, ?, NULL, ?)").run(messageId, id, m.role, m.content, now());
      if (m.versions && m.version !== undefined) setVersions(db, messageId, m.versions, m.version);
    }
    return getSession(db, id);
  })();
}
