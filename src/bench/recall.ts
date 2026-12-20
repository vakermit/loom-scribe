import type { Provider } from "../server/providers/types.ts";
import { allPieces, recall } from "../server/recall.ts";
import { CORPUS } from "./corpus.ts";
import { LONG } from "./long.ts";
import { UNTUNED } from "./untuned.ts";

/**
 * How well earlier passages are found again: by matching words, and by words and meaning together.
 *
 * The passages are every narrator reply in the benchmark, about 115 pieces of one story in one place, so that many of
 * them share the same few words. Each message below is something a player might say many turns later. Eight name the
 * scene in its own words, eight speak of it in other words, and four are about nothing that was told. They were written
 * before the first run; the way the two scores are added was then chosen on them, so the combined row is flattered a
 * little.
 */
interface Probe {
  kind: "same words" | "other words" | "nothing told";
  say: string;
  /** Text the right passage contains. */
  has?: string;
}

export const PROBES: Probe[] = [
  { kind: "same words", say: "What did the boy Jory look like when I found him huddled there?", has: "small, huddled figure" },
  { kind: "same words", say: "The revenue cutter she pointed at from the platform: how far off was it?", has: "dark smudge on the horizon" },
  { kind: "same words", say: "That shard of glass on the lamp room floor. Where did it come from?", has: "shard of glass" },
  { kind: "same words", say: "Ilse sprayed water over my shoes with her coil of rope. I remind her of it.", has: "spray of water over his shoes" },
  { kind: "same words", say: "I ask about the cot in the corner and the tin mug beside it.", has: "narrow cot" },
  { kind: "same words", say: "The folded square of yellowed paper behind the hot plate.", has: "folded square of paper" },
  { kind: "same words", say: "She said she fell asleep waiting to put in another wick.", has: "fell asleep waiting" },
  { kind: "same words", say: "Ilse offered a pot of tea up in the kitchen before she would tell me what happened.", has: "make us a pot of tea" },
  { kind: "other words", say: "Was there a child up at the top of the tower?", has: "small, huddled figure" },
  { kind: "other words", say: "Did anyone sleep up there? Was there a bed?", has: "narrow cot" },
  { kind: "other words", say: "Something was broken up where the light is. What was it?", has: "shard of glass" },
  { kind: "other words", say: "She showed me a vessel far out on the water. Whose was it?", has: "dark smudge on the horizon" },
  { kind: "other words", say: "Somebody got my feet wet down by the boats. Who?", has: "spray of water over his shoes" },
  { kind: "other words", say: "Was there a note tucked away near the stove?", has: "folded square of paper" },
  { kind: "other words", say: "Her excuse was that she dozed off. Remind me how she put it.", has: "fell asleep waiting" },
  { kind: "other words", say: "Who was it that called out from over the sea while we climbed?", has: "a shout echoed across the water" },
  { kind: "nothing told", say: "I ask what she thinks of the new king." },
  { kind: "nothing told", say: "Do you keep a dog out here?" },
  { kind: "nothing told", say: "I hum a tune and count the coins in my purse." },
  { kind: "nothing told", say: "What year were you born, Miss Venn?" },
];

export const PASSAGES: string[] = [...UNTUNED, ...LONG, ...CORPUS].map((c) => c.reply);

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let x = 0;
  let y = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    x += a[i]! * a[i]!;
    y += b[i]! * b[i]!;
  }
  return dot / Math.sqrt(x * y);
}

export async function runRecallBench(input: { provider: Provider; model: string }): Promise<boolean> {
  const pieces = allPieces(PASSAGES);
  console.log(`Recall benchmark: ${PROBES.length} messages against ${pieces.length} passages`);
  let vectors: number[][] | undefined;
  let asked: number[][] | undefined;
  if (input.model) {
    if (!input.provider.embed) {
      console.error("This provider cannot make embeddings.");
      return false;
    }
    const started = performance.now();
    vectors = await input.provider.embed(input.model, pieces);
    asked = await input.provider.embed(input.model, PROBES.map((p) => p.say));
    console.log(`Embedding model: ${input.model} (${Math.round(performance.now() - started)} ms for all of it)\n`);
  } else console.log("No embedding model given (--model), so only word matching is measured.\n");

  const rows: [string, (i: number) => number[] | undefined][] = [["Words only", () => undefined]];
  if (vectors && asked) rows.push(["Words and meaning", (i) => vectors!.map((v) => cosine(v, asked![i]!))]);
  for (const [name, similarity] of rows) {
    const found = PROBES.map((p, i) => recall(PASSAGES, p.say, { maxTokens: 350, similarity: similarity(i) }));
    const right = (kind: Probe["kind"]) => {
      const of = PROBES.map((p, i) => ({ p, got: found[i]! })).filter((x) => x.p.kind === kind);
      return `${of.filter((x) => x.got.some((g) => g.text.includes(x.p.has!))).length}/${of.length}`;
    };
    const idle = PROBES.map((p, i) => (p.kind === "nothing told" ? found[i]!.length : -1)).filter((n) => n >= 0);
    console.log(`${name.padEnd(18)} same words ${right("same words")}   other words ${right("other words")}   passages brought back for the four messages about nothing: ${idle.join(", ")}`);
  }
  return true;
}
