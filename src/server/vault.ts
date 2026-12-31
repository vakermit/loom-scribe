/**
 * The locks on private worlds. A password is stretched with scrypt into a key that opens the shelf key; the shelf key
 * opens each private world's own key; a world's key seals its file with AES-256-GCM. Nothing here is invented: these
 * are Node's own scrypt, random bytes and AES-GCM, used the plain way.
 */
import { createCipheriv, createDecipheriv, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";

export interface KdfParams {
  N: number;
  r: number;
  p: number;
}

/** About a fifth of a second on a recent computer, and 128 MB of memory, for each guess. */
export const KDF: KdfParams = { N: 2 ** 17, r: 8, p: 1 };

/** Parameters read back from disk are held to sane bounds, so a tampered file cannot make unlocking hang or eat memory. */
export function cappedKdf(k: Partial<KdfParams> | undefined): KdfParams {
  const N = Number(k?.N);
  const r = Number(k?.r);
  const p = Number(k?.p);
  const pow2 = Number.isInteger(Math.log2(N));
  if (!pow2 || N < 2 ** 14 || N > 2 ** 20 || !Number.isInteger(r) || r < 1 || r > 16 || !Number.isInteger(p) || p < 1 || p > 4) throw new Error("The shelf's settings are damaged");
  return { N, r, p };
}

export function deriveKey(secret: string, salt: Uint8Array, k: KdfParams = KDF): Promise<Buffer> {
  // scrypt needs 128 × N × r bytes; Node's default limit (32 MB) is too small for N = 2^17.
  const maxmem = 256 * 1024 * 1024;
  return new Promise((resolve, reject) => scrypt(secret.normalize("NFC"), salt, 32, { ...k, maxmem }, (err, key) => (err ? reject(err) : resolve(key))));
}

const IV = 12;
const TAG = 16;

/** AES-256-GCM: a fresh random nonce, then the ciphertext, then the tag. `aad` binds the result to where it belongs. */
export function seal(key: Uint8Array, plain: Uint8Array, aad: string): Buffer {
  const iv = randomBytes(IV);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]);
}

/** Opens what `seal` made, or throws when the key is wrong or a byte was changed. */
export function unseal(key: Uint8Array, data: Uint8Array, aad: string): Buffer {
  if (data.length < IV + TAG) throw new Error("Too short to be sealed");
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const decipher = createDecipheriv("aes-256-gcm", key, buf.subarray(0, IV));
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(buf.subarray(buf.length - TAG));
  return Buffer.concat([decipher.update(buf.subarray(IV, buf.length - TAG)), decipher.final()]);
}

export const newKey = () => randomBytes(32);

/** Crockford's base 32: no I, L, O or U, so the key can be read aloud and typed back without mix-ups. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** 24 characters in six groups of four: 120 random bits. */
export function newRecoveryKey(): string {
  const bytes = randomBytes(24);
  const chars = [...bytes].map((b) => ALPHABET[b & 31]!);
  return [0, 4, 8, 12, 16, 20].map((i) => chars.slice(i, i + 4).join("")).join("-");
}

/** A recovery key as typed: any case, any spacing or dashes, and O, I and L read as 0, 1 and 1. */
export function normalizeRecoveryKey(typed: string): string {
  const plain = typed
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  return plain.length === 24 ? [0, 4, 8, 12, 16, 20].map((i) => plain.slice(i, i + 4)).join("-") : plain;
}

const COMMON = new Set(["password", "password1", "password123", "1234567890", "0123456789", "qwertyuiop", "letmein123", "iloveyou12", "abcdefghij", "1111111111", "loomscribe", "loom-scribe"]);

/** What is wrong with a new password, or nothing. Long and plain beats short and clever: a few words make a good one. */
export function passwordProblem(password: string): string | undefined {
  if (password.length < 10) return "Use at least 10 characters. A few words in a row make a password that is easy to remember and hard to guess.";
  if (new Set(password.toLowerCase()).size < 5) return "That password repeats too few characters to be hard to guess.";
  if (COMMON.has(password.toLowerCase())) return "That password is one of the first anyone would try.";
  return undefined;
}

export const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && timingSafeEqual(a, b);

/** Where sealed files are kept: a folder on disk, or memory (tests, and a server with no data folder). */
export interface SealedStore {
  /** The newest version first, then the one before it, as far as they exist. */
  read(id: string): Uint8Array[];
  write(id: string, bytes: Uint8Array): void;
  remove(id: string): void;
  /** Where the files are, to say so. */
  where: string;
}

export function memoryStore(): SealedStore {
  const files = new Map<string, Uint8Array>();
  return { read: (id) => (files.has(id) ? [files.get(id)!] : []), write: (id, bytes) => void files.set(id, bytes), remove: (id) => void files.delete(id), where: "memory" };
}

/**
 * Sealed files on disk, one per world: `<id>.loomw`. A new version is written beside the old, flushed to the disk, and
 * renamed into place; the version before is kept as `.bak` and read if the newest cannot be.
 */
export function folderStore(dir: string): SealedStore {
  const file = (id: string) => join(dir, `${id}.loomw`);
  return {
    where: dir,
    read(id) {
      return [file(id), `${file(id)}.bak`].filter((p) => existsSync(p)).map((p) => readFileSync(p));
    },
    write(id, bytes) {
      mkdirSync(dir, { recursive: true });
      const path = file(id);
      const tmp = `${path}.tmp`;
      const fd = openSync(tmp, "w");
      try {
        writeSync(fd, bytes);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      if (existsSync(path)) renameSync(path, `${path}.bak`);
      renameSync(tmp, path);
    },
    remove(id) {
      for (const suffix of ["", ".bak", ".tmp"]) rmSync(`${file(id)}${suffix}`, { force: true });
    },
  };
}
