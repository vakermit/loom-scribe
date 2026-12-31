import { describe, expect, test } from "bun:test";
import { createApp, type RemoteListener } from "../src/server/app.ts";
import { openDb } from "../src/server/db.ts";
import { deviceLabel } from "../src/server/remote.ts";
import { Shelf } from "../src/server/shelf.ts";
import { memoryStore } from "../src/server/vault.ts";
import { ScriptedProvider } from "./helpers.ts";

const PASSWORD = "lantern harbour midnight";
/** These set up and lock the shelf themselves, which the run with every world private does for every test. */
const ON_THEIR_OWN = !!process.env.LOOM_TEST_ALL_PRIVATE;
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

/** This computer with one private world, unlocked in one tab, and remote access on. */
async function setup() {
  const db = openDb(":memory:");
  let port: number | undefined;
  const listener: RemoteListener = {
    start(p) {
      port = p;
      return undefined;
    },
    stop() {
      port = undefined;
    },
    listening: () => port,
  };
  const shelf = new Shelf(db, memoryStore(), { kdf: { N: 2 ** 14, r: 8, p: 1 } });
  const app = createApp({ db, provider: new ScriptedProvider(), remote: listener, localPort: 4747, shelf });
  const tab = { unlock: "" };
  const local = (method: string, path: string, body?: unknown) =>
    app(
      new Request(`http://localhost:4747${path}`, {
        method,
        headers: { host: "localhost:4747", "content-type": "application/json", ...(tab.unlock ? { "x-loom-unlock": tab.unlock } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  const json = async (method: string, path: string, body?: unknown) => {
    const res = await local(method, path, body);
    const data = (await res.json()) as any;
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${data.error}`);
    return data;
  };
  /** A device on the network, which keeps the cookies it is given, as a browser does. */
  const device = (ip: string, options: { proto?: string; agent?: string } = {}) => {
    const jar = new Map<string, string>();
    const call = async (method: string, path: string, body?: unknown) => {
      const host = "192.168.1.20:4748";
      const res = await app(
        new Request(`${options.proto ?? "http"}://${host}${path}`, {
          method,
          headers: {
            host,
            "content-type": "application/json",
            "user-agent": options.agent ?? IPHONE,
            ...(options.proto === "https" ? { "x-forwarded-proto": "https" } : {}),
            cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
        { remote: true, ip },
      );
      for (const c of res.headers.getSetCookie()) {
        const pair = c.split(";")[0]!;
        jar.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1));
      }
      return res;
    };
    const pair = (token: string) => call("POST", "/api/remote/pair", { token });
    return { call, pair, jar };
  };
  await json("PUT", "/api/settings", { chatModel: "test-model" });
  const world = await json("POST", "/api/worlds", { sample: true });
  const worldId = world.world.id as string;
  tab.unlock = (await json("POST", "/api/shelf/setup", { password: PASSWORD })).token;
  await json("POST", `/api/worlds/${worldId}/private`, {});
  const remote = await json("PUT", "/api/remote", { enabled: true, base: "http://192.168.1.20:4748" });
  const link = String(remote.url).split("#")[1]!;
  const devices = async () => (await json("GET", "/api/remote")).devices as any[];
  const share = (id: string, body: Record<string, unknown>) => local("POST", `/api/remote/devices/${id}/share`, body);
  return { app, local, json, device, worldId, link, shelf, tab, devices, share };
}

describe.skipIf(ON_THEIR_OWN)("sharing private worlds with a device", () => {
  test("a private world stays shut to a phone until this computer shares its unlock with that phone", async () => {
    const t = await setup();
    const phone = t.device("192.168.1.50");
    expect((await phone.pair(t.link)).status).toBe(200);
    expect(phone.jar.get("loom_device")).toMatch(/^[\w-]{22}$/);

    const shut = await phone.call("GET", `/api/worlds/${t.worldId}`);
    expect(shut.status).toBe(423);
    const why = (await shut.json()) as any;
    expect(why.locked).toBe(true);
    expect(why.error).toContain("share the unlock with this device");
    // The phone is told it is remote, so it asks for a share and never for the password.
    const before = (await (await phone.call("GET", "/api/shelf")).json()) as any;
    expect([before.remote, before.unlocked]).toEqual([true, false]);
    expect((await phone.call("GET", "/api/worlds")).ok).toBe(true);
    expect(((await (await phone.call("GET", "/api/worlds")).json()) as any[]).some((w) => w.id === t.worldId)).toBe(false);

    const [seen] = await t.devices();
    expect(seen).toMatchObject({ ip: "192.168.1.50", label: "iPhone, Safari", encrypted: false, shared: false });
    // Over plain Wi-Fi the share waits for the tick that says so.
    const unticked = await t.share(seen.id, { share: true });
    expect(unticked.status).toBe(409);
    expect(((await unticked.json()) as any).error).toContain("not encrypted");
    expect((await t.share(seen.id, { share: true, acceptPlain: true })).status).toBe(200);
    expect((await t.devices())[0].shared).toBe(true);

    const open = await phone.call("GET", `/api/worlds/${t.worldId}`);
    expect(open.status).toBe(200);
    expect(((await open.json()) as any).world.id).toBe(t.worldId);
    expect(((await (await phone.call("GET", "/api/shelf")).json()) as any).unlocked).toBe(true);
    expect(((await (await phone.call("GET", "/api/worlds")).json()) as any[]).some((w) => w.id === t.worldId)).toBe(true);

    // Another device signed in with the same link is not let in by this one's share.
    const other = t.device("192.168.1.51");
    await other.pair(t.link);
    expect((await other.call("GET", `/api/worlds/${t.worldId}`)).status).toBe(423);

    expect((await t.share(seen.id, { share: false })).status).toBe(200);
    expect((await phone.call("GET", `/api/worlds/${t.worldId}`)).status).toBe(423);
  });

  test("sharing is asked for from an unlocked tab here, and every lock, a new link or turning remote access off ends it", async () => {
    const t = await setup();
    const phone = t.device("192.168.1.50");
    await phone.pair(t.link);
    await phone.call("GET", "/api/worlds");
    const id = (await t.devices())[0].id as string;

    // A tab here that has not unlocked cannot share, even while another tab has.
    const kept = t.tab.unlock;
    t.tab.unlock = "";
    expect((await t.share(id, { share: true, acceptPlain: true })).status).toBe(423);
    t.tab.unlock = kept;
    expect((await t.share("never-seen-device-0000000", { share: true, acceptPlain: true })).status).toBe(404);

    // The phone's own Lock ends the share for everyone, this computer too.
    await t.share(id, { share: true, acceptPlain: true });
    expect((await phone.call("POST", "/api/shelf/lock")).status).toBe(200);
    expect(t.shelf.unlocked).toBe(false);
    t.tab.unlock = (await t.json("POST", "/api/shelf/unlock", { password: PASSWORD })).token;
    expect((await t.devices())[0].shared).toBe(false);
    expect((await phone.call("GET", `/api/worlds/${t.worldId}`)).status).toBe(423);

    // A lock here ends it.
    await t.share(id, { share: true, acceptPlain: true });
    await t.json("POST", "/api/shelf/lock");
    t.tab.unlock = (await t.json("POST", "/api/shelf/unlock", { password: PASSWORD })).token;
    expect((await phone.call("GET", `/api/worlds/${t.worldId}`)).status).toBe(423);

    // Turning remote access off ends it, and so does a new link.
    await t.share(id, { share: true, acceptPlain: true });
    await t.json("PUT", "/api/remote", { enabled: false });
    const on = await t.json("PUT", "/api/remote", { enabled: true });
    expect(on.devices.every((d: any) => !d.shared)).toBe(true);
    await phone.call("GET", "/api/worlds");
    await t.share(id, { share: true, acceptPlain: true });
    const fresh = await t.json("POST", "/api/remote/token");
    await phone.pair(String(fresh.url).split("#")[1]!);
    expect((await phone.call("GET", `/api/worlds/${t.worldId}`)).status).toBe(423);
  });

  test("a shared phone still cannot unlock, set the password, or change or copy a private world", async () => {
    const t = await setup();
    const phone = t.device("192.168.1.50");
    await phone.pair(t.link);
    await phone.call("GET", "/api/worlds");
    await t.share((await t.devices())[0].id, { share: true, acceptPlain: true });
    for (const [method, path, body] of [
      ["POST", "/api/shelf/unlock", { password: PASSWORD }],
      ["POST", "/api/shelf/setup", { password: PASSWORD }],
      ["POST", "/api/shelf/password", { password: "another long passphrase" }],
      ["DELETE", `/api/worlds/${t.worldId}/private`, undefined],
      ["POST", `/api/worlds/${t.worldId}/export-sealed`, { password: PASSWORD }],
      ["GET", `/api/worlds/${t.worldId}/private/old-backups`, undefined],
      ["POST", "/api/privacy/allow", {}],
      ["POST", "/api/privacy/lmstudio-logging-off", {}],
      ["POST", "/api/privacy/lmstudio-logs-delete", {}],
    ] as const) {
      const res = await phone.call(method, path, body);
      expect([path, res.status]).toEqual([path, 403]);
      expect(((await res.json()) as any).error).toContain("done on the computer");
    }
    // A plain export of it is refused, from the phone as from here.
    expect((await phone.call("GET", `/api/worlds/${t.worldId}/export`)).status).toBe(409);
    expect(t.shelf.isPrivate(t.worldId)).toBe(true);
  });

  test("a device over https or Tailscale is shared with at once; one signed in before devices had names gets one", async () => {
    const t = await setup();
    const tailscale = t.device("100.101.2.3", { agent: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36" });
    await tailscale.pair(t.link);
    const tunnel = t.device("127.0.0.1", { proto: "https" });
    await tunnel.pair(t.link);
    const list = await t.devices();
    expect(list.map((d) => [d.label, d.encrypted]).sort()).toEqual([
      ["Android, Chrome", true],
      ["iPhone, Safari", true],
    ]);
    for (const d of list) expect((await t.share(d.id, { share: true })).status).toBe(200);
    expect((await tailscale.call("GET", `/api/worlds/${t.worldId}`)).status).toBe(200);

    // Signed in with only the old cookie: its next answer names it.
    const old = t.device("192.168.1.60");
    old.jar.set("loom_remote", t.link);
    const res = await old.call("GET", "/api/worlds");
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie().some((c) => c.startsWith("loom_device=") && c.includes("HttpOnly") && c.includes("SameSite=Strict"))).toBe(true);
    expect((await t.devices()).some((d) => d.ip === "192.168.1.60")).toBe(true);
  });

  test("what a device says of itself names it in the list", () => {
    expect(deviceLabel(IPHONE)).toBe("iPhone, Safari");
    expect(deviceLabel("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1")).toBe("iPad, Chrome");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0")).toBe("Windows, Edge");
    expect(deviceLabel("Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0")).toBe("Linux, Firefox");
    expect(deviceLabel("")).toBe("A device");
  });
});
