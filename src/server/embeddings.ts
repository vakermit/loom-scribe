import type { DB } from "./db.ts";
import type { Provider } from "./providers/types.ts";

/**
 * Recall by meaning. Each piece of earlier narration is turned into a vector by an embedding model, once, and kept in
 * the database under a hash of its text, so an edited message is simply embedded afresh and nothing has to be kept in
 * step. The player's newest message is embedded on every turn and compared with all of them.
 */

const hashOf = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex").slice(0, 32);

function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let x = 0;
  let y = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    x += a[i]! * a[i]!;
    y += b[i]! * b[i]!;
  }
  return x === 0 || y === 0 ? 0 : dot / Math.sqrt(x * y);
}

/**
 * How close each piece is to the query, from -1 to 1, in the order the pieces were given.
 * Throws when the model server cannot embed; the caller falls back to matching words.
 */
export async function similarities(input: {
  db: DB;
  provider: Provider;
  model: string;
  worldId: string;
  pieces: string[];
  query: string;
  signal?: AbortSignal;
}): Promise<number[]> {
  const { db, provider, model, worldId, pieces, query, signal } = input;
  if (!provider.embed) throw new Error("This provider cannot make embeddings");
  const hashes = pieces.map(hashOf);
  const known = new Map<string, Float32Array>();
  const rows = db.query<{ hash: string; vector: Uint8Array }, [string, string]>("SELECT hash, vector FROM embeddings WHERE world_id = ? AND model = ?").all(worldId, model);
  const wanted = new Set(hashes);
  // Copied out of the row, since a blob is not guaranteed to start on a four-byte boundary.
  for (const r of rows) if (wanted.has(r.hash)) known.set(r.hash, new Float32Array(new Uint8Array(r.vector).slice().buffer));

  const embedAndKeep = async (which: number[], withQuery: boolean): Promise<Float32Array | undefined> => {
    const texts = which.map((i) => pieces[i]!);
    const vectors = await provider.embed!(model, withQuery ? [...texts, query] : texts, signal);
    if (vectors.length !== texts.length + (withQuery ? 1 : 0)) throw new Error("The model server returned the wrong number of embeddings");
    const save = db.query("INSERT INTO embeddings (world_id, model, hash, vector) VALUES (?, ?, ?, ?) ON CONFLICT(world_id, model, hash) DO UPDATE SET vector = excluded.vector");
    db.transaction(() => {
      which.forEach((i, n) => {
        const v = new Float32Array(vectors[n]!);
        known.set(hashes[i]!, v);
        save.run(worldId, model, hashes[i]!, new Uint8Array(v.buffer));
      });
    })();
    return withQuery ? new Float32Array(vectors.at(-1)!) : undefined;
  };

  const missing = [...new Set(hashes.map((h, i) => (known.has(h) ? -1 : hashes.indexOf(h) === i ? i : -1)).filter((i) => i >= 0))];
  const q = (await embedAndKeep(missing, true))!;
  // A model swapped for another under the same name gives vectors of another length: make those again.
  const stale = [...new Set(hashes.map((h, i) => (known.get(h)!.length !== q.length && hashes.indexOf(h) === i ? i : -1)).filter((i) => i >= 0))];
  if (stale.length > 0) await embedAndKeep(stale, false);
  return hashes.map((h) => cosine(known.get(h)!, q));
}

/** Embeddings kept for a world, for the Settings page and for tests. */
export function embeddingCount(db: DB, worldId: string): number {
  return db.query<{ n: number }, [string]>("SELECT COUNT(*) AS n FROM embeddings WHERE world_id = ?").get(worldId)?.n ?? 0;
}
