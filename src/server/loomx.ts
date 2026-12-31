/**
 * A world as a sealed file (.loomx), for moving a private world or keeping a copy. The bundle is compressed and sealed
 * with AES-256-GCM under a key made by scrypt from a password chosen for the file, so it opens on any computer with
 * that password, and nowhere without it. The file's name says nothing about the world.
 */
import { randomBytes } from "node:crypto";
import type { WorldBundle } from "../shared/types.ts";
import { HttpError } from "./util.ts";
import { cappedKdf, deriveKey, KDF, passwordProblem, seal, unseal, type KdfParams } from "./vault.ts";

const MAGIC = "LOOMX1\n";
const aad = (header: string) => `loom-scribe sealed world ${header}`;

export async function sealBundle(bundle: WorldBundle, password: string, kdf: KdfParams = KDF): Promise<Uint8Array> {
  const problem = passwordProblem(password);
  if (problem) throw new HttpError(400, problem);
  const salt = randomBytes(16);
  const header = JSON.stringify({ v: 1, kdf, salt: salt.toString("base64") });
  const body = seal(await deriveKey(password, salt, kdf), Bun.gzipSync(new TextEncoder().encode(JSON.stringify(bundle))), aad(header));
  return Buffer.concat([Buffer.from(`${MAGIC}${header}\n`, "utf8"), body]);
}

export const isSealedFile = (bytes: Uint8Array) => Buffer.from(bytes.subarray(0, MAGIC.length)).toString("utf8") === MAGIC;

export async function openBundle(bytes: Uint8Array, password: string): Promise<WorldBundle> {
  if (!isSealedFile(bytes)) throw new HttpError(400, "That is not a sealed Loom Scribe world.");
  const end = bytes.indexOf(10, MAGIC.length);
  if (end < 0) throw new HttpError(400, "That sealed world is damaged.");
  const header = Buffer.from(bytes.subarray(MAGIC.length, end)).toString("utf8");
  let parsed: { kdf?: KdfParams; salt?: string };
  try {
    parsed = JSON.parse(header);
  } catch {
    throw new HttpError(400, "That sealed world is damaged.");
  }
  const key = await deriveKey(password, Buffer.from(parsed.salt ?? "", "base64"), cappedKdf(parsed.kdf));
  let plain: Uint8Array;
  try {
    plain = Bun.gunzipSync(new Uint8Array(unseal(key, bytes.subarray(end + 1), aad(header))));
  } catch {
    throw new HttpError(401, "That password does not open this file.");
  }
  return JSON.parse(new TextDecoder().decode(plain)) as WorldBundle;
}
