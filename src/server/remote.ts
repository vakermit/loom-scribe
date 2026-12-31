// Remote access for one player: a phone or a second computer plays here over the network, signed in by a link.
//
// There are no accounts. Turning remote access on makes one secret, the token, and the link carries it. Opening the
// link on a device stores the token there in a cookie, and from then on that device is let in. A new token signs every
// device out. Everything about it is managed from this machine only (the /admin page or `loom-scribe admin`), never
// from a remote device.
//
// Remote requests come in on a second listener, on its own port and every network interface. The first listener stays
// on 127.0.0.1 and keeps its checks, so turning this on changes nothing for the browser on this machine.
import { homeDb } from "./routed.ts";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { networkInterfaces } from "node:os";
import qrcode from "qrcode-generator";
import type { DB } from "./db.ts";
import { HttpError } from "./util.ts";

export interface RemoteConfig {
  enabled: boolean;
  /** The secret the link carries. Empty until remote access is first turned on. */
  token: string;
  /** The port the remote listener uses. 0 means the app's own port plus one. */
  port: number;
  /** An address to put in the link instead of one found on this machine, such as a tunnel's https address. */
  base: string;
}

const DEFAULT: RemoteConfig = { enabled: false, token: "", port: 0, base: "" };

export const COOKIE = "loom_remote";
/** Which device this is, so the computer can share its private worlds with one device and not every one signed in. */
export const DEVICE_COOKIE = "loom_device";
/** How long a device stays signed in without being used. */
const COOKIE_DAYS = 30;
/** Wrong tokens from one address before it is refused for a while. A token cannot be guessed; this keeps the log quiet. */
const MOST_FAILURES = 20;
const LOCKOUT_MS = 15 * 60_000;

export function getRemote(db: DB): RemoteConfig {
  const row = homeDb(db).query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?").get("remote");
  return { ...DEFAULT, ...(row ? JSON.parse(row.value) : {}) };
}

export function setRemote(db: DB, patch: Partial<RemoteConfig>): RemoteConfig {
  const next = { ...getRemote(db), ...patch };
  homeDb(db).query("INSERT INTO settings (key, value) VALUES ('remote', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    JSON.stringify(next),
  );
  return next;
}

/** 192 random bits, written in characters that need no escaping in a link. */
export function newToken(): string {
  return randomBytes(24).toString("base64url");
}

/** Compares in constant time, so the answer's timing says nothing about how much of a wrong token was right. */
export function tokenMatches(given: string | undefined, token: string): boolean {
  if (!given || !token) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function remotePort(config: RemoteConfig, localPort: number): number {
  return config.port || localPort + 1;
}

export type AddressKind = "this network" | "Tailscale" | "other";

/** What kind of address this is, for the list to choose from. Loopback and self-assigned addresses are no use to a phone. */
export function kindOf(address: string): AddressKind | undefined {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return undefined;
  const [a, b] = parts as [number, number, number, number];
  if (a === 127 || (a === 169 && b === 254) || a === 0) return undefined;
  if (a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)) return "this network";
  // The shared range Tailscale gives its devices.
  if (a === 100 && b >= 64 && b <= 127) return "Tailscale";
  return "other";
}

export interface Address {
  address: string;
  kind: AddressKind;
}

/** The IPv4 addresses this machine has that another device could reach, home network first. */
export function lanAddresses(): Address[] {
  const found: Address[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list ?? []) {
      if (i.family !== "IPv4" || i.internal) continue;
      const kind = kindOf(i.address);
      if (kind && !found.some((f) => f.address === i.address)) found.push({ address: i.address, kind });
    }
  }
  const order: AddressKind[] = ["this network", "Tailscale", "other"];
  return found.sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind));
}

/** Where the link points: the address chosen, or the first this machine has on a home network. */
export function baseOf(config: RemoteConfig, localPort: number, addresses: Address[]): string | undefined {
  if (config.base) return config.base;
  const first = addresses[0];
  return first ? `http://${first.address}:${remotePort(config, localPort)}` : undefined;
}

/**
 * The link to open on the other device. The token is after the "#", which a browser never sends to a server: it is
 * not in the request line, a proxy's log or the history of whoever relays it. The page reads it and signs in.
 */
export function pairUrl(base: string, token: string): string {
  return `${base.replace(/\/+$/, "")}/pair#${token}`;
}

/** An address typed in for the link: http or https, a host, perhaps a port, and nothing after. */
export function cleanBase(value: string): string {
  const text = value.trim();
  if (!text) return "";
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new HttpError(400, "The address must be a whole web address, such as https://my-computer.example.ts.net");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new HttpError(400, "The address must start with http:// or https://");
  if (url.username || url.password || url.search || url.hash || (url.pathname && url.pathname !== "/")) {
    throw new HttpError(400, "The address must be just the start of the link, with nothing after the host and port");
  }
  return url.origin;
}

function matrix(text: string): boolean[][] {
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

/** The QR code as a picture, dark on white with a quiet border, sized by whatever shows it. */
export function qrSvg(text: string): string {
  const m = matrix(text);
  const margin = 4;
  const size = m.length + margin * 2;
  let path = "";
  m.forEach((row, r) => row.forEach((dark, c) => dark && (path += `M${c + margin} ${r + margin}h1v1h-1z`)));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

/**
 * The QR code for a terminal: two rows of the code to a line of text, each drawn as an upper half block whose two
 * colours are set outright, so that it comes out dark on light whatever the terminal's own colours are.
 */
export function qrTerminal(text: string): string {
  const m = matrix(text);
  const margin = 4;
  const n = m.length + margin * 2;
  const dark = (r: number, c: number) => r >= margin && c >= margin && r < n - margin && c < n - margin && m[r - margin]![c - margin]!;
  const lines: string[] = [];
  for (let r = 0; r < n; r += 2) {
    let line = "";
    for (let c = 0; c < n; c++) {
      const top = dark(r, c) ? 30 : 97;
      const bottom = r + 1 < n && dark(r + 1, c) ? 40 : 107;
      line += `\x1b[${top};${bottom}m\u2580`;
    }
    lines.push(`${line}\x1b[0m`);
  }
  return lines.join("\n");
}

function cookieOf(req: Request, name: string): string | undefined {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return decodeURIComponent(part.slice(at + 1).trim());
  }
  return undefined;
}

/** The token a request carries: the cookie a signed-in browser sends, or a bearer header from another program. */
export function credentialOf(req: Request): string | undefined {
  const auth = req.headers.get("authorization") ?? "";
  if (/^bearer\s+/i.test(auth)) return auth.replace(/^bearer\s+/i, "").trim();
  return cookieOf(req, COOKIE);
}

export interface Device {
  /** Random, from the device's own cookie: the name the computer shares private worlds by. */
  id: string;
  ip: string;
  lastSeen: string;
  /** What kind of device and browser, from what it says of itself: only to tell devices apart in the list. */
  label: string;
  /** It reaches this computer over https or Tailscale, so the story is not readable by others on the network. */
  encrypted: boolean;
}

/** "iPhone, Safari" and the like, from a browser's User-Agent. */
export function deviceLabel(agent: string): string {
  const os = /iPhone/.test(agent) ? "iPhone" : /iPad/.test(agent) ? "iPad" : /Android/.test(agent) ? "Android" : /Windows/.test(agent) ? "Windows" : /Mac OS X|Macintosh/.test(agent) ? "Mac" : /Linux/.test(agent) ? "Linux" : "";
  const browser = /Edg\//.test(agent) ? "Edge" : /Firefox\/|FxiOS/.test(agent) ? "Firefox" : /Chrome\/|CriOS/.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "";
  return [os, browser].filter(Boolean).join(", ") || "A device";
}

/** Whether a request came over a link others on the network cannot read: https, or the Tailscale range. */
export function cameEncrypted(req: Request, url: URL, ip: string): boolean {
  return url.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https" || kindOf(ip.replace(/^::ffff:/, "")) === "Tailscale";
}

const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers });

/**
 * Lets a remote request through, or answers it. The page itself (the HTML, scripts and styles) is served to anyone who
 * can reach the port: it holds no story. Everything under /api and /v1 needs the token.
 */
export function createRemoteGuard(db: DB) {
  const failures = new Map<string, { count: number; since: number }>();
  const seen = new Map<string, Device>();
  /** The device each let-in request is from, and whether its cookie must be set on the answer. */
  const ofRequest = new WeakMap<Request, { id: string; cookie?: string }>();
  /** The name last given to an address that has not sent it back yet: a program that keeps no cookies is one device, not one a request. */
  const unconfirmed = new Map<string, string>();
  const note = (req: Request, url: URL, ip: string) => {
    const had = cookieOf(req, DEVICE_COOKIE);
    const kept = had && /^[\w-]{22,64}$/.test(had) ? had : undefined;
    if (kept) for (const [at, id] of unconfirmed) if (id === kept) unconfirmed.delete(at);
    const id = kept ?? unconfirmed.get(ip) ?? randomBytes(16).toString("base64url");
    if (!kept) unconfirmed.set(ip, id);
    const https = url.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
    const cookie = id === had ? undefined : `${DEVICE_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${COOKIE_DAYS * 86400}${https ? "; Secure" : ""}`;
    ofRequest.set(req, { id, cookie });
    seen.set(id, { id, ip, lastSeen: new Date().toISOString(), label: deviceLabel(req.headers.get("user-agent") ?? ""), encrypted: cameEncrypted(req, url, ip) });
    return cookie;
  };
  const locked = (ip: string) => {
    const f = failures.get(ip);
    if (f && Date.now() - f.since > LOCKOUT_MS) failures.delete(ip);
    return (failures.get(ip)?.count ?? 0) >= MOST_FAILURES;
  };
  const failed = (ip: string) => {
    const f = failures.get(ip) ?? { count: 0, since: Date.now() };
    failures.set(ip, { count: f.count + 1, since: f.since });
  };
  const signIn = () =>
    json({ error: "This device is not signed in. Open the link, or scan the code, shown on the computer running Loom Scribe.", signIn: true }, 401);

  async function check(req: Request, url: URL, ip: string): Promise<Response | undefined> {
    const config = getRemote(db);
    if (!config.enabled || !config.token) return json({ error: "Remote access is turned off." }, 403);
    // A page on another site may not drive this one, signed in or not.
    const origin = req.headers.get("origin");
    if (origin && origin !== "null") {
      let host = "";
      try {
        host = new URL(origin).host;
      } catch {
        // Not a URL: treated as another site.
      }
      if (host !== req.headers.get("host")) return json({ error: "Cross-site requests are not allowed" }, 403);
    }
    const path = url.pathname;
    if (path === "/api/remote/pair" && req.method === "POST") {
      if (locked(ip)) return json({ error: "Too many wrong links from this address. Try again in a quarter of an hour." }, 429);
      let given: unknown;
      try {
        given = ((await req.json()) as { token?: unknown })?.token;
      } catch {
        given = undefined;
      }
      if (typeof given !== "string" || !tokenMatches(given, config.token)) {
        failed(ip);
        return json({ error: "That link is not the current one. Ask the computer running Loom Scribe for the link again." }, 401);
      }
      failures.delete(ip);
      const device = note(req, url, ip);
      const https = url.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
      const cookie = `${COOKIE}=${encodeURIComponent(config.token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${COOKIE_DAYS * 86400}${https ? "; Secure" : ""}`;
      const headers = new Headers({ "set-cookie": cookie });
      if (device) headers.append("set-cookie", device);
      ofRequest.delete(req);
      return Response.json({ ok: true }, { status: 200, headers });
    }
    if (path === "/api/remote" || path.startsWith("/api/remote/")) {
      return json({ error: "Remote access is managed on the computer running Loom Scribe, not from here." }, 403);
    }
    if (!path.startsWith("/api/") && !path.startsWith("/v1/")) return undefined;
    if (locked(ip)) return json({ error: "Too many wrong links from this address. Try again in a quarter of an hour." }, 429);
    const given = credentialOf(req);
    if (!tokenMatches(given, config.token)) {
      if (given) failed(ip);
      return signIn();
    }
    note(req, url, ip);
    return undefined;
  }

  return {
    check,
    devices: (): Device[] => [...seen.values()].sort((a, b) => b.lastSeen.localeCompare(a.lastSeen)),
    device: (id: string) => seen.get(id),
    /** The device a let-in request came from. */
    deviceOf: (req: Request) => ofRequest.get(req)?.id,
    /** The cookie that names a device new to this computer, to set on the answer to its request. */
    cookieFor: (req: Request) => ofRequest.get(req)?.cookie,
    forget: () => (seen.clear(), unconfirmed.clear()),
  };
}
