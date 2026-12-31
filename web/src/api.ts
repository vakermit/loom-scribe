import type { MeasureJob, ModelGuide, WorldModels, AdventureDraft, BackupInfo, BinnedWorld, SearchResult,
  CustomTypeInput,
  AppSettings,
  Change,
  Checkpoint,
  Entity,
  Message,
  ModelInfo,
  Session,
  SessionBundle,
  Template,
  Timeline,
  TurnEvent,
  World,
  WorldBundle,
  WorldEvent,
  WorldOverview,
  WorldSettings,
} from "../../src/shared/types.ts";

export interface ProviderInfo {
  id: string;
  label: string;
  defaultBaseUrl: string;
}

export interface SettingsView extends AppSettings {
  proxyWorldId: string;
  providers: ProviderInfo[];
}

/** What may be asked of a single reply. */
export interface TurnOptions {
  direction?: string;
  /** The id of the character who should answer. */
  speaker?: string;
  /** Roll a twenty-sided die for this move and hold the reply to it. */
  roll?: true;
}

export interface SettingsPatch {
  provider?: string;
  baseUrl?: string;
  apiKey?: string;
  chatModel?: string;
  extractModel?: string;
  embedModel?: string;
  readLimit?: number;
  proxyWorldId?: string;
  lookup?: boolean;
  visionModel?: string;
  gpuMemoryGb?: number;
}

export interface WorldView {
  world: World;
  template: Template;
  entities: Entity[];
  pending: WorldEvent[];
  sessions: Session[];
  /** Which entities have a picture, each with a short hash that changes when the picture does. */
  portraits: Record<string, string>;
  /** For a private world: what it is called while locked, and whether it is listed then. */
  privacy?: { label: string; hidden: boolean } | null;
}

/** The private worlds' shelf, as this tab sees it. */
export interface ShelfStatus {
  setUp: boolean;
  unlocked: boolean;
  idleMinutes: number;
  worlds: { id: string; label: string; hidden: boolean; name?: string }[];
  where: string;
  /** What this tab let through the gate until the next lock. */
  allowed: string[];
  /** This is a remote device: it cannot unlock, and is let in while the computer shares its unlock with it. */
  remote?: boolean;
}

/** Sent when the gate held back a private world's turn, with the reason as the event's detail. */
export const GATE_EVENT = "loom:gate";

/**
 * This tab's unlock for private worlds. Kept for the tab only (sessionStorage): closing the tab ends it, and it is sent
 * as a header rather than a cookie, which other programs' pages on this computer could ride on.
 */
const UNLOCK = "loom-scribe-unlock";
export const unlockToken = () => sessionStorage.getItem(UNLOCK) ?? "";
export const setUnlockToken = (token: string) => (token ? sessionStorage.setItem(UNLOCK, token) : sessionStorage.removeItem(UNLOCK));
const withUnlock = (url: string) => (unlockToken() ? `${url}${url.includes("?") ? "&" : "?"}u=${unlockToken()}` : url);
const unlockHeader = (): Record<string, string> => (unlockToken() ? { "x-loom-unlock": unlockToken() } : {});

/** Sent when the server says a private world is locked, so that the page can ask for the password. */
export const LOCKED_EVENT = "loom:locked";

/** Where an entity's picture is served, or nothing when it has none. */
export const portraitUrl = (view: WorldView, entityId: string): string | undefined =>
  view.portraits?.[entityId] ? (view.privacy ? withUnlock : (u: string) => u)(`/api/worlds/${view.world.id}/portraits/${entityId}?v=${view.portraits[entityId]}`) : undefined;

export interface WorldPatch {
  name?: string;
  premise?: string;
  style?: string;
  playerId?: string | null;
  settings?: Partial<WorldSettings>;
}

export interface SessionView {
  session: Session;
  messages: Message[];
}

export interface CardResult {
  name: string;
  /** The card's opening message was placed into the open session. */
  greeted: boolean;
  notes: string[];
}

/** A character whose sheet lacks something the narrator leans on. */
export interface Gap {
  entityId: string;
  name: string;
  missing: string[];
}

export type EventAction = "undo" | "redo" | "accept" | "reject";

/** Sent when a remote device turns out not to be signed in, so that the page can say how to sign in. */
export const SIGN_IN_EVENT = "loom:sign-in";

async function failure(res: Response): Promise<Error> {
  let message = `Request failed (${res.status})`;
  try {
    const body = (await res.json()) as { error?: string; signIn?: boolean; locked?: boolean; gate?: boolean };
    if (res.status === 428 && body.gate) window.dispatchEvent(new CustomEvent(GATE_EVENT, { detail: body.error ?? "" }));
    if (body.error) message = body.error;
    if (res.status === 401 && body.signIn) window.dispatchEvent(new Event(SIGN_IN_EVENT));
    if (res.status === 423 && body.locked) window.dispatchEvent(new Event(LOCKED_EVENT));
  } catch {
    // The body was not JSON; the status line is all there is to report.
  }
  return new Error(message);
}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  // A Blob (such as a picked File) is sent as the raw request body.
  const raw = body instanceof Blob;
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: { ...unlockHeader(), ...(body === undefined ? {} : { "Content-Type": raw ? "application/octet-stream" : "application/json" }) },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new Error("Could not reach the Loom Scribe server. Is it still running?");
  }
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
}

async function stream(path: string, body: unknown, onEvent: (event: TurnEvent) => void, signal: AbortSignal): Promise<void> {
  const res = await fetch(path, {
    method: "POST",
    headers: { ...unlockHeader(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw await failure(res);
  if (!res.body) throw new Error("The server sent no stream");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data) onEvent(JSON.parse(data) as TurnEvent);
    }
  }
}

export interface RemoteView {
  enabled: boolean;
  port: number;
  listening: boolean;
  /** False when the app was started some way that cannot open a second listener. */
  available: boolean;
  error?: string;
  addresses: { address: string; kind: string; base: string }[];
  customBase: string;
  base: string | null;
  url: string | null;
  devices: RemoteDevice[];
  /** The computer's private worlds are unlocked, so they can be shared with a device. */
  shelfUnlocked: boolean;
}

export interface RemoteDevice {
  id: string;
  ip: string;
  lastSeen: string;
  label: string;
  /** Reaches this computer over https or Tailscale. */
  encrypted: boolean;
  /** This computer shares its unlock with it. */
  shared: boolean;
}

/** A draft as the builder's list shows it. */
export type DraftSummary = Pick<AdventureDraft, "id" | "worldId" | "worldName" | "name" | "stage" | "sketch" | "updatedAt">;

export interface DraftPatch {
  sketch?: string;
  name?: string;
  premise?: string;
  truth?: string;
  player?: string;
  timeOfDay?: string;
  opening?: string;
  veil?: boolean;
  templateId?: string;
  facts?: AdventureDraft["facts"];
  /** Answers by question id. An empty answer leaves the question to the model. */
  answers?: Record<string, string>;
  /** Pages looked up, ticked (true) or not, by id. */
  sources?: Record<string, boolean>;
  fandom?: string;
}

export const api = {
  drafts: () => request<DraftSummary[]>("GET", "/api/builder"),
  readScreen: (image: string, signal?: AbortSignal) => request<{ lines: { speaker: string; text: string }[] }>("POST", "/api/screens/read", { image }, signal),
  startDraft: (input: { sketch?: string; worldId?: string; templateId?: string; transcript?: { speaker: string; text: string }[]; player?: string }, signal?: AbortSignal) => request<AdventureDraft>("POST", "/api/builder", input, signal),
  draft: (id: string) => request<AdventureDraft>("GET", `/api/builder/${id}`),
  saveDraft: (id: string, patch: DraftPatch) => request<AdventureDraft>("PUT", `/api/builder/${id}`, patch),
  deleteDraft: (id: string) => request<DraftSummary[]>("DELETE", `/api/builder/${id}`),
  readSketch: (id: string, signal?: AbortSignal) => request<AdventureDraft>("POST", `/api/builder/${id}/read`, {}, signal),
  planDraft: (id: string, instruction: string, signal?: AbortSignal) => request<AdventureDraft>("POST", `/api/builder/${id}/outline`, { instruction }, signal),
  addPiece: (id: string, input: { type: string; name: string; role: string }) => request<AdventureDraft>("POST", `/api/builder/${id}/pieces`, input),
  editPiece: (id: string, key: string, patch: { name?: string; role?: string; include?: boolean; data?: Record<string, unknown> }) => request<AdventureDraft>("PUT", `/api/builder/${id}/pieces/${key}`, patch),
  removePiece: (id: string, key: string) => request<AdventureDraft>("DELETE", `/api/builder/${id}/pieces/${key}`),
  fillPiece: (id: string, key: string, instruction: string, signal?: AbortSignal) => request<AdventureDraft>("POST", `/api/builder/${id}/pieces/${key}/fill`, { instruction }, signal),
  lookUp: (id: string, input: { terms: string[]; fandom: string }, signal?: AbortSignal) => request<AdventureDraft>("POST", `/api/builder/${id}/lookup`, input, signal),
  clearSources: (id: string) => request<AdventureDraft>("DELETE", `/api/builder/${id}/sources`),
  writeOpening: (id: string, instruction: string, signal?: AbortSignal) => request<AdventureDraft>("POST", `/api/builder/${id}/opening`, { instruction }, signal),
  weave: (id: string) => request<WorldView & { sessionId: string; notes: string[] }>("POST", `/api/builder/${id}/weave`, {}),
  remote: () => request<RemoteView>("GET", "/api/remote"),
  saveRemote: (patch: { enabled?: boolean; port?: number; base?: string }) => request<RemoteView>("PUT", "/api/remote", patch),
  newRemoteLink: () => request<RemoteView>("POST", "/api/remote/token"),
  shareWithDevice: (id: string, share: boolean, acceptPlain?: boolean) => request<RemoteView>("POST", `/api/remote/devices/${encodeURIComponent(id)}/share`, { share, acceptPlain }),
  remoteQrUrl: (n: number) => `/api/remote/qr?n=${n}`,
  pair: (token: string) => request<{ ok: true }>("POST", "/api/remote/pair", { token }),
  settings: () => request<SettingsView>("GET", "/api/settings"),
  saveSettings: (patch: SettingsPatch) => request<SettingsView>("PUT", "/api/settings", patch),
  models: async () => (await request<{ models: ModelInfo[] }>("GET", "/api/models")).models,
  modelGuide: () => request<ModelGuide>("GET", "/api/models/guide"),
  loadModel: (id: string, contextLength?: number, unload: string[] = []) => request<ModelGuide>("POST", "/api/models/load", { id, contextLength, unload }),
  unloadModel: (id: string) => request<ModelGuide>("POST", "/api/models/unload", { id }),
  privacy: () => request<{ checks: { level: "ok" | "warn" | "fail" | "info"; title: string; fix?: string }[]; canTurnOff: boolean; gate?: { reasons: string[]; allowed: string[] } }>("GET", "/api/privacy"),
  lmStudioLoggingOff: () => request<{ checks: { level: "ok" | "warn" | "fail" | "info"; title: string; fix?: string }[]; canTurnOff: boolean }>("POST", "/api/privacy/lmstudio-logging-off"),
  measuring: () => request<{ job: MeasureJob | null }>("GET", "/api/models/measure"),
  measureModel: (id: string, trialMinutes: number) => request<{ job: MeasureJob }>("POST", "/api/models/measure", { id, trialMinutes }),
  stopMeasuring: () => request<{ job: MeasureJob | null }>("DELETE", "/api/models/measure"),
  setWorldModels: (worldId: string, models: WorldModels) => request<{ world: World }>("PUT", `/api/worlds/${worldId}/models`, models),
  templates: () => request<Template[]>("GET", "/api/templates"),

  worlds: () => request<World[]>("GET", "/api/worlds"),
  search: (worldId: string, q: string) => request<SearchResult>("GET", `/api/worlds/${worldId}/search?q=${encodeURIComponent(q)}`),
  world: (id: string) => request<WorldView>("GET", `/api/worlds/${id}`),
  createWorld: (input: { name: string; templateId: string; premise: string }) => request<WorldView>("POST", "/api/worlds", input),
  createSampleWorld: () => request<WorldView>("POST", "/api/worlds", { sample: true, opening: true }),
  importWorld: (bundle: WorldBundle) => request<WorldView>("POST", "/api/worlds/import", bundle),
  saveType: (worldId: string, input: CustomTypeInput & { id?: string }) => request<WorldView>("POST", `/api/worlds/${worldId}/types`, input),
  deleteType: (worldId: string, typeId: string) => request<WorldView>("DELETE", `/api/worlds/${worldId}/types/${typeId}`),
  gaps: async (worldId: string) => (await request<{ gaps: Gap[] }>("GET", `/api/worlds/${worldId}/upgrade`)).gaps,
  draftGaps: (worldId: string) => request<WorldView & { drafted: number; failed: string[] }>("POST", `/api/worlds/${worldId}/upgrade`, {}),
  patchWorld: (id: string, patch: WorldPatch) => request<WorldView>("PATCH", `/api/worlds/${id}`, patch),
  deleteWorld: (id: string) => request<{ ok: boolean }>("DELETE", `/api/worlds/${id}`),
  overview: () => request<WorldOverview[]>("GET", "/api/overview"),
  bin: () => request<{ worlds: BinnedWorld[]; days: number }>("GET", "/api/bin"),
  restoreWorld: (id: string) => request<WorldView>("POST", `/api/worlds/${id}/restore`),
  purgeWorld: (id: string) => request<{ ok: boolean }>("DELETE", `/api/worlds/${id}?forever=1`),
  resetWorld: (id: string) => request<WorldView>("POST", `/api/worlds/${id}/reset`, {}),
  backups: () => request<{ backups: BackupInfo[]; folder: string; keep: number }>("GET", "/api/backups"),
  backUpNow: () => request<{ backups: BackupInfo[]; folder: string; keep: number }>("POST", "/api/backups"),
  exportUrl: (id: string) => withUnlock(`/api/worlds/${id}/export`),
  shelf: () => request<ShelfStatus>("GET", "/api/shelf"),
  shelfSetUp: (password: string) => request<{ recoveryKey: string; token: string }>("POST", "/api/shelf/setup", { password }),
  shelfUnlock: (secret: { password?: string; recoveryKey?: string }) => request<{ token: string }>("POST", "/api/shelf/unlock", secret),
  shelfLock: () => request<{ ok: true }>("POST", "/api/shelf/lock"),
  privacyAllow: () => request<{ allowed: string[] }>("POST", "/api/privacy/allow"),
  /** A world as a sealed file, downloaded under a neutral name. */
  exportSealed: async (id: string, password: string) => {
    const res = await fetch(`/api/worlds/${id}/export-sealed`, { method: "POST", headers: { ...unlockHeader(), "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
    if (!res.ok) throw await failure(res);
    const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "loom-world.loomx";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await res.blob());
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  },
  importSealed: async (file: File, password: string) => {
    const res = await fetch("/api/worlds/import-sealed", { method: "POST", headers: { ...unlockHeader(), "Content-Type": "application/octet-stream", "x-loom-file-password": password }, body: file });
    if (!res.ok) throw await failure(res);
    return (await res.json()) as WorldView;
  },
  oldBackups: (id: string) => request<{ backups: string[] }>("GET", `/api/worlds/${id}/private/old-backups`),
  deleteOldBackups: (id: string) => request<{ backups: string[] }>("DELETE", `/api/worlds/${id}/private/old-backups`),
  deleteLmLogs: () => request<{ deleted: { path: string; bytes: number; files: number } }>("POST", "/api/privacy/lmstudio-logs-delete"),
  shelfPassword: (password: string) => request<{ ok: true }>("POST", "/api/shelf/password", { password }),
  makePrivate: (id: string, cover: { label: string; hidden: boolean }) => request<WorldView>("POST", `/api/worlds/${id}/private`, cover),
  setCover: (id: string, cover: { label?: string; hidden?: boolean }) => request<WorldView>("PATCH", `/api/worlds/${id}/private`, cover),
  makePlain: (id: string) => request<WorldView>("DELETE", `/api/worlds/${id}/private`),
  templateUrl: (id: string) => `/api/worlds/${id}/template`,
  /** A new, empty world from a template file: kinds of entry, writing style and settings, no story. */
  worldFromTemplate: (template: unknown) => request<WorldView>("POST", "/api/worlds/from-template", { template }),
  changes: (id: string, changes: Change[]) =>
    request<WorldView & { events: WorldEvent[] }>("POST", `/api/worlds/${id}/changes`, { changes }),
  events: (id: string, limit = 200) => request<WorldEvent[]>("GET", `/api/worlds/${id}/events?limit=${limit}`),
  eventAction: (id: number, action: EventAction) =>
    request<WorldView & { event: WorldEvent }>("POST", `/api/events/${id}/${action}`),
  setPortrait: (worldId: string, entityId: string, file: File) => request<WorldView>("PUT", `/api/worlds/${worldId}/portraits/${entityId}`, file),
  removePortrait: (worldId: string, entityId: string) => request<WorldView>("DELETE", `/api/worlds/${worldId}/portraits/${entityId}`),
  importLorebook: (worldId: string, file: File) => request<WorldView & { lorebook: { name: string; added: number; notes: string[] } }>("POST", `/api/worlds/${worldId}/lorebook`, file),
  importCard: (worldId: string, sessionId: string, file: File) =>
    request<WorldView & { card: CardResult }>("POST", `/api/worlds/${worldId}/cards${sessionId ? `?session=${sessionId}` : ""}`, file),

  checkpoints: (worldId: string) => request<Checkpoint[]>("GET", `/api/worlds/${worldId}/checkpoints`),
  saveCheckpoint: (worldId: string, name: string) => request<Checkpoint>("POST", `/api/worlds/${worldId}/checkpoints`, { name }),
  loadCheckpoint: (id: string) => request<WorldView>("POST", `/api/checkpoints/${id}/load`),
  branchCheckpoint: (id: string) => request<WorldView>("POST", `/api/checkpoints/${id}/branch`, {}),
  branchWorld: (worldId: string) => request<WorldView>("POST", `/api/worlds/${worldId}/branch`, {}),
  deleteCheckpoint: (id: string) => request<Checkpoint[]>("DELETE", `/api/checkpoints/${id}`),

  createSession: (worldId: string, title?: string) => request<Session>("POST", `/api/worlds/${worldId}/sessions`, { title }),
  session: (id: string) => request<SessionView>("GET", `/api/sessions/${id}`),
  patchSession: (id: string, patch: { summary?: string; title?: string; notes?: string }) => request<Session>("PATCH", `/api/sessions/${id}`, patch),
  deleteLast: (id: string) => request<SessionView>("DELETE", `/api/sessions/${id}/last`),
  deleteSession: (id: string) => request<{ ok: boolean }>("DELETE", `/api/sessions/${id}`),
  resetSession: (id: string) => request<SessionView>("POST", `/api/sessions/${id}/reset`, {}),
  /** A SillyTavern chat (.jsonl), sent as it is. */
  importChat: (worldId: string, file: File) => request<{ session: Session; notes: string[] }>("POST", `/api/worlds/${worldId}/sessions/chat`, file),
  importSession: (worldId: string, bundle: SessionBundle) => request<Session>("POST", `/api/worlds/${worldId}/sessions/import`, bundle),
  sessionExportUrl: (id: string) => withUnlock(`/api/sessions/${id}/export`),
  sessionStoryUrl: (id: string) => `/api/sessions/${id}/story`,
  editMessage: (id: string, content: string) => request<SessionView>("PATCH", `/api/messages/${id}`, { content }),
  startFrom: (sessionId: string, index: number) => request<SessionView>("POST", `/api/sessions/${sessionId}/opening`, { index }),
  cardUrl: (worldId: string, entityId: string, secrets: boolean) => `/api/worlds/${worldId}/entities/${entityId}/card${secrets ? "" : "?secrets=0"}`,
  timeline: (worldId: string) => request<Timeline>("GET", `/api/worlds/${worldId}/timeline`),
  pin: (worldId: string, entityId: string, pinned: boolean) => request<WorldView>("PUT", `/api/worlds/${worldId}/pins/${entityId}`, { pinned }),
  removeOpening: (worldId: string, index: number) => request<WorldView>("DELETE", `/api/worlds/${worldId}/openings/${index}`),
  readAgain: (id: string) => request<SessionView>("POST", `/api/sessions/${id}/read`),
  showVersion: (id: string, index: number) => request<SessionView>("POST", `/api/sessions/${id}/version`, { index }),
  showOpening: (id: string, index: number) => request<SessionView>("POST", `/api/sessions/${id}/opening/version`, { index }),
  turn: (id: string, text: string, onEvent: (event: TurnEvent) => void, signal: AbortSignal, options: TurnOptions = {}) =>
    stream(`/api/sessions/${id}/turn`, { text, ...options }, onEvent, signal),
  suggest: (id: string) => request<{ suggestions: string[] }>("POST", `/api/sessions/${id}/suggest`, {}),
  carryOn: (id: string, onEvent: (event: TurnEvent) => void, signal: AbortSignal, options: TurnOptions = {}) =>
    stream(`/api/sessions/${id}/continue`, { ...options }, onEvent, signal),
  regenerate: (id: string, onEvent: (event: TurnEvent) => void, signal: AbortSignal, options: TurnOptions = {}) =>
    stream(`/api/sessions/${id}/regenerate`, { ...options }, onEvent, signal),
};

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
