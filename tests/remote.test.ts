import { describe, expect, test } from "bun:test";
import { createApp, type RemoteListener } from "../src/server/app.ts";
import { openDb } from "../src/server/db.ts";
import { cleanBase, credentialOf, kindOf, pairUrl, qrSvg, qrTerminal, tokenMatches } from "../src/server/remote.ts";
import { ScriptedProvider } from "./helpers.ts";

/** A remote listener that only remembers what it was told. */
function fakeListener(failWith?: string) {
  const calls: string[] = [];
  let port: number | undefined;
  const listener: RemoteListener = {
    start(p) {
      calls.push(`start ${p}`);
      if (failWith) return failWith;
      port = p;
      return undefined;
    },
    stop() {
      if (port !== undefined) calls.push("stop");
      port = undefined;
    },
    listening: () => port,
  };
  return { listener, calls };
}

function setup(options: { listener?: RemoteListener } = {}) {
  const db = openDb(":memory:");
  const fake = fakeListener();
  const app = createApp({ db, provider: new ScriptedProvider(), remote: options.listener ?? fake.listener, localPort: 4747 });
  const local = (method: string, path: string, body?: unknown) =>
    app(
      new Request(`http://localhost:4747${path}`, {
        method,
        headers: { host: "localhost:4747", "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  const remote = (method: string, path: string, init: { body?: unknown; headers?: Record<string, string>; ip?: string } = {}) =>
    app(
      new Request(`http://192.168.1.20:4748${path}`, {
        method,
        headers: { host: "192.168.1.20:4748", "content-type": "application/json", ...init.headers },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      }),
      { remote: true, ip: init.ip ?? "192.168.1.50" },
    );
  const turnOn = async () => (await (await local("PUT", "/api/remote", { enabled: true, base: "http://192.168.1.20:4748" })).json()) as any;
  const tokenOf = (view: any) => String(view.url).split("#")[1]!;
  return { db, app, local, remote, turnOn, tokenOf, calls: fake.calls };
}

describe("remote access", () => {
  test("is off to begin with, and a remote device is turned away from everything but the page", async () => {
    const t = setup();
    const view = (await (await t.local("GET", "/api/remote")).json()) as any;
    expect(view.enabled).toBe(false);
    expect(view.url).toBeNull();
    expect(view.port).toBe(4748);
    expect(t.calls).toEqual([]);
    expect((await t.remote("GET", "/api/worlds")).status).toBe(403);
    expect((await t.remote("GET", "/")).status).toBe(403);
  });

  test("turning it on opens the listener on the next port and makes a link with the token after the #", async () => {
    const t = setup();
    const view = await t.turnOn();
    expect(view.enabled).toBe(true);
    expect(view.listening).toBe(true);
    expect(t.calls).toEqual(["start 4748"]);
    expect(view.url).toMatch(/^http:\/\/192\.168\.1\.20:4748\/pair#[\w-]{32}$/);
    // Turning it off closes it again.
    await t.local("PUT", "/api/remote", { enabled: false });
    expect(t.calls).toEqual(["start 4748", "stop"]);
    expect((await (await t.local("GET", "/api/remote")).json() as any).url).toBeNull();
  });

  test("a device signs in with the link's token and is let in from then on by its cookie", async () => {
    const t = setup();
    const token = t.tokenOf(await t.turnOn());
    const before = await t.remote("GET", "/api/worlds");
    expect(before.status).toBe(401);
    expect(((await before.json()) as any).signIn).toBe(true);
    const paired = await t.remote("POST", "/api/remote/pair", { body: { token } });
    expect(paired.status).toBe(200);
    const cookie = paired.headers.get("set-cookie")!;
    expect(cookie).toContain(`loom_remote=${token}`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).not.toContain("Secure");
    const after = await t.remote("GET", "/api/worlds", { headers: { cookie: `other=1; loom_remote=${token}` } });
    expect(after.status).toBe(200);
    // The page needs no token: it holds no story.
    expect((await t.remote("GET", "/")).status).not.toBe(401);
    // The device is listed for the computer's owner to see.
    const view = (await (await t.local("GET", "/api/remote")).json()) as any;
    expect(view.devices.map((d: any) => d.ip)).toEqual(["192.168.1.50"]);
  });

  test("the cookie is marked secure behind an https tunnel", async () => {
    const t = setup();
    const token = t.tokenOf(await t.turnOn());
    const paired = await t.remote("POST", "/api/remote/pair", { body: { token }, headers: { "x-forwarded-proto": "https" } });
    expect(paired.headers.get("set-cookie")).toContain("; Secure");
  });

  test("another program may use the token as a bearer key, for the OpenAI-style endpoint", async () => {
    const t = setup();
    const token = t.tokenOf(await t.turnOn());
    expect((await t.remote("GET", "/v1/models")).status).toBe(401);
    expect((await t.remote("GET", "/v1/models", { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
  });

  test("a wrong link is refused, and an address that keeps trying is shut out for a while", async () => {
    const t = setup();
    const token = t.tokenOf(await t.turnOn());
    expect((await t.remote("POST", "/api/remote/pair", { body: { token: "nope" } })).status).toBe(401);
    expect((await t.remote("POST", "/api/remote/pair", { body: {} })).status).toBe(401);
    expect((await t.remote("GET", "/api/worlds", { headers: { cookie: "loom_remote=wrong" } })).status).toBe(401);
    for (let i = 0; i < 20; i++) await t.remote("POST", "/api/remote/pair", { body: { token: `guess${i}` }, ip: "10.0.0.9" });
    expect((await t.remote("POST", "/api/remote/pair", { body: { token }, ip: "10.0.0.9" })).status).toBe(429);
    // Another address is not held to it.
    expect((await t.remote("POST", "/api/remote/pair", { body: { token }, ip: "10.0.0.8" })).status).toBe(200);
  });

  test("a new link signs every device out", async () => {
    const t = setup();
    const old = t.tokenOf(await t.turnOn());
    const view = (await (await t.local("POST", "/api/remote/token")).json()) as any;
    const fresh = t.tokenOf(view);
    expect(fresh).not.toBe(old);
    expect(view.devices).toEqual([]);
    expect((await t.remote("GET", "/api/worlds", { headers: { cookie: `loom_remote=${old}` } })).status).toBe(401);
    expect((await t.remote("GET", "/api/worlds", { headers: { cookie: `loom_remote=${fresh}` } })).status).toBe(200);
    // Turning it off and on again keeps the link, so a phone already signed in stays so.
    await t.local("PUT", "/api/remote", { enabled: false });
    expect(t.tokenOf(await t.turnOn())).toBe(fresh);
  });

  test("a remote device cannot manage remote access, signed in or not", async () => {
    const t = setup();
    const token = t.tokenOf(await t.turnOn());
    const cookie = { cookie: `loom_remote=${token}` };
    expect((await t.remote("GET", "/api/remote", { headers: cookie })).status).toBe(403);
    expect((await t.remote("POST", "/api/remote/token", { headers: cookie })).status).toBe(403);
    expect((await t.remote("PUT", "/api/remote", { headers: cookie, body: { enabled: false } })).status).toBe(403);
    expect((await t.remote("GET", "/api/remote/qr", { headers: cookie })).status).toBe(403);
  });

  test("a page on another site cannot use a signed-in device", async () => {
    const t = setup();
    const token = t.tokenOf(await t.turnOn());
    const res = await t.remote("GET", "/api/worlds", { headers: { cookie: `loom_remote=${token}`, origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    const same = await t.remote("GET", "/api/worlds", { headers: { cookie: `loom_remote=${token}`, origin: "http://192.168.1.20:4748" } });
    expect(same.status).toBe(200);
  });

  test("this computer's own listener is unchanged: its checks stand and it needs no token", async () => {
    const t = setup();
    await t.turnOn();
    expect((await t.local("GET", "/api/worlds")).status).toBe(200);
    const fromLan = await t.app(new Request("http://192.168.1.20:4747/api/worlds", { headers: { host: "192.168.1.20:4747" } }));
    expect(fromLan.status).toBe(403);
  });

  test("the settings are checked", async () => {
    const t = setup();
    expect((await t.local("PUT", "/api/remote", { port: 4747 })).status).toBe(400);
    expect((await t.local("PUT", "/api/remote", { port: 80 })).status).toBe(400);
    expect((await t.local("PUT", "/api/remote", { base: "ftp://x" })).status).toBe(400);
    expect((await t.local("PUT", "/api/remote", { base: "https://box.example.ts.net/some/path" })).status).toBe(400);
    const view = (await (await t.local("PUT", "/api/remote", { enabled: true, port: 5000, base: "https://box.example.ts.net/" })).json()) as any;
    expect(view.url).toMatch(/^https:\/\/box\.example\.ts\.net\/pair#/);
    expect(t.calls).toEqual(["start 5000"]);
  });

  test("a listener that cannot open says why, and the app goes on", async () => {
    const failing = fakeListener("Could not listen on port 4748 for remote access: in use");
    const t = setup({ listener: failing.listener });
    const view = await t.turnOn();
    expect(view.listening).toBe(false);
    expect(view.error).toContain("in use");
    expect((await t.local("GET", "/api/worlds")).status).toBe(200);
  });

  test("remote access stays on across a restart", async () => {
    const db = openDb(":memory:");
    const first = fakeListener();
    const app = createApp({ db, provider: new ScriptedProvider(), remote: first.listener, localPort: 4747 });
    await app(new Request("http://localhost:4747/api/remote", { method: "PUT", headers: { host: "localhost:4747" }, body: JSON.stringify({ enabled: true }) }));
    const again = fakeListener();
    createApp({ db, provider: new ScriptedProvider(), remote: again.listener, localPort: 4747 });
    expect(again.calls).toEqual(["start 4748"]);
  });

  test("the QR code is served as a picture only while remote access is on", async () => {
    const t = setup();
    expect((await t.local("GET", "/api/remote/qr")).status).toBe(404);
    await t.turnOn();
    const res = await t.local("GET", "/api/remote/qr");
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    expect(await res.text()).toStartWith("<svg");
  });

  test("without a way to listen, as in a test or an embedding program, it cannot be turned on", async () => {
    const db = openDb(":memory:");
    const app = createApp({ db, provider: new ScriptedProvider() });
    const res = await app(new Request("http://localhost:4747/api/remote", { method: "PUT", headers: { host: "localhost:4747" }, body: JSON.stringify({ enabled: true }) }));
    expect(res.status).toBe(400);
  });
});

describe("remote access helpers", () => {
  test("addresses are sorted into kinds, and the useless ones left out", () => {
    expect(kindOf("192.168.1.20")).toBe("this network");
    expect(kindOf("10.4.0.2")).toBe("this network");
    expect(kindOf("172.20.1.1")).toBe("this network");
    expect(kindOf("172.32.1.1")).toBe("other");
    expect(kindOf("100.101.5.6")).toBe("Tailscale");
    expect(kindOf("127.0.0.1")).toBeUndefined();
    expect(kindOf("169.254.3.3")).toBeUndefined();
    expect(kindOf("fe80::1")).toBeUndefined();
  });

  test("tokens are compared whole", () => {
    expect(tokenMatches("abc", "abc")).toBe(true);
    expect(tokenMatches("abd", "abc")).toBe(false);
    expect(tokenMatches("ab", "abc")).toBe(false);
    expect(tokenMatches(undefined, "abc")).toBe(false);
    expect(tokenMatches("", "")).toBe(false);
  });

  test("a bearer header wins over the cookie", () => {
    const req = new Request("http://x/", { headers: { authorization: "Bearer one", cookie: "loom_remote=two" } });
    expect(credentialOf(req)).toBe("one");
    expect(credentialOf(new Request("http://x/", { headers: { cookie: "a=1; loom_remote=two" } }))).toBe("two");
  });

  test("an address typed in is kept to its start", () => {
    expect(cleanBase(" https://box.example.ts.net/ ")).toBe("https://box.example.ts.net");
    expect(cleanBase("http://192.168.1.20:4748")).toBe("http://192.168.1.20:4748");
    expect(cleanBase("")).toBe("");
    expect(() => cleanBase("box.example")).toThrow();
    expect(pairUrl("http://a:1/", "tok")).toBe("http://a:1/pair#tok");
  });

  test("the code is drawn as a square picture and as terminal lines two rows each", () => {
    const url = "http://192.168.100.200:4748/pair#AbCdEfGhIjKlMnOpQrStUvWxYz012345";
    const svg = qrSvg(url);
    const size = Number(/viewBox="0 0 (\d+) \1"/.exec(svg)?.[1]);
    expect(size).toBeGreaterThan(29);
    const lines = qrTerminal(url).split("\n");
    expect(lines).toHaveLength(Math.ceil(size / 2));
    // Read back, the terminal drawing is the same code as the picture, module for module.
    const fromSvg = new Set([...svg.matchAll(/M(\d+) (\d+)h1/g)].map((m) => `${m[2]},${m[1]}`));
    const fromTerminal = new Set<string>();
    lines.forEach((line, i) =>
      [...line.matchAll(/\x1b\[(\d+);(\d+)m\u2580/g)].forEach((m, c) => {
        if (m[1] === "30") fromTerminal.add(`${i * 2},${c}`);
        if (m[2] === "40") fromTerminal.add(`${i * 2 + 1},${c}`);
      }),
    );
    expect(fromTerminal).toEqual(fromSvg);
    // Every line is the same width, the code's width, and ends by resetting the colours.
    for (const line of lines) {
      expect(line.match(/\u2580/g)).toHaveLength(size);
      expect(line.endsWith("\x1b[0m")).toBe(true);
    }
  });
});
