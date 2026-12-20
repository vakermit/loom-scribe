import type { Entity, Template } from "../shared/types.ts";
import type { RawConflict } from "./extract.ts";
import { norm } from "./util.ts";

const COLOURS = new Set(
  "black white grey silver blond golden red ginger auburn copper brown chestnut hazel amber green blue violet purple pink".split(" "),
);
const SAME: Record<string, string> = { gray: "grey", blonde: "blond", gold: "golden" };
const colour = (word: string) => {
  const w = SAME[word] ?? word;
  return COLOURS.has(w) ? w : undefined;
};
/** "dark curls" names no colour, but it cannot be white hair. A shade only clashes with the colours listed for it. */
const SHADES: Record<string, string[]> = { dark: ["white", "silver", "grey", "blond", "golden"], fair: ["black", "brown", "chestnut"] };
/** Other words a story uses for a recorded detail. */
const ALSO: Record<string, string[]> = { hair: ["curl", "lock", "braid", "plait", "tress", "tresse", "mane"] };
const LINKING = new Set(["is", "are", "was", "were"]);
const POSSESSIVE = new Set(["her", "his", "their"]);
const OTHER_SIDE: Record<string, string> = { left: "right", right: "left" };
/** Where the name of a mark ends and its place on the body begins: "burn scar | across the back of her left hand". */
const PLACING = new Set("across on over along down above below under near at in of from".split(" "));
const stem = (s: string) => norm(s).replace(/s$/, "");
const sentences = (text: string) => text.split(/(?<=[.!?])\s+/).map((s) => norm(s).split(" "));

function hardDetails(template: Template, e: Entity | undefined): { field: string; key: string; known: string[] }[] {
  return Object.entries((e && template.types[e.type]?.fields) ?? {})
    .filter(([, def]) => def.hard && def.kind === "map")
    .flatMap(([field]) => Object.entries((e!.data[field] ?? {}) as Record<string, string>).map(([key, known]) => ({ field, key, known: norm(known).split(" ") })));
}

const owns = (e: Entity, word: string) => {
  const parts = norm(e.name).split(" ");
  return word === `${parts[0]}'s` || word === `${parts.at(-1)}'s`;
};
const names = (e: Entity, word: string) => {
  const parts = norm(e.name).split(" ");
  const bare = word.replace(/'s$/, "");
  return bare === parts[0] || bare === parts.at(-1);
};

/**
 * "her grey eyes" can only be pinned on the player's one companion while the record of who is in the scene can be
 * trusted. A reply that names somebody the record places elsewhere may have brought them in, so the guess is off.
 */
const namesAnOutsider = (reply: string, present: Entity[], everyone: Entity[]) => {
  const words = norm(reply).split(" ");
  return everyone.some((p) => !present.some((q) => q.id === p.id) && words.some((w) => names(p, w)));
};

/**
 * A safety net that needs no model: a colour the reply gives for a recorded detail ("her green eyes")
 * is compared with the record. It stays silent unless it is clear whose detail is meant, and it only
 * knows English colour words.
 */
export function colourSlips(reply: string, template: Template, present: Entity[], player?: Entity, everyone: Entity[] = []): RawConflict[] {
  const others = present.filter((e) => e.id !== player?.id);
  const unsure = namesAnOutsider(reply, present, everyone);
  const details = (e: Entity | undefined) => hardDetails(template, e).map((d) => ({ ...d, known: d.known.map(colour).filter(Boolean) }));

  const out: RawConflict[] = [];
  for (const words of sentences(reply)) {
    words.forEach((word, i) => {
      const stated = colour(word) ?? (SHADES[word] ? word : undefined);
      if (!stated) return;
      const differs = (known: (string | undefined)[]) => (SHADES[stated] ? known.some((k) => SHADES[stated]!.includes(k!)) : !known.includes(stated));
      // "green eyes" has the detail just after the colour; "eyes were green" has it before a linking word.
      const isDetail = (at: number, key: string) => (words[at] ?? "").startsWith(stem(key)) || (ALSO[stem(key)] ?? []).includes(stem(words[at] ?? ""));
      const at = (key: string) =>
        isDetail(i + 1, key) ? i : isDetail(i + 2, key) && !colour(words[i + 1]!) && !SHADES[words[i + 1]!] ? i : LINKING.has(words[i - 1] ?? "") && isDetail(i - 2, key) ? i - 2 : -1;

      const lead = (start: number) => words.slice(Math.max(0, start - 3), start);
      for (const who of present) {
        for (const d of details(who)) {
          const start = at(d.key);
          if (start < 0 || d.known.length === 0 || !differs(d.known)) continue;
          const named = lead(start).some((w) => owns(who, w));
          // "her green eyes" is only safe to pin on someone when the player has one companion and the colour is not the player's own.
          const implied =
            !unsure &&
            who === others[0] &&
            others.length === 1 &&
            lead(start).some((w) => POSSESSIVE.has(w)) &&
            !present.some((p) => lead(start).some((w) => owns(p, w))) &&
            !details(player).some((p) => p.key === d.key && p.known.includes(stated));
          if (named || implied) {
            out.push({ entity: who.name, field: d.field, key: d.key, stated, evidence: words.slice(Math.max(0, start - 1), Math.max(i, start) + 3).join(" ") });
          }
        }
      }
    });
  }
  return out;
}

/**
 * The same kind of net for left and right: a recorded mark on the left hand that the reply shows on the right one.
 * The sentence has to name the mark itself ("scar") and the other side of the same body part, and must not mention the recorded side at all.
 */
export function sideSlips(reply: string, template: Template, present: Entity[], player?: Entity, everyone: Entity[] = []): RawConflict[] {
  const others = present.filter((e) => e.id !== player?.id);
  const unsure = namesAnOutsider(reply, present, everyone);
  const out: RawConflict[] = [];
  for (const words of sentences(reply)) {
    /** The word before "right hand", or undefined when the sentence has no such pair. */
    const before = (side: string, part: string) => {
      const n = words.findIndex((w, i) => w === side && stem(words[i + 1] ?? "") === stem(part));
      return n < 0 ? undefined : (words[n - 1] ?? "");
    };
    for (const who of present) {
      for (const d of hardDetails(template, who)) {
        const at = d.known.findIndex((w, i) => OTHER_SIDE[w] && d.known[i + 1]);
        if (at < 0) continue;
        const side = d.known[at]!;
        const part = d.known[at + 1]!;
        const placed = d.known.findIndex((w) => PLACING.has(w));
        const mark = d.known.slice(0, placed < 0 ? at : Math.min(placed, at)).filter((w) => w.length >= 4);
        const lead = before(OTHER_SIDE[side]!, part);
        // A sentence that also mentions the recorded side ("the scar on her left") is too tangled to judge.
        if (lead === undefined || words.includes(side)) continue;
        if (!mark.some((m) => words.some((w) => stem(w) === stem(m)))) continue;
        // "Mara's right hand" is plain. "her right hand" is only pinned on someone when nobody else present is named in the
        // sentence and she is either named in it or the player's one companion.
        const alone = !present.some((p) => p !== who && words.some((w) => names(p, w)));
        const theirs = POSSESSIVE.has(lead) && alone && (words.some((w) => names(who, w)) || (!unsure && who === others[0] && others.length === 1));
        if (owns(who, lead) || theirs) out.push({ entity: who.name, field: d.field, key: d.key, stated: `${OTHER_SIDE[side]} ${part}`, evidence: words.join(" ") });
      }
    }
  }
  return out;
}
