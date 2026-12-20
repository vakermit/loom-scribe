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
const LINKING = new Set(["is", "are", "was", "were"]);
const POSSESSIVE = new Set(["her", "his", "their"]);
const stem = (s: string) => norm(s).replace(/s$/, "");

/**
 * A safety net that needs no model: a colour the reply gives for a recorded detail ("her green eyes")
 * is compared with the record. It stays silent unless it is clear whose detail is meant, and it only
 * knows English colour words.
 */
export function colourSlips(reply: string, template: Template, present: Entity[], player?: Entity): RawConflict[] {
  const others = present.filter((e) => e.id !== player?.id);
  const details = (e: Entity | undefined) =>
    Object.entries((e && template.types[e.type]?.fields) ?? {})
      .filter(([, def]) => def.hard && def.kind === "map")
      .flatMap(([field]) =>
        Object.entries((e!.data[field] ?? {}) as Record<string, string>).map(([key, known]) => ({
          field,
          key,
          known: norm(known).split(" ").map(colour).filter(Boolean),
        })),
      );
  const owns = (e: Entity, word: string) => {
    const parts = norm(e.name).split(" ");
    return word === `${parts[0]}'s` || word === `${parts.at(-1)}'s`;
  };

  const out: RawConflict[] = [];
  for (const sentence of reply.split(/(?<=[.!?])\s+/)) {
    const words = norm(sentence).split(" ");
    words.forEach((word, i) => {
      const stated = colour(word);
      if (!stated) return;
      // "green eyes" has the detail just after the colour; "eyes were green" has it before a linking word.
      const isDetail = (at: number, key: string) => (words[at] ?? "").startsWith(stem(key));
      const at = (key: string) =>
        isDetail(i + 1, key) ? i : isDetail(i + 2, key) && !colour(words[i + 1]!) ? i : LINKING.has(words[i - 1] ?? "") && isDetail(i - 2, key) ? i - 2 : -1;

      const lead = (start: number) => words.slice(Math.max(0, start - 3), start);
      for (const who of present) {
        for (const d of details(who)) {
          const start = at(d.key);
          if (start < 0 || d.known.length === 0 || d.known.includes(stated)) continue;
          const named = lead(start).some((w) => owns(who, w));
          // "her green eyes" is only safe to pin on someone when the player has one companion and the colour is not the player's own.
          const implied =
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
