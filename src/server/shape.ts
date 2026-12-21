/**
 * Keeping a reply to the point, without a model.
 *
 * Measured on a 12B roleplay model over 24 replies, with a style line asking for two or three short paragraphs: 19 ran
 * past three, 11 told the player character's thoughts, and 7 closed on the narrator summing up the mood ("It was clear
 * that…", "The air hung heavy…"). Those closing paragraphs are where a story starts to go in circles: they repeat from
 * reply to reply, and the next reply imitates them. Of the 53 paragraphs written past the third, 16 held speech, so a
 * plain cut at three would have lost something a character said in 13 of the 24. The rules here cut what is narration
 * about nothing, and leave speech alone.
 */

const NUMBERS: Record<string, number> = { a: 1, one: 1, single: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

/** The most paragraphs the style line asks for: 3 for "two or three short paragraphs", 1 for "a single paragraph". */
export function styleParagraphs(style: string): number | undefined {
  const m = style.toLowerCase().match(/\b(\d+|[a-z]+)(?:\s*(?:or|to|-|–)\s*(\d+|[a-z]+))?\s+(?:(?:short|brief|long|tight|full|or so)\s+)*paragraphs?\b/);
  if (!m) return undefined;
  const n = [m[1], m[2]].map((w) => (w === undefined ? NaN : /^\d+$/.test(w) ? Number(w) : (NUMBERS[w] ?? NaN))).filter((x) => !Number.isNaN(x));
  const most = Math.max(...n);
  return n.length > 0 && most >= 1 && most <= 20 ? most : undefined;
}

export interface Shape {
  /** The most paragraphs the style asks for. Past it, a paragraph in which nobody speaks ends the reply. */
  limit?: number;
  /** The player character's name. */
  player?: string;
  /** "he" or "she", when in this scene it can only mean the player. */
  pronoun?: string;
  /** A die decided the player's move, so the narrator has to tell how it went: a paragraph about the player is the reply doing its job. */
  playerActs?: boolean;
}

const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const spoken = (p: string) => /["\u201c\u201d]/.test(p);
const unquoted = (p: string) => p.replace(/"[^"\n]*"|\u201c[^\u201d\n]*\u201d/g, " ");

/** The narrator stepping back to sum up: what is in the air, what is clear, what remains to be seen. */
const MUSING =
  /\b(it was clear|it seemed|it appeared|one thing was (certain|clear)|only time would tell|remained to be seen|hung (heavy |thick |heavily |thickly )?in the air|in that moment|far from over|had (only )?just begun|for now|the truth (of|behind|about)|unspoken|unanswered|the tension (in|between)|whether (he|she|they) would)\b/i;

const MIND =
  "could (?:sense|feel|see|tell|not help|only)|couldn['\u2019]t (?:help|shake|be sure|quite)|knew|felt|wondered|considered|reali[sz]ed|needed|suspected|sensed|thought|decided|hoped|feared|understood|had the (?:sense|feeling)|was(?: not|n['\u2019]t) (?:sure|ready|easily)";

function names(player?: string): string[] {
  const words = (player ?? "").trim().split(/\s+/).filter(Boolean);
  return words.length === 0 ? [] : [...new Set([words.join(" "), words[0]!, words.at(-1)!])].sort((a, b) => b.length - a.length);
}

/** The paragraph begins with the player character doing something: "Tom nodded", "As he poured the tea", "His mind raced". */
export function opensOnPlayer(paragraph: string, shape: Shape): boolean {
  const who = names(shape.player).map(esc);
  if (who.length === 0) return false;
  // "As he set the kettle down, Mara stepped closer" is about Mara, and picks up what the player said they did: only a
  // paragraph whose own subject is the player counts.
  const lead = "(?:(?:And|But|Then|Still|Finally|Now|So|Slowly|Carefully),? )?";
  if (new RegExp(`^${lead}(?:${who.join("|")})(?:['\u2019]s)?\\b`).test(paragraph)) return true;
  if (!shape.pronoun) return false;
  const forms = shape.pronoun === "he" ? "he|his" : "she|her";
  return new RegExp(`^${lead}(?:${forms})\\b`, "i").test(paragraph);
}

/** Narration, outside anything said aloud, of what the player character thinks, feels or decides. */
export function tellsPlayersMind(paragraph: string, shape: Shape): boolean {
  const who = [...names(shape.player).map(esc), ...(shape.pronoun ? [shape.pronoun] : [])];
  if (who.length === 0) return false;
  const text = unquoted(paragraph);
  return new RegExp(`\\b(?:${who.join("|")})(?: \\w+ly)? (?:${MIND})\\b`, "i").test(text) || new RegExp(`\\b(?:${names(shape.player).map(esc).join("|")})['\u2019]s (?:mind|thoughts|heart|gut|instincts?)\\b`).test(text);
}

function paragraphs(text: string): { parts: string[]; joiner: string } {
  const blank = /\n[ \t]*\n/.test(text);
  return { parts: text.split(blank ? /\n[ \t]*\n+/ : /\n+/).map((p) => p.trim()).filter(Boolean), joiner: blank ? "\n\n" : "\n" };
}

/**
 * The paragraphs that stay, before any closing musing is looked at. Up to the style's count everything stays. Past
 * it, a paragraph stays only if somebody speaks in it, and at twice the count nothing more does. A paragraph that
 * opens on the player ends the reply wherever it comes: what follows is built on a move the player never made.
 */
function kept(parts: string[], shape: Shape): { parts: string[]; ended: boolean } {
  const out = [parts[0]!];
  for (let i = 1; i < parts.length; i++) {
    if (!shape.playerActs && opensOnPlayer(parts[i]!, shape)) return { parts: out, ended: true };
    if (shape.limit !== undefined && out.length >= shape.limit * 2) return { parts: out, ended: true };
    if (shape.limit === undefined || i < shape.limit || spoken(parts[i]!)) out.push(parts[i]!);
  }
  return { parts: out, ended: false };
}

/**
 * The reply with its tail taken off. The first paragraph always stays. After it:
 *  - a paragraph that opens on the player character ends the reply;
 *  - past the style's paragraph count, only paragraphs in which somebody speaks stay, and at twice the count none do;
 *  - closing paragraphs in which nobody speaks, and which sum up the mood or tell the player's mind, are dropped.
 */
export function shapeReply(text: string, shape: Shape): string {
  const { parts, joiner } = paragraphs(text);
  if (parts.length <= 1) return text.trim();
  const stay = kept(parts, shape).parts;
  while (stay.length > 1 && !spoken(stay.at(-1)!) && (MUSING.test(unquoted(stay.at(-1)!)) || tellsPlayersMind(stay.at(-1)!, shape))) stay.pop();
  return stay.join(joiner);
}

/**
 * While a reply is still being written: has it reached a point where everything from here on would be cut? Then the
 * model need not be waited on. Only the cuts that are certain count; a closing paragraph of musing is judged at the end.
 */
export function tailBegun(text: string, shape: Shape): boolean {
  const { parts } = paragraphs(text);
  if (parts.length <= 1) return false;
  const done = /\n\s*$/.test(text) ? parts : parts.slice(0, -1);
  const so = kept(done, shape);
  // Cut for certain already, or full: whatever the paragraph now being written says, it will not stay.
  if (so.ended || (shape.limit !== undefined && so.parts.length >= shape.limit * 2 && done.length < parts.length)) return true;
  // The paragraph being written has opened on the player: no need to see how it ends. The word must be whole.
  const current = parts.at(-1)!;
  return !shape.playerActs && done.length < parts.length && /\s/.test(current) && opensOnPlayer(current.replace(/\S+$/, ""), shape);
}
