import { existsSync } from "node:fs";
import { join, normalize, resolve, sep } from "node:path";
import type { AdventureDraft, AppSettings, Change, SessionBundle, TurnEvent, WorldBundle } from "../shared/types.ts";
import { exportWorld, importWorld } from "./bundle.ts";
import { parseCard } from "./cards.ts";
import { cardFile } from "./cardout.ts";
import { importChat, parseChat } from "./stchat.ts";
import { exportTemplate, worldFromTemplate } from "./share.ts";
import { parseLorebook } from "./lorebook.ts";
import { deletePortrait, getPortrait, imageType, portraitStamps, setPortrait } from "./portraits.ts";
import { KEEP, backupDir, backupIfDue, listBackups, makeBackup, backupsHolding, deleteBackups } from "./backup.ts";
import { suggestMoves } from "./suggest.ts";
import { cleanDirection, continueTurn, deleteLastMessage, editMessage, readLastAgain, regenerateTurn, runTurn, showOpening, showVersion } from "./chat.ts";
import { branchCheckpoint, branchWorld, deleteCheckpoint, listCheckpoints, loadCheckpoint, saveCheckpoint } from "./checkpoints.ts";
import type { Asset } from "../embedded.ts";
import { openDb, type DB } from "./db.ts";
import { getEvent, listEvents, loadEntities, recordEvents, transitionEvent } from "./events.ts";
import { timeline } from "./timeline.ts";
import { exportSession, importSession, overview, removeSession, resetSession, resetWorld, sessionStory } from "./manage.ts";
import { createProvider, listProviders } from "./providers/index.ts";
import type { Provider } from "./providers/types.ts";
import { proxyChat, proxyComplete } from "./proxy.ts";
import { searchWorld } from "./search.ts";
import { SAMPLE_WORLD } from "./sample.ts";
import { transcriptMessages, addPiece, deleteDraft, editPiece, fillPiece, getDraft, listDrafts, newDraft, planOutline, readSketch, saveDraft, usedSources, weaveSpecs, writeOpening, type BuildDeps } from "./builder.ts";
import { seedChanges } from "./seed.ts";
import { fandomHost, lookUp, type Fetch } from "./lookup.ts";
import { checkImage, readScreenshot } from "./screens.ts";
import { loadModel, modelGuide, unloadModel, type LmsLike } from "./models.ts";
import { Measurer, getMeasured } from "./measure.ts";
import { deleteLmLogs, lmStudioHome, privacyChecks, privacyFacts, turnOffLmLogging } from "./privacy.ts";
import type { Gpu } from "./gpu.ts";
import { isLocalUrl } from "../launcher.ts";
import { setWorldModels, setCustomTypes,
  type ProviderConfig,
  addMessage,
  createSession,
  createWorld,
  BIN_DAYS,
  deleteWorld,
  emptyOldBin,
  listBin,
  purgeWorld,
  restoreWorld,
  getProviderConfig,
  getSession,
  getWorld,
  listMessages,
  listSessions,
  listWorlds,
  renameSession,
  setNotes,
  setPins,
  MAX_PINS,
  setProviderConfig,
  setSummary,
  updateWorld,
  setOpenings,
} from "./store.ts";
import { CLOCK_SEED, MAX_CUSTOM_TYPES, TEMPLATES, TIMES_OF_DAY, customType, getTemplate, templateOf } from "./templates.ts";
import { draftUpgrade, gapsOf } from "./upgrade.ts";
import { baseOf, cleanBase, createRemoteGuard, getRemote, lanAddresses, newToken, pairUrl, qrSvg, remotePort, setRemote, type RemoteConfig } from "./remote.ts";
import { HttpError, newId, norm } from "./util.ts";
import { LOCKED, routedDb, Shelf } from "./shelf.ts";
import { redactLogs } from "./routed.ts";
import { Gate, GATE_STATUS, gated } from "./gate.ts";
import { isSealedFile, openBundle, sealBundle } from "./loomx.ts";
import { folderStore, memoryStore } from "./vault.ts";

export const VERSION = "0.10.0";

/** A name made safe for a download's file name: plain letters and digits only, since a header cannot carry anything else. */
const fileSlug = (s: string) => norm(s).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

export interface AppOptions {
  db: DB;
  /** Built web UI. Omitted in development, where Vite serves it. */
  staticDir?: string;
  /** The built UI held in memory, for the single-file program. Used in place of staticDir. */
  assets?: Record<string, Asset>;
  /** Replaces the configured model server, for tests. */
  provider?: Provider;
  /** The folder the database file is in. With it the app keeps daily copies under `backups`; without it (tests) none are made. */
  dataDir?: string;
  /** Opens and closes the second, network-wide listener for remote access. Without it remote access cannot be turned on. */
  remote?: RemoteListener;
  /** The port this machine's own listener is on. The remote one defaults to the next. */
  localPort?: number;
  /** How the builder's lookups reach Wikipedia and Fandom. Tests give a pretend one. */
  fetch?: Fetch;
  /** LM Studio's command line, to list models on disk and load them. Without it the Models page can only list and choose. */
  lms?: LmsLike;
  /** Reads the card's graphics memory. Asked once. Without it, only a size set in Settings is known. */
  gpu?: () => Promise<Gpu | undefined>;
  /** Runs Measure it. Tests give one with a pretend benchmark. */
  measurer?: Measurer;
  /** The home folder LM Studio's settings are read from. Tests give a pretend one. */
  home?: string;
  /** Whether LM Studio runs, before its settings are changed. Tests give a pretend one. */
  lmStudioRunning?: (dir: string) => Promise<boolean>;
  /** Private worlds. Made from dataDir when not given: sealed files under `private`, or in memory without a data folder. */
  shelf?: Shelf;
  /**
   * For the test run with every world private (LOOM_TEST_ALL_PRIVATE): each world is made private before the next
   * request, and every request counts as unlocked. The server never sets it.
   */
  everyWorldPrivate?: boolean;
}

/** The second listener, for remote devices: every network interface, its own port. */
export interface RemoteListener {
  /** Listens on this port, or says why it could not. */
  start(port: number): string | undefined;
  stop(): void;
  /** The port it is listening on, if it is. */
  listening(): number | undefined;
}

/** Where a request came in. Requests on this machine's own listener are the default. */
export interface RequestFrom {
  remote?: boolean;
  /** The other end's address, for a remote request. */
  ip?: string;
}

/** Requests in a private world that send its story to the model. */
/** What a remote device is told of a private world the computer has not shared with it. */
const REMOTE_LOCKED = "This world is private. To open it here, unlock your private worlds on the computer running Loom Scribe, then share the unlock with this device on its Remote access page.";
/** What a remote device may not do even while it is shared with: set or change the password, unlock, or change or copy a private world. */
const LOCAL_ONLY = /^\/api\/(shelf\/(setup|unlock|password)|privacy\/(allow|lmstudio-logs-delete|lmstudio-logging-off)|worlds\/[\w-]+\/(private(\/old-backups)?|export-sealed)|worlds\/import-sealed)$/;
const MODEL_ROUTE = /^\/api\/(sessions\/[\w-]+\/(turn|continue|opening|read|regenerate|suggest)|builder\/[\w-]+\/(opening|outline|read|weave|pieces\/[\w-]+\/fill)|worlds\/[\w-]+\/upgrade)$/;

/**
 * The same response, with `release` called once its body has been sent or given up, and `tick` at each piece: a turn's
 * stream holds its private world open, and counts as use, until it ends.
 */
function holding(res: Response, release: () => void, tick: () => void): Response {
  if (!res.body) {
    release();
    return res;
  }
  const reader = res.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await reader.read();
        if (next.done) {
          release();
          controller.close();
        } else {
          tick();
          controller.enqueue(next.value);
        }
      } catch (err) {
        release();
        controller.error(err);
      }
    },
    cancel(reason) {
      release();
      return reader.cancel(reason);
    },
  });
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

/** Requests that came in on the remote listener. */
const fromRemote = new WeakMap<Request, boolean>();

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Only this machine may talk to the API: blocks other sites' scripts and DNS-rebinding tricks from reaching private stories. */
function assertLocal(req: Request): void {
  const host = (req.headers.get("host") ?? "").replace(/:\d+$/, "");
  if (!LOCAL_HOSTS.has(host)) throw new HttpError(403, "Loom Scribe only answers on localhost");
  const origin = req.headers.get("origin");
  if (origin && !LOCAL_HOSTS.has(new URL(origin).hostname)) {
    throw new HttpError(403, "Cross-site requests are not allowed");
  }
}

function sse(req: Request, run: (signal: AbortSignal) => AsyncGenerator<TurnEvent>): Response {
  const encoder = new TextEncoder();
  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort());
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      // Local models can take a long time before the first token; the comment line keeps the connection from idling out.
      const beat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": keep-alive\n\n"));
        } catch {
          clearInterval(beat);
        }
      }, 5000);
      try {
        for await (const event of run(abort.signal)) {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
          } catch {
            // The browser has gone. The turn is told to stop and left to finish, so that what was written is still saved.
            abort.abort();
          }
        }
      } catch (err) {
        if (!abort.signal.aborted) {
          const message = err instanceof Error ? err.message : String(err);
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "error", message } satisfies TurnEvent)}\n\n`));
        }
      } finally {
        clearInterval(beat);
        try {
          controller.close();
        } catch {
          // already closed by the client
        }
      }
    },
    cancel() {
      abort.abort();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
}

const optionalName = (v: unknown) => (typeof v === "string" ? v : undefined);

export function createApp(options: AppOptions): (req: Request, from?: RequestFrom) => Promise<Response> {
  const mainDb = options.db;
  const shelf = options.shelf ?? new Shelf(mainDb, options.dataDir ? folderStore(join(options.dataDir, "private")) : memoryStore());
  // Reads and writes go to the database of the private world a request is about, or else to the main one.
  const db = routedDb(mainDb, () => shelf.scope.getStore()?.db);
  redactLogs(() => shelf.current() !== undefined);
  /** The unlock this browser tab was given: a header, or for a picture or a download, part of the address. */
  const unlockOf = (req: Request, url: URL) => req.headers.get("x-loom-unlock") ?? (req.method === "GET" ? url.searchParams.get("u") : null);
  /** The devices this computer shares its unlock with, by device id. Every lock ends every share. */
  const shared = new Set<string>();
  shelf.onLock(() => shared.clear());
  /** A tab on this computer has its own unlock; a remote device is let in only while the computer shares it. */
  const hasUnlocked = (req: Request, url: URL) => {
    if (options.everyWorldPrivate) return shelf.unlocked;
    if (!fromRemote.get(req)) return shelf.checkToken(unlockOf(req, url));
    const device = guard.deviceOf(req);
    return device !== undefined && shared.has(device) && shelf.inUse();
  };
  const needUnlocked = (req: Request, url: URL) => {
    if (!hasUnlocked(req, url)) throw new HttpError(423, "Unlock your private worlds first.");
  };
  /** The world a request is about, when its address names it or something in it. */
  const worldOfRequest = async (req: Request, url: URL): Promise<string | undefined> => {
    const path = url.pathname;
    const owner = (sql: string, arg: string | number): string | undefined => {
      const row = mainDb.query<{ w: string | null }, [string | number]>(sql).get(arg);
      if (row) return row.w ?? undefined;
      if (!shelf.hasPrivate()) return undefined;
      // Not in the main database: it may be in a private world, which only an unlocked tab may look in.
      if (!hasUnlocked(req, url)) throw new HttpError(423, fromRemote.get(req) ? REMOTE_LOCKED : LOCKED);
      return shelf.ownerIn(sql, arg);
    };
    let m: RegExpExecArray | null;
    if ((m = /^\/api\/worlds\/([\w-]+)(?:\/|$)/.exec(path))) return m[1] === "import" || m[1] === "from-template" ? undefined : m[1];
    if ((m = /^\/api\/sessions\/([\w-]+)(?:\/|$)/.exec(path))) return owner("SELECT world_id AS w FROM sessions WHERE id = ?", m[1]!);
    if ((m = /^\/api\/messages\/([\w-]+)$/.exec(path))) return owner("SELECT s.world_id AS w FROM messages m JOIN sessions s ON s.id = m.session_id WHERE m.id = ?", m[1]!);
    if ((m = /^\/api\/events\/(\d+)\//.exec(path))) return owner("SELECT world_id AS w FROM events WHERE id = ?", Number(m[1]));
    if ((m = /^\/api\/checkpoints\/([\w-]+)(?:\/|$)/.exec(path))) return owner("SELECT world_id AS w FROM checkpoints WHERE id = ?", m[1]!);
    if ((m = /^\/api\/builder\/([\w-]+)(?:\/|$)/.exec(path))) return owner("SELECT world_id AS w FROM drafts WHERE id = ?", m[1]!);
    if (path === "/api/builder" && req.method === "POST") {
      const b = (await req.clone().json().catch(() => null)) as { worldId?: unknown } | null;
      return typeof b?.worldId === "string" ? b.worldId : undefined;
    }
    if (path.startsWith("/v1/")) {
      const wanted = req.headers.get("x-loom-world") ?? getProviderConfig(mainDb).proxyWorldId;
      if (wanted && shelf.isPrivate(wanted)) throw new HttpError(423, "The proxy does not serve private worlds: their story would leave Loom Scribe with every request.");
    }
    return undefined;
  };
  /** A world made inside a private world (a branch) goes into a private file of its own; then its view. */
  const madeHere = (worldId: string) => {
    const here = shelf.current();
    if (!here) return worldView(worldId);
    shelf.adopt(here, worldId);
    return shelf.within(worldId, () => worldView(worldId));
  };
  const guard = createRemoteGuard(db);
  const localPort = options.localPort ?? 4747;
  let remoteError: string | undefined;
  // Remote access stays as it was left: on at the last start, on again now.
  const openRemote = () => {
    const config = getRemote(db);
    if (!options.remote) return;
    options.remote.stop();
    remoteError = config.enabled && config.token ? options.remote.start(remotePort(config, localPort)) : undefined;
  };
  openRemote();
  const remoteView = () => {
    const config = getRemote(db);
    const addresses = lanAddresses();
    const base = baseOf(config, localPort, addresses);
    return {
      enabled: config.enabled,
      port: remotePort(config, localPort),
      listening: options.remote?.listening() !== undefined,
      available: options.remote !== undefined,
      error: remoteError,
      addresses: addresses.map((a) => ({ ...a, base: `http://${a.address}:${remotePort(config, localPort)}` })),
      customBase: config.base,
      base: base ?? null,
      url: config.enabled && config.token && base ? pairUrl(base, config.token) : null,
      devices: guard.devices().map((d) => ({ ...d, shared: shared.has(d.id) })),
      /** Whether this computer's private worlds are unlocked, so that they can be shared. */
      shelfUnlocked: shelf.unlocked,
    };
  };
  const staticDir = options.staticDir && existsSync(options.staticDir) ? resolve(options.staticDir) : undefined;
  const { dataDir } = options;
  // What has waited in the bin past its time goes when the app starts, and hourly below.
  emptyOldBin(db);
  if (dataDir) {
    // A copy when the app starts if the newest is over a day old, and a look every hour while it runs. A failure here
    // must never keep the app from starting.
    const copy = () => {
      try {
        backupIfDue(db, dataDir);
        emptyOldBin(db);
      } catch (err) {
        console.error("[loom-scribe] the automatic backup failed:", err);
      }
    };
    copy();
    setInterval(copy, 60 * 60 * 1000).unref();
  }

  let detected: Promise<Gpu | undefined> | undefined;
  const gpuOf = async (config: ProviderConfig) => {
    if (config.gpuMemoryGb > 0) return { name: "Set in Settings", memoryGb: config.gpuMemoryGb, source: "set" as const };
    detected ??= options.gpu ? options.gpu().catch(() => undefined) : Promise.resolve(undefined);
    const gpu = await detected;
    return gpu ? { ...gpu, source: "detected" as const } : null;
  };
  const measurer = options.measurer ?? new Measurer();
  /** Loom Scribe loads models itself only from LM Studio on this computer. */
  const lmsFor = (config: ProviderConfig) => (options.lms && config.provider === "lmstudio" && isLocalUrl(config.baseUrl) ? options.lms : undefined);

  const deps = () => {
    const config = getProviderConfig(db);
    const server = options.provider ?? createProvider(config.provider, config);
    // Inside a private world, nothing reaches the model server past the gate.
    const provider = shelf.current() ? gated(server, () => gate.check()) : server;
    return { db, config, provider };
  };
  const factsNow = () => {
    const config = getProviderConfig(mainDb);
    const lms = config.provider === "lmstudio" ? options.lms : undefined;
    return privacyFacts({ provider: config.provider, baseUrl: config.baseUrl, linkStatus: lms?.linkStatus ? () => lms.linkStatus!() : undefined, home: options.home });
  };
  const gate = new Gate(factsNow);
  shelf.onLock(() => {
    const sent = gate.sent;
    gate.reset();
    // The model server keeps what it was sent in memory while the model stays loaded: unload the chosen models.
    const config = getProviderConfig(mainDb);
    const lms = lmsFor(config);
    if (!sent || !lms) return;
    const chosen = new Set([config.chatModel, config.extractModel, config.embedModel].filter(Boolean));
    void (async () => {
      for (const m of await lms.loaded()) if (chosen.has(m.key)) await lms.unload(m.key);
    })().catch(() => undefined);
  });

  const settings = (config: ProviderConfig): AppSettings & { proxyWorldId: string; providers: ReturnType<typeof listProviders> } => ({
    provider: config.provider,
    baseUrl: config.baseUrl,
    hasApiKey: config.apiKey !== "",
    chatModel: config.chatModel,
    extractModel: config.extractModel,
    embedModel: config.embedModel,
    readLimit: config.readLimit,
    lookup: config.lookup,
    visionModel: config.visionModel,
    gpuMemoryGb: config.gpuMemoryGb,
    proxyWorldId: config.proxyWorldId,
    providers: listProviders(),
  });

  const worldView = (id: string) => {
    const world = getWorld(db, id);
    return {
      world,
      template: templateOf(world),
      entities: [...loadEntities(db, id).values()],
      pending: listEvents(db, { worldId: id, status: "pending" }),
      sessions: listSessions(db, id),
      /** Which entities have a picture, each with a short hash that changes when the picture does. */
      portraits: portraitStamps(db, id),
      /** For a private world: what it is called while locked, and whether it is listed then. */
      privacy: shelf.cover(id),
    };
  };

  const openGaps = (worldId: string) => {
    const world = getWorld(db, worldId);
    const waiting = new Set(listEvents(db, { worldId, status: "pending" }).filter((e) => e.source === "draft").map((e) => `${e.change.entityId}:${e.change.field}`));
    return gapsOf(world, templateOf(world), loadEntities(db, worldId), waiting);
  };

  /** What the builder needs for one draft: the model, the kind of world, and what the world already holds. */
  const builder = (draft: AdventureDraft, signal?: AbortSignal): BuildDeps => {
    const { config, provider } = deps();
    if (!config.chatModel) throw new HttpError(400, "Choose a chat model in Settings first: the builder writes with it.");
    const world = draft.worldId ? getWorld(db, draft.worldId) : undefined;
    return { provider, model: config.chatModel, template: world ? templateOf(world) : getTemplate(draft.templateId), world, entities: world ? [...loadEntities(db, world.id).values()] : [], signal };
  };
  const draftTemplate = (draft: AdventureDraft) => (draft.worldId ? templateOf(getWorld(db, draft.worldId)) : getTemplate(draft.templateId));
  const draftEntities = (draft: AdventureDraft) => (draft.worldId ? [...loadEntities(db, draft.worldId).values()] : []);

  type Ctx = { req: Request; url: URL; p: string[]; body: () => Promise<any> };
  const routes: [string, RegExp, (c: Ctx) => unknown][] = [
    // The process id lets `loom-scribe stop` be sure that what answers on the port is the server it started.
    ["GET", /^\/api\/health$/, () => ({ ok: true, version: VERSION, pid: process.pid })],
    ["GET", /^\/api\/settings$/, () => settings(getProviderConfig(db))],
    // Remote access. These answer only on this machine: a remote device is turned away before it gets here.
    ["GET", /^\/api\/remote$/, () => remoteView()],
    [
      "PUT",
      /^\/api\/remote$/,
      async ({ body }) => {
        const b = await body();
        const patch: Partial<RemoteConfig> = {};
        if (b.port !== undefined) {
          const port = Number(b.port);
          if (!Number.isInteger(port) || (port !== 0 && (port < 1024 || port > 65535))) throw new HttpError(400, "The port must be a whole number from 1024 to 65535");
          if (port === localPort) throw new HttpError(400, `Port ${localPort} is this computer's own; choose another for remote access`);
          patch.port = port;
        }
        if (typeof b.base === "string") patch.base = cleanBase(b.base);
        // An address of this machine's chosen from the list follows the port when it changes.
        if (patch.port !== undefined && patch.base === undefined) {
          const base = getRemote(db).base;
          const host = base ? new URL(base).hostname : "";
          if (base.startsWith("http://") && lanAddresses().some((a) => a.address === host)) patch.base = `http://${host}:${patch.port || localPort + 1}`;
        }
        if (typeof b.enabled === "boolean") {
          if (b.enabled && !options.remote) throw new HttpError(400, "Remote access needs the app started with loom-scribe start or serve");
          patch.enabled = b.enabled;
          if (b.enabled && !getRemote(db).token) patch.token = newToken();
        }
        setRemote(db, patch);
        if (patch.enabled === false) shared.clear();
        if (patch.enabled !== undefined || patch.port !== undefined) openRemote();
        return remoteView();
      },
    ],
    [
      // Shares this computer's unlock with one signed-in device, or stops. Asked for from an unlocked tab here.
      "POST",
      /^\/api\/remote\/devices\/([\w-]+)\/share$/,
      async ({ req, url, p, body }) => {
        const b = await body();
        const id = p[0]!;
        if (b.share !== true) {
          shared.delete(id);
          return remoteView();
        }
        needUnlocked(req, url);
        const device = guard.device(id);
        if (!device) throw new HttpError(404, "That device has not been seen since Loom Scribe started. Open Loom Scribe on it first.");
        if (!device.encrypted && b.acceptPlain !== true)
          throw new HttpError(409, "This device reaches the computer over plain Wi-Fi, which is not encrypted: anyone else on the network who watches its traffic could read the story. Tick that you accept this to share anyway.");
        shared.add(id);
        return remoteView();
      },
    ],
    [
      "POST",
      /^\/api\/remote\/token$/,
      () => {
        // A new link, and every device signed in with the old one is out.
        setRemote(db, { token: newToken() });
        guard.forget();
        shared.clear();
        return remoteView();
      },
    ],
    [
      "GET",
      /^\/api\/remote\/qr$/,
      () => {
        const url = remoteView().url;
        if (!url) throw new HttpError(404, "Remote access is off");
        return new Response(qrSvg(url), { headers: { "content-type": "image/svg+xml", "cache-control": "no-store" } });
      },
    ],
    [
      "PUT",
      /^\/api\/settings$/,
      async ({ body }) => {
        const b = await body();
        const patch: Partial<ProviderConfig> = {};
        for (const k of ["provider", "baseUrl", "apiKey", "chatModel", "extractModel", "embedModel", "proxyWorldId", "visionModel"] as const) {
          if (typeof b[k] === "string") patch[k] = b[k].trim();
        }
        if (typeof b.readLimit === "number" && Number.isFinite(b.readLimit)) patch.readLimit = Math.min(3600, Math.max(0, Math.round(b.readLimit)));
        if (typeof b.lookup === "boolean") patch.lookup = b.lookup;
        if (typeof b.gpuMemoryGb === "number" && Number.isFinite(b.gpuMemoryGb)) patch.gpuMemoryGb = Math.min(1024, Math.max(0, Math.round(b.gpuMemoryGb * 10) / 10));
        if (patch.provider) createProvider(patch.provider, { baseUrl: "", apiKey: "" });
        return settings(setProviderConfig(db, patch));
      },
    ],
    ["GET", /^\/api\/models$/, async () => ({ models: await deps().provider.listModels() })],
    [
      "GET",
      /^\/api\/models\/guide$/,
      async () => {
        const { config, provider } = deps();
        const lms = lmsFor(config);
        return { ...(await modelGuide({ provider, lms, gpu: await gpuOf(config), measured: getMeasured(db) })), canLoad: !!lms };
      },
    ],
    ["GET", /^\/api\/models\/measure$/, () => ({ job: measurer.job })],
    [
      "GET",
      /^\/api\/privacy$/,
      async () => {
        const { config } = deps();
        const lms = config.provider === "lmstudio" ? options.lms : undefined;
        const facts = await privacyFacts({ provider: config.provider, baseUrl: config.baseUrl, linkStatus: lms?.linkStatus ? () => lms.linkStatus!() : undefined, home: options.home });
        return { checks: privacyChecks(facts), canTurnOff: facts.lmStudio?.logging.found === true, gate: { reasons: await gate.reasons(), allowed: gate.allowedNow } };
      },
    ],
    [
      "POST",
      /^\/api\/privacy\/lmstudio-logs-delete$/,
      async () => {
        try {
          const gone = await deleteLmLogs(lmStudioHome(options.home), options.lmStudioRunning);
          return { deleted: gone };
        } catch (err) {
          const status = (err as { status?: number }).status;
          throw status ? new HttpError(status, (err as Error).message) : err;
        }
      },
    ],
    [
      "POST",
      /^\/api\/privacy\/lmstudio-logging-off$/,
      async () => {
        try {
          await turnOffLmLogging(lmStudioHome(options.home), options.lmStudioRunning);
        } catch (err) {
          const status = (err as { status?: number }).status;
          throw status ? new HttpError(status, (err as Error).message) : err;
        }
        const { config } = deps();
        return { checks: privacyChecks(await privacyFacts({ provider: config.provider, baseUrl: config.baseUrl, home: options.home })), canTurnOff: true };
      },
    ],
    [
      "POST",
      /^\/api\/models\/measure$/,
      async ({ body }) => {
        const { config, provider } = deps();
        const b = await body();
        const minutes = typeof b.trialMinutes === "number" && Number.isFinite(b.trialMinutes) ? Math.min(120, Math.max(0, b.trialMinutes)) : undefined;
        return { job: measurer.start({ db, provider, lms: lmsFor(config), model: typeof b.id === "string" ? b.id : "", trialMinutes: minutes }) };
      },
    ],
    ["DELETE", /^\/api\/models\/measure$/, () => ({ job: measurer.stop() })],
    [
      "POST",
      /^\/api\/models\/(load|unload)$/,
      async ({ p, body }) => {
        const { config, provider } = deps();
        const lms = lmsFor(config);
        if (!lms) throw new HttpError(400, "Loom Scribe loads models only from LM Studio on this computer, with its command line installed. Load it in your model server instead.");
        const b = await body();
        if (p[0] === "load") await loadModel(lms, b);
        else await unloadModel(lms, b.id);
        return { ...(await modelGuide({ provider, lms, gpu: await gpuOf(config), measured: getMeasured(db) })), canLoad: true };
      },
    ],
    ["GET", /^\/api\/backups$/, () => ({ backups: dataDir ? listBackups(dataDir) : [], folder: dataDir ? backupDir(dataDir) : "", keep: KEEP })],
    [
      "POST",
      /^\/api\/backups$/,
      () => {
        if (!dataDir) throw new HttpError(400, "This server keeps no backups");
        makeBackup(db, dataDir, "manual");
        return { backups: listBackups(dataDir), folder: backupDir(dataDir), keep: KEEP };
      },
    ],
    ["GET", /^\/api\/templates$/, () => Object.values(TEMPLATES)],

    // The adventure builder. A draft touches no world until it is woven in.
    // A chat read from a screenshot, by the model chosen for pictures. The picture is not kept.
    [
      "POST",
      /^\/api\/screens\/read$/,
      async ({ req, body }) => {
        const { config, provider } = deps();
        if (!config.visionModel) throw new HttpError(400, "Choose a model that reads images first.");
        const image = checkImage((await body()).image);
        return { lines: await readScreenshot({ provider, model: config.visionModel, signal: req.signal }, image) };
      },
    ],
    ["GET", /^\/api\/builder$/, () => listDrafts(db)],
    [
      "POST",
      /^\/api\/builder$/,
      async ({ req, body }) => {
        const b = await body();
        const world = typeof b.worldId === "string" && b.worldId ? getWorld(db, b.worldId) : undefined;
        const templateId = world ? world.templateId : typeof b.templateId === "string" && TEMPLATES[b.templateId] ? b.templateId : "full-rpg";
        const draft = newDraft({ sketch: String(b.sketch ?? ""), templateId, world, transcript: b.transcript, player: b.player });
        // Kept before the model is asked, so a failed reading loses nothing the author wrote.
        saveDraft(db, draft);
        return saveDraft(db, await readSketch(builder(draft, req.signal), draft));
      },
    ],
    ["GET", /^\/api\/builder\/([\w-]+)$/, ({ p }) => getDraft(db, p[0]!)],
    [
      "PUT",
      /^\/api\/builder\/([\w-]+)$/,
      async ({ p, body }) => {
        const b = await body();
        const draft = getDraft(db, p[0]!);
        const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : undefined);
        const next: AdventureDraft = { ...draft };
        const sketch = text(b.sketch, 4000);
        if (sketch) next.sketch = sketch;
        for (const [k, max] of [["name", 80], ["premise", 1500], ["truth", 1500], ["opening", 6000]] as const) {
          const v = text(b[k], max);
          if (v !== undefined) next[k] = v;
        }
        if (typeof b.player === "string" && b.player.trim()) next.player = b.player.trim().slice(0, 80);
        if (typeof b.timeOfDay === "string" && TIMES_OF_DAY.includes(b.timeOfDay)) next.timeOfDay = b.timeOfDay;
        if (typeof b.veil === "boolean") next.veil = b.veil;
        // Ticking and unticking the pages looked up.
        if (b.sources && typeof b.sources === "object") next.sources = (draft.sources ?? []).map((s) => (typeof b.sources[s.id] === "boolean" ? { ...s, use: b.sources[s.id] } : s));
        if (typeof b.fandom === "string") next.fandom = b.fandom.trim() ? (fandomHost(b.fandom) ?? draft.fandom) : "";
        if (!draft.worldId && typeof b.templateId === "string" && TEMPLATES[b.templateId] && draft.stage !== "workbench") next.templateId = b.templateId;
        if (Array.isArray(b.facts)) next.facts = b.facts.map((f: any) => ({ text: String(f?.text ?? "").trim().slice(0, 300), quote: String(f?.quote ?? "").slice(0, 300) })).filter((f: { text: string }) => f.text).slice(0, 30);
        if (b.answers && typeof b.answers === "object") next.questions = draft.questions.map((q) => (typeof b.answers[q.id] === "string" ? { ...q, answer: b.answers[q.id].trim().slice(0, 600) } : q));
        return saveDraft(db, next);
      },
    ],
    ["DELETE", /^\/api\/builder\/([\w-]+)$/, ({ p }) => (deleteDraft(db, p[0]!), listDrafts(db))],
    [
      "POST",
      /^\/api\/builder\/([\w-]+)\/lookup$/,
      async ({ req, p, body }) => {
        if (!getProviderConfig(db).lookup) throw new HttpError(400, "Looking things up online is off. Turn it on in Settings, under Adventure builder.");
        const b = await body();
        const d = getDraft(db, p[0]!);
        const terms = Array.isArray(b.terms) ? b.terms.filter((t: unknown): t is string => typeof t === "string") : [];
        const fandom = typeof b.fandom === "string" ? b.fandom : (d.fandom ?? "");
        const found = await lookUp({ terms, fandom, fetch: options.fetch, signal: req.signal });
        // Pages already there keep their ticks; new ones join them.
        const latest = getDraft(db, d.id);
        const had = latest.sources ?? [];
        const fresh = found.sources.filter((s) => !had.some((h) => h.url === s.url));
        return saveDraft(db, { ...latest, fandom: fandom.trim() ? (fandomHost(fandom) ?? "") : "", sources: [...had, ...fresh], lookupNotes: found.notes });
      },
    ],
    ["DELETE", /^\/api\/builder\/([\w-]+)\/sources$/, ({ p }) => { const d = getDraft(db, p[0]!); return saveDraft(db, { ...d, sources: (d.sources ?? []).filter((s) => s.use), lookupNotes: [] }); }],
    ["POST", /^\/api\/builder\/([\w-]+)\/read$/, async ({ req, p }) => { const d = getDraft(db, p[0]!); return saveDraft(db, await readSketch(builder(d, req.signal), d)); }],
    [
      "POST",
      /^\/api\/builder\/([\w-]+)\/outline$/,
      async ({ req, p, body }) => {
        const d = getDraft(db, p[0]!);
        return saveDraft(db, await planOutline(builder(d, req.signal), d, String((await body()).instruction ?? "")));
      },
    ],
    ["POST", /^\/api\/builder\/([\w-]+)\/pieces$/, async ({ p, body }) => { const d = getDraft(db, p[0]!); return saveDraft(db, addPiece(draftTemplate(d), d, await body(), { entities: draftEntities(d) })); }],
    ["PUT", /^\/api\/builder\/([\w-]+)\/pieces\/([\w-]+)$/, async ({ p, body }) => { const d = getDraft(db, p[0]!); return saveDraft(db, editPiece(draftTemplate(d), d, p[1]!, await body())); }],
    [
      "DELETE",
      /^\/api\/builder\/([\w-]+)\/pieces\/([\w-]+)$/,
      ({ p }) => {
        const d = getDraft(db, p[0]!);
        return saveDraft(db, { ...d, pieces: d.pieces.filter((x) => x.key !== p[1]) });
      },
    ],
    [
      "POST",
      /^\/api\/builder\/([\w-]+)\/pieces\/([\w-]+)\/fill$/,
      async ({ req, p, body }) => {
        const d = getDraft(db, p[0]!);
        const instruction = String((await body()).instruction ?? "");
        const filled = await fillPiece(builder(d, req.signal), d, p[1]!, instruction);
        // Saved against the draft as it is now, so an edit made to another entry while this one was written is kept.
        const latest = getDraft(db, d.id);
        const done = filled.pieces.find((x) => x.key === p[1])!;
        return saveDraft(db, { ...latest, pieces: latest.pieces.map((x) => (x.key === done.key ? { ...done, name: x.name, role: x.role, include: x.include } : x)) });
      },
    ],
    [
      "POST",
      /^\/api\/builder\/([\w-]+)\/opening$/,
      async ({ req, p, body }) => {
        const d = getDraft(db, p[0]!);
        const written = await writeOpening(builder(d, req.signal), d, String((await body()).instruction ?? ""));
        return saveDraft(db, { ...getDraft(db, d.id), opening: written.opening });
      },
    ],
    [
      "POST",
      /^\/api\/builder\/([\w-]+)\/weave$/,
      ({ p }) => {
        const draft = getDraft(db, p[0]!);
        if (draft.stage !== "workbench") throw new HttpError(400, "Plan the adventure before weaving it in");
        return db.transaction(() => {
          let world = draft.worldId ? getWorld(db, draft.worldId) : createWorld(db, { name: draft.name || "New world", templateId: draft.templateId, premise: draft.premise });
          const template = templateOf(world);
          const entities = loadEntities(db, world.id);
          const { specs, notes } = weaveSpecs(template, draft, [...entities.values()]);
          if (!draft.worldId) specs.push({ type: "clock", name: "Now", data: { day: "Day 1", ...(draft.timeOfDay ? { time_of_day: draft.timeOfDay } : {}) } });
          const changes = seedChanges(template, specs, entities);
          recordEvents(db, world.id, template, changes.map((change) => ({ change, source: "seed" as const })));
          if (!world.playerId && draft.player) {
            const all = loadEntities(db, world.id);
            const mine = [...all.values()].find((e) => e.type === "character" && norm(e.name) === norm(draft.player));
            if (mine) world = updateWorld(db, world.id, { playerId: mine.id });
          }
          if (draft.opening.trim() && !draft.transcript?.length) world = setOpenings(db, world.id, [...world.settings.openings, { from: draft.name || "Adventure builder", text: draft.opening.trim() }]);
          const session = createSession(db, world.id, draft.worldId ? draft.name : undefined);
          // An imported chat is the session's story so far; otherwise the opening starts it.
          if (draft.transcript?.length) for (const m of transcriptMessages(draft.transcript, draft.player)) addMessage(db, session.id, m.role, m.content);
          else if (draft.opening.trim()) addMessage(db, session.id, "assistant", draft.opening.trim());
          // The pages it was built from are credited where the author will find them, as their licence asks.
          const used = usedSources(draft);
          if (used.length) setNotes(db, session.id, `Built with help from these pages (CC BY-SA):\n${used.map((s) => `- ${s.title}, ${s.site}: ${s.url}`).join("\n")}`);
          deleteDraft(db, draft.id);
          return { ...worldView(world.id), sessionId: session.id, notes };
        })();
      },
    ],

    ["GET", /^\/api\/worlds$/, ({ req, url }) => [...listWorlds(db), ...(hasUnlocked(req, url) ? shelf.openWorlds() : [])]],
    [
      "GET",
      /^\/api\/overview$/,
      ({ req, url }) => [
        ...overview(db),
        ...(hasUnlocked(req, url) ? shelf.openDbs().flatMap(({ id }) => shelf.within(id, () => overview(db).map((o) => ({ ...o, world: { ...o.world, private: true } })))) : []),
      ],
    ],
    // Private worlds: the shelf password, unlocking for this tab, locking, and moving a world in or out.
    [
      "GET",
      /^\/api\/shelf$/,
      ({ req, url }) => {
        const mine = hasUnlocked(req, url);
        return { ...shelf.status(mine), allowed: mine ? gate.allowedNow : [], remote: fromRemote.get(req) === true };
      },
    ],
    [
      // Lets a private world's story through the gate until the next lock, for the reasons that stand now.
      "POST",
      /^\/api\/privacy\/allow$/,
      async ({ req, url }) => {
        needUnlocked(req, url);
        return { allowed: await gate.allow() };
      },
    ],
    ["POST", /^\/api\/shelf\/setup$/, async ({ body }) => shelf.setUpShelf(String((await body()).password ?? ""))],
    [
      "POST",
      /^\/api\/shelf\/unlock$/,
      async ({ req, body }) => {
        const b = await body();
        return { token: await shelf.unlock({ password: typeof b.password === "string" ? b.password : undefined, recoveryKey: typeof b.recoveryKey === "string" ? b.recoveryKey : undefined }) };
      },
    ],
    [
      "POST",
      /^\/api\/shelf\/lock$/,
      async () => {
        await shelf.lock();
        return { ok: true };
      },
    ],
    [
      "POST",
      /^\/api\/shelf\/password$/,
      async ({ req, url, body }) => {
        needUnlocked(req, url);
        await shelf.changePassword(String((await body()).password ?? ""));
        return { ok: true };
      },
    ],
    [
      "POST",
      /^\/api\/worlds\/([\w-]+)\/private$/,
      async ({ req, url, p, body }) => {
        needUnlocked(req, url);
        const b = await body();
        shelf.makePrivate(p[0]!, { label: typeof b.label === "string" ? b.label : undefined, hidden: b.hidden === true });
        return shelf.within(p[0]!, () => worldView(p[0]!));
      },
    ],
    [
      // The backups made before the world was private, which still hold it in plain form.
      "GET",
      /^\/api\/worlds\/([\w-]+)\/private\/old-backups$/,
      ({ p }) => ({ backups: dataDir ? backupsHolding(dataDir, p[0]!).map((b) => b.name) : [] }),
    ],
    [
      "DELETE",
      /^\/api\/worlds\/([\w-]+)\/private\/old-backups$/,
      ({ p }) => {
        if (!dataDir) return { backups: [] };
        deleteBackups(dataDir, backupsHolding(dataDir, p[0]!).map((b) => b.name));
        return { backups: [] };
      },
    ],
    [
      // A world as a sealed file, under a password chosen for the file.
      "POST",
      /^\/api\/worlds\/([\w-]+)\/export-sealed$/,
      async ({ p, body }) => {
        const bytes = await sealBundle(exportWorld(db, getWorld(db, p[0]!).id, true), String((await body()).password ?? ""));
        const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
        return new Response(new Blob([new Uint8Array(bytes)]), { headers: { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="loom-world-${day}.loomx"`, "Cache-Control": "no-store" } });
      },
    ],
    [
      // The request body is the sealed file itself; its password comes in a header. It becomes a private world.
      "POST",
      /^\/api\/worlds\/import-sealed$/,
      async ({ req, url }) => {
        needUnlocked(req, url);
        const bytes = new Uint8Array(await req.arrayBuffer());
        if (!isSealedFile(bytes)) throw new HttpError(400, "That is not a sealed Loom Scribe world.");
        const bundle = await openBundle(bytes, req.headers.get("x-loom-file-password") ?? "");
        const mem = openDb(":memory:");
        const world = importWorld(mem, bundle);
        shelf.takeIn(mem, world.id);
        return shelf.within(world.id, () => worldView(world.id));
      },
    ],
    [
      "PATCH",
      /^\/api\/worlds\/([\w-]+)\/private$/,
      async ({ p, body }) => {
        const b = await body();
        shelf.setCover(p[0]!, { label: typeof b.label === "string" ? b.label : undefined, hidden: typeof b.hidden === "boolean" ? b.hidden : undefined });
        return worldView(p[0]!);
      },
    ],
    [
      "DELETE",
      /^\/api\/worlds\/([\w-]+)\/private$/,
      ({ p }) => {
        shelf.makePlain(p[0]!);
        return shelf.outside(() => worldView(p[0]!));
      },
    ],
    [
      "GET",
      /^\/api\/worlds\/([\w-]+)\/search$/,
      ({ url, p }) => {
        const world = getWorld(db, p[0]!);
        return searchWorld(db, world, templateOf(world), (url.searchParams.get("q") ?? "").slice(0, 200));
      },
    ],
    ["POST", /^\/api\/worlds\/([\w-]+)\/reset$/, ({ p }) => worldView(resetWorld(db, p[0]!).id)],
    [
      "POST",
      /^\/api\/worlds$/,
      async ({ body }) => {
        const b = await body();
        if (b.sample) {
          const template = getTemplate(SAMPLE_WORLD.templateId);
          const world = createWorld(db, SAMPLE_WORLD);
          const changes = seedChanges(template, SAMPLE_WORLD.entities);
          recordEvents(db, world.id, template, changes.map((change) => ({ change, source: "seed" as const })));
          const player = changes.find((c) => c.name === SAMPLE_WORLD.player);
          updateWorld(db, world.id, { playerId: player?.entityId ?? null });
          setOpenings(db, world.id, [{ from: SAMPLE_WORLD.name, text: SAMPLE_WORLD.opening }]);
          const session = createSession(db, world.id);
          if (b.opening) addMessage(db, session.id, "assistant", SAMPLE_WORLD.opening);
          return worldView(world.id);
        }
        const world = createWorld(db, { name: b.name, templateId: b.templateId, premise: b.premise, style: b.style });
        const template = templateOf(world);
        recordEvents(db, world.id, template, seedChanges(template, [CLOCK_SEED]).map((change) => ({ change, source: "seed" as const })));
        createSession(db, world.id);
        return worldView(world.id);
      },
    ],
    [
      // A new, empty world set up as a template file says: its kinds of entry, writing style and settings.
      "POST",
      /^\/api\/worlds\/from-template$/,
      async ({ body }) => {
        const b = await body();
        const world = worldFromTemplate(db, b.template, typeof b.name === "string" ? b.name : undefined);
        const template = templateOf(world);
        recordEvents(db, world.id, template, seedChanges(template, [CLOCK_SEED]).map((change) => ({ change, source: "seed" as const })));
        createSession(db, world.id);
        return worldView(world.id);
      },
    ],
    [
      // A world's setup without its story, as a file to share.
      "GET",
      /^\/api\/worlds\/([\w-]+)\/template$/,
      ({ p }) => {
        const file = exportTemplate(getWorld(db, p[0]!));
        return new Response(JSON.stringify(file, null, 2), {
          headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="${fileSlug(file.name) || "world"}.template.loomscribe.json"` },
        });
      },
    ],
    ["POST", /^\/api\/worlds\/import$/, async ({ body }) => worldView(importWorld(db, (await body()) as WorldBundle).id)],
    ["GET", /^\/api\/worlds\/([\w-]+)$/, ({ p }) => worldView(p[0]!)],
    [
      "PATCH",
      /^\/api\/worlds\/([\w-]+)$/,
      async ({ p, body }) => {
        const b = await body();
        updateWorld(db, p[0]!, { name: b.name, premise: b.premise, style: b.style, playerId: b.playerId, settings: b.settings });
        return worldView(p[0]!);
      },
    ],
    [
      "DELETE",
      /^\/api\/worlds\/([\w-]+)$/,
      ({ p, url }) => {
        // A private world has no bin: it goes for good, so no copy of it waits anywhere.
        if (shelf.current() === p[0]) shelf.remove(p[0]!);
        // Deleting puts a world in the bin. `?forever=1` removes it for good, from the bin or straight away.
        else if (url.searchParams.get("forever") === "1") purgeWorld(db, p[0]!);
        else deleteWorld(db, p[0]!);
        return { ok: true };
      },
    ],
    ["GET", /^\/api\/bin$/, () => ({ worlds: listBin(db), days: BIN_DAYS })],
    [
      "POST",
      /^\/api\/worlds\/([\w-]+)\/restore$/,
      ({ p }) => {
        restoreWorld(db, p[0]!);
        return worldView(p[0]!);
      },
    ],
    [
      "GET",
      /^\/api\/worlds\/([\w-]+)\/export$/,
      ({ p }) => {
        const bundle = exportWorld(db, p[0]!, true);
        const file = `${fileSlug(bundle.world.name) || "world"}.loomscribe.json`;
        return new Response(JSON.stringify(bundle, null, 2), {
          headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="${file}"` },
        });
      },
    ],
    [
      // Defines a type of the world's own, or with `id` replaces the definition of one it already has.
      "POST",
      /^\/api\/worlds\/([\w-]+)\/types$/,
      async ({ p, body }) => {
        const world = getWorld(db, p[0]!);
        const input = await body();
        const types = { ...world.settings.customTypes };
        const editing = typeof input.id === "string" ? input.id : "";
        const made = customType(input, world.templateId, { known: Object.keys(types), selfId: editing || undefined });
        if (editing && !types[editing]) throw new HttpError(404, "This world has no type of its own with that id");
        const sameName = Object.entries(types).find(([id, d]) => id !== editing && (id === made.id || d.label.toLowerCase() === made.def.label.toLowerCase()));
        if (sameName) throw new HttpError(409, `This world already has a type called "${sameName[1].label}".`);
        if (!editing && Object.keys(types).length >= MAX_CUSTOM_TYPES) throw new HttpError(400, `A world can have at most ${MAX_CUSTOM_TYPES} types of its own.`);
        // An edited type keeps its id, so the entries already made stay attached to it whatever it is renamed to.
        types[editing || made.id] = made.def;
        setCustomTypes(db, world.id, types);
        return worldView(world.id);
      },
    ],
    [
      "DELETE",
      /^\/api\/worlds\/([\w-]+)\/types\/([\w-]+)$/,
      ({ p }) => {
        const world = getWorld(db, p[0]!);
        const { [p[1]!]: gone, ...rest } = world.settings.customTypes;
        if (!gone) throw new HttpError(404, "This world has no type of its own with that id");
        const inUse = [...loadEntities(db, world.id).values()].filter((e) => e.type === p[1]).length;
        if (inUse > 0) throw new HttpError(409, `Delete the ${inUse} ${inUse === 1 ? gone.label.toLowerCase() : gone.plural.toLowerCase()} of this type first.`);
        // Another type's link to this one would be left pointing at nothing.
        for (const other of Object.values(rest)) {
          const link = Object.values(other.fields).find((f) => f.refType === p[1]);
          if (link) throw new HttpError(409, `The type "${other.label}" links to this one in its field "${link.label}". Remove that field first.`);
        }
        setCustomTypes(db, world.id, rest);
        return worldView(world.id);
      },
    ],
    [
      "POST",
      /^\/api\/worlds\/([\w-]+)\/changes$/,
      async ({ p, body }) => {
        const world = getWorld(db, p[0]!);
        const template = templateOf(world);
        const entities = loadEntities(db, world.id);
        const changes = ((await body()).changes ?? []) as Change[];
        for (const c of changes) {
          if (c.op === "create") {
            if (!c.type || !template.types[c.type]) throw new HttpError(400, "Unknown entity type");
            if (!c.name?.trim()) throw new HttpError(400, "A new entry needs a name");
            c.entityId = newId();
            c.name = c.name.trim();
          } else if (!entities.has(c.entityId)) throw new HttpError(404, "Entity not found");
        }
        const events = recordEvents(db, world.id, template, changes.map((change) => ({ change, source: "user" as const })));
        return { events, ...worldView(world.id) };
      },
    ],
    [
      // What the characters' sheets lack that the narrator leans on. Fields with a draft already waiting are left out.
      "GET",
      /^\/api\/worlds\/([\w-]+)\/upgrade$/,
      ({ p }) => ({ gaps: openGaps(p[0]!) }),
    ],
    [
      // Has the model draft what is missing. Every draft waits in Review: nothing is applied here.
      "POST",
      /^\/api\/worlds\/([\w-]+)\/upgrade$/,
      async ({ req, p }) => {
        const world = getWorld(db, p[0]!);
        const { provider, config } = deps();
        const model = config.extractModel || config.chatModel;
        if (!model) throw new HttpError(400, "Choose a chat model in Settings first");
        const gaps = openGaps(world.id);
        const replies = listSessions(db, world.id).flatMap((s) => listMessages(db, s.id).filter((m) => m.role === "assistant").map((m) => m.content));
        const template = templateOf(world);
        const { events, failed } = await draftUpgrade({ provider, model, world, template, entities: loadEntities(db, world.id), gaps, replies, signal: req.signal });
        recordEvents(db, world.id, template, events);
        return { drafted: events.length, failed, ...worldView(world.id) };
      },
    ],
    // The story's changes by its own days: see timeline.ts.
    ["GET", /^\/api\/worlds\/([\w-]+)\/timeline$/, ({ p }) => timeline(db, p[0]!, templateOf(getWorld(db, p[0]!)))],
    [
      "GET",
      /^\/api\/worlds\/([\w-]+)\/events$/,
      ({ p, url }) => listEvents(db, { worldId: p[0]!, limit: Number(url.searchParams.get("limit")) || 200 }),
    ],
    [
      "POST",
      /^\/api\/events\/(\d+)\/(undo|redo|accept|reject)$/,
      ({ p }) => {
        const ev = getEvent(db, Number(p[0]));
        const event = transitionEvent(db, templateOf(getWorld(db, ev.worldId)), ev.id, p[1]!);
        return { event, ...worldView(ev.worldId) };
      },
    ],

    ["GET", /^\/api\/worlds\/([\w-]+)\/checkpoints$/, ({ p }) => listCheckpoints(db, getWorld(db, p[0]!).id)],
    [
      "POST",
      /^\/api\/worlds\/([\w-]+)\/checkpoints$/,
      async ({ p, body }) => saveCheckpoint(db, getWorld(db, p[0]!).id, String((await body()).name ?? "")),
    ],
    ["POST", /^\/api\/checkpoints\/([\w-]+)\/load$/, ({ p }) => worldView(loadCheckpoint(db, p[0]!).id)],
    [
      "POST",
      /^\/api\/checkpoints\/([\w-]+)\/branch$/,
      async ({ p, body }) => madeHere(branchCheckpoint(db, p[0]!, optionalName((await body()).name)).id),
    ],
    [
      "POST",
      /^\/api\/worlds\/([\w-]+)\/branch$/,
      async ({ p, body }) => madeHere(branchWorld(db, getWorld(db, p[0]!).id, optionalName((await body()).name)).id),
    ],
    ["DELETE", /^\/api\/checkpoints\/([\w-]+)$/, ({ p }) => listCheckpoints(db, deleteCheckpoint(db, p[0]!))],
    [
      // The request body is the card file itself, JSON or PNG.
      "POST",
      /^\/api\/worlds\/([\w-]+)\/cards$/,
      async ({ req, p, url }) => {
        const world = getWorld(db, p[0]!);
        const template = templateOf(world);
        const entities = loadEntities(db, world.id);
        const player = world.playerId ? entities.get(world.playerId)?.name : undefined;
        const file = new Uint8Array(await req.arrayBuffer());
        const card = parseCard(file, { playerName: player });
        const taken = new Set([...entities.values()].map((e) => `${e.type}:${norm(e.name)}`));
        const fresh = card.entities.filter((e) => !taken.has(`${e.type}:${norm(e.name)}`));
        const notes = [...card.notes];
        if (fresh.length < card.entities.length) notes.unshift(`${card.entities.length - fresh.length} entries were skipped because the world already has entries with those names.`);
        const seeded = seedChanges(template, fresh, entities);
        recordEvents(db, world.id, template, seeded.map((change) => ({ change, source: "seed" as const })));
        // A PNG card is a picture of the character with the card written into it. The picture is kept, the writing is not.
        const made = seeded.find((c) => c.type === "character");
        if (made && imageType(file) === "image/png") {
          try {
            setPortrait(db, world.id, made.entityId, file);
          } catch (err) {
            notes.push(`The card's picture was not kept: ${err instanceof Error ? err.message : String(err)}`);
          }
        }

        if (card.scenario && !world.premise.trim()) updateWorld(db, world.id, { premise: card.scenario });
        else if (card.scenario) notes.push(`The card's scenario was not used because this world already has a premise: ${card.scenario}`);
        // The opening message is only placed in a session that has not started yet.
        const sessionId = url.searchParams.get("session");
        const greeted = Boolean(card.greeting && sessionId && getSession(db, sessionId).worldId === world.id && listMessages(db, sessionId).length === 0);
        if (greeted) addMessage(db, sessionId!, "assistant", card.greeting);
        // Every greeting is kept, the first one too, so that a later session can start from any of them.
        if (card.greetings.length > 0) setOpenings(db, world.id, [...world.settings.openings, ...card.greetings.map((text) => ({ from: card.name, text }))]);
        if (!world.playerId) notes.push("This world has no player character yet. Add a character for yourself and choose it under World details.");
        return { card: { name: card.name, greeted, notes }, ...worldView(world.id) };
      },
    ],

    [
      "GET",
      /^\/api\/worlds\/([\w-]+)\/portraits\/([\w-]+)$/,
      ({ p }) => {
        const found = getPortrait(db, getWorld(db, p[0]!).id, p[1]!);
        if (!found) throw new HttpError(404, "No picture");
        // The address carries the picture's hash, so a stored copy never goes stale.
        // A private world's pictures are not kept by the browser, whose cache is a plain folder on disk.
        const cache = shelf.current() ? "no-store" : "private, max-age=31536000, immutable";
        return new Response(new Blob([new Uint8Array(found.image)]), { headers: { "Content-Type": found.mime, "Cache-Control": cache, "X-Content-Type-Options": "nosniff" } });
      },
    ],
    [
      // The request body is the image file itself.
      "PUT",
      /^\/api\/worlds\/([\w-]+)\/portraits\/([\w-]+)$/,
      async ({ req, p }) => {
        const world = getWorld(db, p[0]!);
        if (!loadEntities(db, world.id).has(p[1]!)) throw new HttpError(404, "Entity not found");
        setPortrait(db, world.id, p[1]!, new Uint8Array(await req.arrayBuffer()));
        return worldView(world.id);
      },
    ],
    [
      "DELETE",
      /^\/api\/worlds\/([\w-]+)\/portraits\/([\w-]+)$/,
      ({ p }) => {
        deletePortrait(db, getWorld(db, p[0]!).id, p[1]!);
        return worldView(p[0]!);
      },
    ],
    [
      // The request body is the lorebook file itself.
      "POST",
      /^\/api\/worlds\/([\w-]+)\/lorebook$/,
      async ({ req, p }) => {
        const world = getWorld(db, p[0]!);
        const template = templateOf(world);
        const entities = loadEntities(db, world.id);
        const bytes = new Uint8Array(await req.arrayBuffer());
        if (bytes.length > 16 * 1024 * 1024) throw new HttpError(413, "That file is larger than 16 MB, which is more than a lorebook should be.");
        const book = parseLorebook(bytes, { playerName: world.playerId ? entities.get(world.playerId)?.name : undefined });
        const taken = new Set([...entities.values()].filter((e) => e.type === "lore").map((e) => norm(e.name)));
        const fresh = book.entities.filter((e) => !taken.has(norm(e.name)));
        const notes = [...book.notes];
        if (fresh.length < book.entities.length) notes.unshift(`${book.entities.length - fresh.length} entries were skipped because the world already has lore with those names.`);
        if (book.entities.length === 0) notes.unshift("Nothing in this file could be used as lore.");
        recordEvents(db, world.id, template, seedChanges(template, fresh, entities).map((change) => ({ change, source: "seed" as const })));
        return { lorebook: { name: book.name, added: fresh.length, notes }, ...worldView(world.id) };
      },
    ],
    [
      // The models a world is played with, set by the author: "keep these for this world". Playing sets them too.
      "PUT",
      /^\/api\/worlds\/([\w-]+)\/models$/,
      async ({ p, body }) => {
        const b = await body();
        const name = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 200) : "");
        return { world: setWorldModels(db, getWorld(db, p[0]!).id, { chat: name(b.chat), extract: name(b.extract) }) };
      },
    ],
    [
      // Starts an empty session from one of the world's openings.
      "POST",
      /^\/api\/sessions\/([\w-]+)\/opening$/,
      async ({ p, body }) => {
        const session = getSession(db, p[0]!);
        const opening = getWorld(db, session.worldId).settings.openings[Number((await body()).index)];
        if (!opening) throw new HttpError(400, "That opening is no longer there.");
        if (listMessages(db, session.id).length > 0) throw new HttpError(409, "This session has already started. An opening can only begin an empty one.");
        addMessage(db, session.id, "assistant", opening.text);
        return { session: getSession(db, session.id), messages: listMessages(db, session.id) };
      },
    ],
    [
      // A character as a card file other roleplay programs read. `?secrets=0` leaves out what the character hides.
      "GET",
      /^\/api\/worlds\/([\w-]+)\/entities\/([\w-]+)\/card$/,
      ({ p, url }) => {
        const world = getWorld(db, p[0]!);
        const entities = [...loadEntities(db, world.id).values()];
        const entity = entities.find((e) => e.id === p[1]);
        if (!entity) throw new HttpError(404, "That entry is no longer in this world.");
        const file = cardFile({ world, entity, entities, secrets: url.searchParams.get("secrets") !== "0", portrait: getPortrait(db, world.id, entity.id) });
        return new Response(new Blob([new Uint8Array(file.bytes)]), {
          headers: { "Content-Type": file.mime, "Content-Disposition": `attachment; filename="${file.filename}"`, "Cache-Control": "no-store" },
        });
      },
    ],
    [
      // Pins or unpins one entry: a pinned entry is shown to the narrator every turn.
      "PUT",
      /^\/api\/worlds\/([\w-]+)\/pins\/([\w-]+)$/,
      async ({ p, body }) => {
        const world = getWorld(db, p[0]!);
        const on = (await body()).pinned !== false;
        if (on && !loadEntities(db, world.id).has(p[1]!)) throw new HttpError(404, "That entry is no longer in this world.");
        const rest = world.settings.pinned.filter((id) => id !== p[1]);
        if (on && rest.length >= MAX_PINS) throw new HttpError(400, `A world can pin ${MAX_PINS} entries. Unpin one first.`);
        setPins(db, world.id, on ? [...rest, p[1]!] : rest);
        return worldView(world.id);
      },
    ],
    [
      "DELETE",
      /^\/api\/worlds\/([\w-]+)\/openings\/(\d+)$/,
      ({ p }) => {
        const world = getWorld(db, p[0]!);
        if (!world.settings.openings[Number(p[1])]) throw new HttpError(404, "That opening is no longer there.");
        setOpenings(db, world.id, world.settings.openings.filter((_, i) => i !== Number(p[1])));
        return worldView(world.id);
      },
    ],
    ["POST", /^\/api\/worlds\/([\w-]+)\/sessions$/, async ({ p, body }) => createSession(db, p[0]!, (await body()).title)],
    [
      // The request body is a SillyTavern chat file (.jsonl) as text. It becomes a new session.
      "POST",
      /^\/api\/worlds\/([\w-]+)\/sessions\/chat$/,
      async ({ req, p }) => {
        const world = getWorld(db, p[0]!);
        const player = world.playerId ? loadEntities(db, world.id).get(world.playerId)?.name : undefined;
        const chat = parseChat(await req.text(), { playerName: player });
        return { session: importChat(db, world.id, chat), notes: chat.notes };
      },
    ],
    ["POST", /^\/api\/worlds\/([\w-]+)\/sessions\/import$/, async ({ p, body }) => importSession(db, p[0]!, (await body()) as SessionBundle)],
    [
      "GET",
      /^\/api\/sessions\/([\w-]+)\/export$/,
      ({ p }) => {
        const bundle = exportSession(db, p[0]!);
        const file = `${fileSlug(bundle.world.name) || "world"}-${fileSlug(bundle.session.title) || "session"}.session.loomscribe.json`;
        return new Response(JSON.stringify(bundle, null, 2), {
          headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="${file}"` },
        });
      },
    ],
    [
      "GET",
      /^\/api\/sessions\/([\w-]+)\/story$/,
      ({ p }) => {
        const story = sessionStory(db, p[0]!);
        const file = `${fileSlug(story.world) || "world"}-${fileSlug(story.title) || "session"}.md`;
        return new Response(story.markdown, { headers: { "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": `attachment; filename="${file}"` } });
      },
    ],
    ["POST", /^\/api\/sessions\/([\w-]+)\/reset$/, ({ p }) => ({ session: resetSession(db, p[0]!), messages: listMessages(db, p[0]!) })],
    ["GET", /^\/api\/sessions\/([\w-]+)$/, ({ p }) => ({ session: getSession(db, p[0]!), messages: listMessages(db, p[0]!) })],
    [
      "PATCH",
      /^\/api\/sessions\/([\w-]+)$/,
      async ({ p, body }) => {
        const b = await body();
        getSession(db, p[0]!);
        if (typeof b.title === "string") renameSession(db, p[0]!, b.title);
        if (typeof b.notes === "string") setNotes(db, p[0]!, b.notes);
        // Clearing the summary also forgets what it covered, so those messages are sent in full again.
        if (typeof b.summary === "string") setSummary(db, p[0]!, b.summary.trim(), b.summary.trim() ? undefined : null);
        return getSession(db, p[0]!);
      },
    ],
    [
      "DELETE",
      /^\/api\/sessions\/([\w-]+)$/,
      ({ p }) => {
        removeSession(db, p[0]!);
        return { ok: true };
      },
    ],
    [
      "DELETE",
      /^\/api\/sessions\/([\w-]+)\/last$/,
      ({ p }) => {
        deleteLastMessage(db, p[0]!);
        return { session: getSession(db, p[0]!), messages: listMessages(db, p[0]!) };
      },
    ],
    [
      "PATCH",
      /^\/api\/messages\/([\w-]+)$/,
      async ({ req, p, body }) => {
        const sessionId = await editMessage(deps(), p[0]!, (await body()).content, req.signal);
        return { session: getSession(db, sessionId), messages: listMessages(db, sessionId) };
      },
    ],
    [
      // The opening as written, or as reworded for the world's voice.
      "POST",
      /^\/api\/sessions\/([\w-]+)\/opening\/version$/,
      async ({ p, body }) => {
        showOpening(db, p[0]!, Number((await body()).index));
        return { session: getSession(db, p[0]!), messages: listMessages(db, p[0]!) };
      },
    ],
    [
      "POST",
      /^\/api\/sessions\/([\w-]+)\/version$/,
      async ({ req, p, body }) => {
        await showVersion(deps(), p[0]!, Number((await body()).index), req.signal);
        return { session: getSession(db, p[0]!), messages: listMessages(db, p[0]!) };
      },
    ],
    [
      "POST",
      /^\/api\/sessions\/([\w-]+)\/read$/,
      async ({ req, p }) => {
        await readLastAgain(deps(), p[0]!, req.signal);
        return { session: getSession(db, p[0]!), messages: listMessages(db, p[0]!) };
      },
    ],
    [
      "POST",
      /^\/api\/sessions\/([\w-]+)\/turn$/,
      async ({ req, p, body }) => {
        const sent = await body();
        const text = String(sent.text ?? "");
        return sse(req, (signal) => runTurn(deps(), p[0]!, text, signal, { direction: cleanDirection(sent.direction), speaker: sent.speaker, roll: sent.roll }));
      },
    ],
    // Three ideas for the player's next move, from what the player has already read.
    ["POST", /^\/api\/sessions\/([\w-]+)\/suggest$/, async ({ req, p }) => ({ suggestions: await suggestMoves(deps(), p[0]!, req.signal) })],
    [
      "POST",
      /^\/api\/sessions\/([\w-]+)\/continue$/,
      async ({ req, p, body }) => {
        const sent = await body().catch(() => ({}) as Record<string, unknown>);
        return sse(req, (signal) => continueTurn(deps(), p[0]!, signal, { direction: cleanDirection(sent.direction), speaker: sent.speaker }));
      },
    ],
    [
      "POST",
      /^\/api\/sessions\/([\w-]+)\/regenerate$/,
      async ({ req, p, body }) => {
        const sent = await body().catch(() => ({}) as Record<string, unknown>);
        return sse(req, (signal) => regenerateTurn(deps(), p[0]!, signal, { direction: cleanDirection(sent.direction), speaker: sent.speaker }));
      },
    ],

    ["POST", /^\/v1\/chat\/completions$/, ({ req }) => proxyChat(req, deps())],
    ["POST", /^\/v1\/completions$/, ({ req }) => proxyComplete(req, deps())],
    ["GET", /^\/v1\/models$/, ({ req }) => deps().provider.forward("/models", { method: "GET", signal: req.signal })],
  ];

  async function serveStatic(pathname: string): Promise<Response> {
    const assets = options.assets;
    if (assets) {
      const rel = decodeURIComponent(pathname).replace(/^\/+/, "");
      // Anything that is not a file of the UI is a page of the UI, which index.html draws.
      const asset = assets[rel] ?? assets["index.html"];
      if (asset) return new Response(new Blob([new Uint8Array(asset.body)]), { headers: { "Content-Type": asset.type } });
    }
    if (!staticDir) return new Response("The web UI has not been built. Run: bun run build", { status: 404 });
    const rel = normalize(decodeURIComponent(pathname)).replace(/^[\\/]+/, "");
    const target = resolve(staticDir, rel);
    if (rel && target.startsWith(staticDir + sep)) {
      const file = Bun.file(target);
      if (await file.exists()) return new Response(file);
    }
    return new Response(Bun.file(join(staticDir, "index.html")));
  }

  const handle = async (req: Request, from: RequestFrom): Promise<Response> => {
    const url = new URL(req.url);
    let inPrivate: string | undefined;
    try {
      if (from.remote) {
        fromRemote.set(req, true);
        const answer = await guard.check(req, url, from.ip ?? "unknown");
        if (answer) return answer;
        // The password, and what changes or copies a private world, stay with the computer.
        if (LOCAL_ONLY.test(url.pathname)) throw new HttpError(403, "That is done on the computer running Loom Scribe, not from here.");
      } else assertLocal(req);
      const isApi = url.pathname.startsWith("/api/") || url.pathname.startsWith("/v1/");
      if (!isApi) return await serveStatic(url.pathname);
      if (options.everyWorldPrivate) {
        if (!shelf.setUp) await shelf.setUpShelf("every world private, for the test run");
        if (!shelf.unlocked) await shelf.unlock({ password: "every world private, for the test run" });
        for (const { id } of mainDb.query<{ id: string }, []>("SELECT id FROM worlds WHERE deleted_at IS NULL").all()) shelf.makePrivate(id);
      }
      const worldId = await worldOfRequest(req, url);
      if (worldId !== undefined && shelf.isPrivate(worldId)) {
        // The page must be Loom Scribe's own, port and all: another program on this computer is another site.
        const origin = req.headers.get("origin");
        if (origin && new URL(origin).host !== req.headers.get("host")) throw new HttpError(403, "Cross-site requests are not allowed");
        if (!hasUnlocked(req, url)) throw new HttpError(423, from.remote ? REMOTE_LOCKED : LOCKED);
        inPrivate = worldId;
        // A private world leaves only sealed.
        if (req.method === "GET" && /\/(export|template|card)$/.test(url.pathname))
          throw new HttpError(409, "A private world is not exported in plain form. Export it sealed, or make it not private first.");
      }
      for (const [method, pattern, handler] of routes) {
        const match = req.method === method ? pattern.exec(url.pathname) : null;
        if (!match) continue;
        const body = async () => {
          try {
            return (await req.json()) ?? {};
          } catch {
            throw new HttpError(400, "Request body must be JSON");
          }
        };
        const run = () => handler({ req, url, p: match.slice(1), body });
        if (!inPrivate) {
          const result = await run();
          return result instanceof Response ? result : Response.json(result);
        }
        // Asks the model: the gate answers first, before a stream starts that could only report it as a broken turn.
        if (req.method === "POST" && MODEL_ROUTE.test(url.pathname)) await gate.check();
        const release = shelf.lease();
        let handedOn = false;
        try {
          const result = await shelf.within(inPrivate, run);
          if (!(result instanceof Response)) return Response.json(result);
          handedOn = true;
          return holding(result, release, () => shelf.touch());
        } finally {
          if (!handedOn) release();
        }
      }
      throw new HttpError(404, "No such route");
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      // Inside a private world the log gets the kind of fault only: a message may quote the story.
      if (status === 500) console.error(...(inPrivate ? ["[loom-scribe] fault in a private world:", err instanceof Error ? err.name : "unknown"] : [err]));
      return Response.json({ error: err instanceof Error ? err.message : String(err), ...(status === 423 ? { locked: true } : {}), ...(status === GATE_STATUS ? { gate: true } : {}) }, { status });
    }
  };

  return (req, from = {}) => {
    if (!from.remote) return handle(req, from);
    // A device new to this computer is given the cookie that names it, with its first answer.
    return handle(req, from).then((res) => {
      const cookie = guard.cookieFor(req);
      if (cookie) {
        try {
          res.headers.append("set-cookie", cookie);
        } catch {
          // An answer passed on from the model server cannot be changed; the next request sets it.
        }
      }
      return res;
    });
  };
}
