export function newId(): string {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 12);
}

export function now(): string {
  return new Date().toISOString();
}

// No tokenizer is bundled, so this deliberately overestimates: running out of context is worse than wasting some.
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.3);
}

export function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function clip(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}\u2026`;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
