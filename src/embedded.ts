/**
 * The web UI, when it travels inside the program instead of beside it. Empty when run from source, where the UI is
 * read from dist/web. The single-file build (scripts/build-exe.ts) fills it before the program starts.
 */
export interface Asset {
  type: string;
  body: Uint8Array;
}

let assets: Record<string, Asset> | undefined;

/** Called once, by the entry file the single-file build writes. Paths are relative to the UI's folder, with forward slashes. */
export function setEmbedded(files: Record<string, { type: string; base64: string }>): void {
  assets = Object.fromEntries(Object.entries(files).map(([path, f]) => [path, { type: f.type, body: new Uint8Array(Buffer.from(f.base64, "base64")) }]));
}

export const embedded = (): Record<string, Asset> | undefined => assets;

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  ico: "image/x-icon",
  json: "application/json",
  woff2: "font/woff2",
  txt: "text/plain; charset=utf-8",
};

export const typeOf = (path: string) => TYPES[path.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";
