/**
 * Phrases the narrator keeps reaching for.
 *
 * A small model writes each reply with its last few in view and copies their turns of phrase forward: "she said
 * flatly", "took a step towards him", "it was clear that". After a dozen replies the story reads as if on a loop.
 * This finds the phrases, without a model.
 *
 * They are shown on the Debug tab and go no further. The first use made of them was a sentence in the note sent with
 * the player's message: "Already used more than once in this story, so find other words this time", then the list.
 * Measured on a 12B model over 24 replies each way, a phrase named like that came back in the very next reply 11
 * times in 29; phrases that would have been named, in three runs where nothing was said, came back 15 times in 119.
 * Putting the words in front of the model is what makes it write them. (BENCH.md, "How the narrator writes".)
 */

const STOP = new Set(
  "a an the and or but if then so as at by for from in into of off on onto out over to up down with without about after before between through under against across toward towards behind beside near around upon is are was were be been being am do does did has have had not no nor than that this these those there here it its he him his she her hers they them their we us our you your i me my who whom whose which what when where why how all any both each few more most other some such only own same too very can will just would could should may might must shall one two again still even now back away once also".split(
    " ",
  ),
);

const words = (text: string) => text.toLowerCase().replace(/[\u2019]/g, "'").match(/[a-z][a-z']*/g) ?? [];
/** What a character says may come round again for good reason; it is the narrator's own wording that wears. */
const narration = (text: string) => text.replace(/"[^"\n]*"|\u201c[^\u201d\n]*\u201d/g, " . ");
const TRAILS = new Set("a an the and or but of to with from in my as at by for into on that".split(" "));

/**
 * Up to `most` phrases of three to five words that appear in two or more of the given replies (three or more for a
 * three-word phrase), longest and most used first. Names are left out of them: "Mara Venn turned from the" is a
 * phrase about turning, and a character's name cannot be avoided.
 */
export function wornPhrases(replies: string[], names: string[] = [], most = 5): string[] {
  const recent = replies.slice(-8);
  if (recent.length < 3) return [];
  const named = new Set(names.flatMap((n) => words(n)));
  const seenIn = new Map<string, number>();
  for (const reply of recent) {
    const mine = new Set<string>();
    // A phrase lives inside one clause: words either side of a comma or a full stop are not a phrase.
    for (const clause of narration(reply).split(/[.!?,;:\u2014\u2013()]|\s-\s/)) {
      const w = words(clause);
      for (let n = 3; n <= 5; n++) for (let i = 0; i + n <= w.length; i++) {
        const gram = w.slice(i, i + n);
        // A phrase starts and ends on a word of its own, not on a name.
        if (named.has(gram[0]!) || named.has(gram[n - 1]!)) continue;
        if (gram.some((x) => named.has(x))) continue;
        const content = gram.filter((x) => !STOP.has(x)).length;
        if (content === 0 || (content === 1 && n < 4)) continue;
        // "turned from the range a" trails off, and the same phrase one word shorter says it.
        if (TRAILS.has(gram[n - 1]!)) continue;
        mine.add(gram.join(" "));
      }
    }
    for (const g of mine) seenIn.set(g, (seenIn.get(g) ?? 0) + 1);
  }
  const ranked = [...seenIn.entries()]
    .filter(([g, c]) => c >= (g.split(" ").length === 3 ? 3 : 2))
    .sort((a, b) => b[1] * b[0].split(" ").length - a[1] * a[0].split(" ").length || b[0].length - a[0].length);
  const out: string[] = [];
  for (const [g] of ranked) {
    if (out.length >= most) break;
    // One of a family: "took a step towards" and "a step towards him" are the same habit.
    const w = g.split(" ");
    const overlaps = out.some((o) => {
      const ow = o.split(" ");
      for (let i = 0; i + 2 <= w.length; i++) if (` ${ow.join(" ")} `.includes(` ${w.slice(i, i + 2).join(" ")} `)) return true;
      return false;
    });
    if (!overlaps) out.push(g);
  }
  return out;
}
