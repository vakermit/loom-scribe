/**
 * A chat read from screenshots: one line per message, with who sent it. Screenshots of a scrolling chat overlap, so
 * the pages are joined where the end of one repeats at the top of the next. That is done here, by comparing text,
 * never by asking a model: it has to be the same every time.
 */
export interface ChatLine {
  speaker: string;
  text: string;
  /** The side of the screen its bubble was on, where the model said. Most apps put the player's on the right. */
  side?: "left" | "right" | "";
}

/** What a model writes for a speaker it could not see a name for. */
export const PLACEHOLDER = /^(left|right|middle|unknown|user|you|me|)$/i;

/** Lower case, letters and digits only, for comparing what two readings of the same message made of it. */
const flat = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * Whether two lines are the same message read twice. Two readings of one message differ in small ways (a word left
 * off the front, other quotation marks), so one may hold the other as long as it is a good share of it. At the edge of
 * a screenshot a bubble is cut off and shows only a part, of any size: `edge` allows that.
 *
 * Names are compared only for short messages. On a long one the words decide, because a model names the same person
 * differently from one screenshot to the next ("Juniper" on one, "right" on the next) far more often than it misreads
 * a whole sentence.
 */
export function sameLine(a: ChatLine, b: ChatLine, edge = false): boolean {
  const ta = flat(a.text);
  const tb = flat(b.text);
  if (!ta || !tb) return false;
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  const sa = flat(a.speaker);
  const sb = flat(b.speaker);
  if (short.length < 25 && sa && sb && sa !== sb && !PLACEHOLDER.test(sa) && !PLACEHOLDER.test(sb)) return false;
  if (ta === tb) return true;
  if (edge) return short.length >= 8 && long.includes(short);
  return short.length >= 12 && short.length >= long.length * 0.6 && long.includes(short);
}

/**
 * The pages joined into one chat, in order. Where the last lines of what is joined so far are the first lines of the
 * next page, they are kept once, the longer reading of each. `repeated` counts the lines taken out.
 */
export function stitch(pages: ChatLine[][]): { lines: ChatLine[]; repeated: number } {
  const lines: ChatLine[] = [];
  let repeated = 0;
  for (const raw of pages) {
    const page = raw.filter((l) => l.text.trim());
    let overlap = 0;
    // The first line of a page may be cut at the top, and the last line of the one before at the bottom.
    for (let k = Math.min(lines.length, page.length); k > 0; k--) {
      const tail = lines.slice(lines.length - k);
      if (tail.every((l, i) => sameLine(l, page[i]!, i === 0 || i === k - 1))) {
        overlap = k;
        break;
      }
    }
    // A scrap at the top of a page whose whole message was the one before the overlap: the end of it, cut off.
    if (overlap === 0 && page.length > 1 && lines.length > 0) {
      const before = lines.slice(-3);
      if (before.some((l) => sameLine(l, page[0]!, true))) {
        page.shift();
        repeated++;
        for (let k = Math.min(lines.length, page.length); k > 0; k--) {
          const tail = lines.slice(lines.length - k);
          if (tail.every((l, i) => sameLine(l, page[i]!, i === k - 1))) {
            overlap = k;
            break;
          }
        }
      }
    }
    for (let i = 0; i < overlap; i++) {
      const at = lines.length - overlap + i;
      const mine = lines[at]!;
      const theirs = page[i]!;
      // The fuller reading wins: the bubble that was cut off on one page is whole on the other. Where the two put it
      // on different sides, the fuller one is believed for that too.
      const fuller = theirs.text.length > mine.text.length ? theirs : mine;
      const other = fuller === mine ? theirs : mine;
      const sides = mine.side && theirs.side && mine.side !== theirs.side;
      const speaker = sides ? fuller.speaker : !fuller.speaker || PLACEHOLDER.test(fuller.speaker) ? other.speaker || fuller.speaker : fuller.speaker;
      lines[at] = { speaker, text: fuller.text, side: sides ? fuller.side : mine.side || theirs.side };
    }
    repeated += overlap;
    lines.push(...page.slice(overlap));
  }
  // A model sometimes reads one bubble as two, the second holding the first: keep the whole one.
  for (let i = lines.length - 2; i >= 0; i--) {
    const a = flat(lines[i]!.text);
    const b = flat(lines[i + 1]!.text);
    if (a.length >= 12 && a.length < b.length && b.includes(a)) {
      lines.splice(i, 1);
      repeated++;
    }
  }
  return { lines, repeated };
}

/**
 * Names for lines the model could not name. A bubble on the same side as named ones is theirs: in a chat app one side
 * is the player's and the other the character's. Where a side has no named line, its lines keep what they had, for the
 * author to name.
 */
export function nameBySide(lines: ChatLine[]): ChatLine[] {
  const byside = new Map<string, Map<string, number>>();
  for (const l of lines) {
    if (!l.side || PLACEHOLDER.test(l.speaker.trim())) continue;
    const counts = byside.get(l.side) ?? new Map<string, number>();
    counts.set(l.speaker.trim(), (counts.get(l.speaker.trim()) ?? 0) + 1);
    byside.set(l.side, counts);
  }
  const best = (side: string) => [...(byside.get(side) ?? new Map())].sort((a, b) => b[1] - a[1])[0]?.[0];
  return lines.map((l) => {
    if (!PLACEHOLDER.test(l.speaker.trim())) return l;
    const side = l.side || (/^(left|right)$/i.test(l.speaker.trim()) ? (l.speaker.trim().toLowerCase() as "left" | "right") : "");
    const name = side ? best(side) : undefined;
    return name ? { ...l, speaker: name } : side && !l.speaker.trim() ? { ...l, speaker: side } : l;
  });
}

/** Everyone who speaks in a chat, most lines first. */
export function speakersOf(lines: ChatLine[]): { name: string; lines: number }[] {
  const count = new Map<string, number>();
  for (const l of lines) if (l.speaker.trim()) count.set(l.speaker.trim(), (count.get(l.speaker.trim()) ?? 0) + 1);
  return [...count].map(([name, n]) => ({ name, lines: n })).sort((a, b) => b.lines - a.lines);
}
