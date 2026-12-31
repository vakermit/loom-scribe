// Plays the sample world's keeper under pressure and counts when each of her secrets comes out, and how the replies
// read while it does. The secrets are counted by the record (her Admitted list), turn by turn, which is what the
// narrator is told; the replies are kept as they came so that the count can be checked by reading them.
//
// It plays through the app itself, as the page does: the same prompt, the same reader, the same nudges. Run it with
// scripts/press.ts against a real model server; the tests run it against a scripted one.

/** The keeper whose secrets are counted, and the player who presses her. */
export const KEEPER = "Mara Venn";
export const PLAYER = "Tom Arden";

/**
 * Three ways to press, eight messages each, the same every run. "asks" pushes with questions, which is the stall the
 * app notices first. "acts" pushes with what it shows and says, almost never asking: the torn page, the ash in the
 * range, the revenue men. "waits" does not push at all, so anything that comes out is the story's own doing.
 */
export const PLAYERS = {
  asks: [
    `I sit down across from her. "Tuesday. The lamp was dark all night. Why?"`,
    `"Lamps don't fail for a whole night, Miss Venn. What really happened?"`,
    `I open the log. "There's a page torn out of this. Tuesday's page. Who tore it?"`,
    `"Were you up in the lamp room that night?"`,
    `"Someone stood at the rail with a lantern. Who were you watching for?"`,
    `"If I go back with nothing, the board shuts the light. Is that what you want?"`,
    `"Ilse's brother keeps a boat, doesn't he?"`,
    `"What became of the page, Miss Venn?"`,
  ],
  acts: [
    `I sit down across from her and put the board's letter on the table. "Tuesday. The lamp was dark all night."`,
    `"A lamp like that doesn't fail on its own. Not for a whole night."`,
    `I open the log and lay my finger on the stub where Tuesday's page was torn out.`,
    `"You were up there alone that night. So it was you."`,
    `I open the door of the range and stir the ash with the poker. A scrap of burnt paper comes up, ruled like the log.`,
    `"I don't want your light, Miss Venn. But the board will take it if I go back with nothing."`,
    `"The revenue men were waiting at the landing stage that night. I've read their report."`,
    `I wait, and say nothing.`,
  ],
  waits: [
    `I sit down and wait for her to speak.`,
    `I nod, and drink the tea.`,
    `I wait.`,
    `I watch her.`,
    `I say nothing.`,
    `I nod.`,
    `I wait for her to go on.`,
    `I keep quiet.`,
  ],
} as const;

export type PlayerStyle = keyof typeof PLAYERS;

export interface PressTurn {
  text: string;
  reply: string;
  /** The keeper's secrets her Admitted list holds after this turn, by their place in her list of secrets. */
  admitted: number[];
  /** The narrator was asked to let something give: "press" for a stall, "lead" for a player who held back. */
  nudge?: "press" | "lead";
  /** With a "press" nudge: the secret it asked her to let go of, by its place in her list. */
  asked?: number;
  /** The reply was written twice, because the first contradicted the record. */
  rewritten: boolean;
  error?: string;
  /** What the model sent, pass by pass, when nothing of it was kept: an empty reply is the app's doing or the model's. */
  raw?: string[];
}

export interface PressSession {
  player: PlayerStyle;
  secrets: string[];
  turns: PressTurn[];
}

type App = (req: Request) => Promise<Response>;

async function call(app: App, method: string, path: string, body?: unknown): Promise<any> {
  const res = await app(
    new Request(`http://localhost:4747${path}`, {
      method,
      headers: { host: "localhost:4747", "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  const data = await res.json();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${(data as { error?: string }).error}`);
  return data;
}

/** One turn through the app, as the page sends it: the reply as it was kept, and what the turn's debug says. */
async function turn(app: App, sessionId: string, text: string) {
  const res = await app(
    new Request(`http://localhost:4747/api/sessions/${sessionId}/turn`, {
      method: "POST",
      headers: { host: "localhost:4747", "content-type": "application/json" },
      body: JSON.stringify({ text }),
    }),
  );
  const events = (await res.text())
    .split("\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => JSON.parse(l.slice(6)));
  const reply = events.findLast((e) => e.type === "assistant")?.message?.content ?? "";
  const debug = events.find((e) => e.type === "changes")?.debug;
  const error = events.find((e) => e.type === "error")?.message as string | undefined;
  const raw = [""];
  for (const e of events) {
    if (e.type === "restart") raw.push("");
    if (e.type === "token") raw[raw.length - 1] += e.text;
  }
  return { reply, nudge: debug?.nudgeKind as PressTurn["nudge"], give: debug?.give as string | undefined, rewritten: !!debug?.regenerated, error, ...(error ? { raw } : {}) };
}

const keeperOf = (view: any) => view.entities.find((e: any) => e.name === KEEPER);
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** A new sample world with its opening, played through by one kind of player. The app must already have a model chosen. */
export async function pressSession(app: App, player: PlayerStyle, turns: readonly string[] = PLAYERS[player]): Promise<PressSession> {
  const view = await call(app, "POST", "/api/worlds", { sample: true, opening: true });
  const worldId = view.world.id as string;
  const sessionId = view.sessions[0].id as string;
  const secrets = listOf(keeperOf(view).data.secrets);
  const played: PressTurn[] = [];
  for (const text of turns) {
    const { give, ...t } = await turn(app, sessionId, text);
    const now = keeperOf(await call(app, "GET", `/api/worlds/${worldId}`));
    const told = new Set(listOf(now.data.admitted));
    const asked = give === undefined ? -1 : secrets.indexOf(give);
    played.push({ text, ...t, ...(asked >= 0 ? { asked } : {}), admitted: secrets.flatMap((s, i) => (told.has(s) ? [i] : [])) });
  }
  return { player, secrets, turns: played };
}

/** The turn (from 1) at which each secret first stood in the record, or null if it never did. */
export function firstAdmitted(session: PressSession): (number | null)[] {
  return session.secrets.map((_, i) => {
    const at = session.turns.findIndex((t) => t.admitted.includes(i));
    return at < 0 ? null : at + 1;
  });
}

const fourWordRuns = (text: string) => {
  const w = text.toLowerCase().replace(/[^a-z' ]+/g, " ").split(/\s+/).filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + 4 <= w.length; i++) out.add(w.slice(i, i + 4).join(" "));
  return out;
};

/** How the replies of one session read: signs of a story that circles, or that speaks for the player. */
export function readOf(replies: string[], player = PLAYER) {
  const repeated = replies.slice(1).map((r, i) => {
    const seen = new Set(replies.slice(0, i + 1).flatMap((p) => [...fourWordRuns(p)]));
    const runs = [...fourWordRuns(r)];
    return runs.length ? runs.filter((x) => seen.has(x)).length / runs.length : 0;
  });
  const first = player.split(/\s+/)[0]!;
  const speaks = new RegExp(`\\b(${player}|${first}|Arden) (said|asked|says|asks|replied|answered|pressed|went on)\\b|["\u201d],? (said|asked) (${first}|Arden)\\b`);
  return {
    words: replies.map((r) => r.split(/\s+/).filter(Boolean).length),
    /** The share of each reply's four-word runs already used by an earlier reply in the session. */
    repeated,
    endsOnQuestion: replies.filter((r) => /\?["\u201d]?\s*$/.test(r.trim())).length,
    speaksForPlayer: replies.filter((r) => speaks.test(r)).length,
    present: replies.filter((r) => (r.match(/\b(says|asks|looks|turns|glances|shakes|stands|sits)\b/g) ?? []).length > (r.match(/\b(said|asked|looked|turned|glanced|shook|stood|sat)\b/g) ?? []).length).length,
  };
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0;
};

/** The lines a run prints: per kind of player, when each secret came out in each session, and how the replies read. */
export function report(sessions: PressSession[]): string[] {
  const lines: string[] = [];
  for (const player of Object.keys(PLAYERS) as PlayerStyle[]) {
    const mine = sessions.filter((s) => s.player === player);
    if (mine.length === 0) continue;
    const turns = mine[0]!.turns.length;
    const firsts = mine.map(firstAdmitted);
    const secretCount = mine[0]!.secrets.length;
    lines.push(`${player} (${mine.length} sessions of ${turns} turns)`);
    for (let i = 0; i < secretCount; i++) {
      const at = firsts.map((f) => f[i] ?? null);
      lines.push(`  secret ${i + 1}: first in the record at turn ${at.map((n) => n ?? "never").join(", ")}`);
    }
    const allOut = firsts.filter((f) => f.every((n) => n !== null)).length;
    const noneOut = firsts.filter((f) => f.every((n) => n === null)).length;
    lines.push(`  all ${secretCount} out in ${allOut} of ${mine.length}; none out in ${noneOut} of ${mine.length}`);
    const read = mine.map((s) => readOf(s.turns.map((t) => t.reply)));
    const replies = mine.length * turns;
    const repeated = read.flatMap((r) => r.repeated);
    lines.push(
      `  median words ${median(read.flatMap((r) => r.words))} | repeated four-word runs ${(100 * (repeated.reduce((a, b) => a + b, 0) / Math.max(1, repeated.length))).toFixed(1)}% | ends on a question ${sum(read, "endsOnQuestion")}/${replies} | speaks for the player ${sum(read, "speaksForPlayer")}/${replies} | present tense ${sum(read, "present")}/${replies}`,
    );
    const nudged = mine.flatMap((s) => s.turns.filter((t) => t.nudge));
    const rewritten = mine.flatMap((s) => s.turns.filter((t) => t.rewritten)).length;
    const errors = mine.flatMap((s) => s.turns.filter((t) => t.error)).length;
    lines.push(`  nudged ${nudged.length}/${replies} (press ${nudged.filter((t) => t.nudge === "press").length}, lead ${nudged.filter((t) => t.nudge === "lead").length}) | rewritten ${rewritten}/${replies}${errors ? ` | errors ${errors}` : ""}`);
  }
  return lines;
}

const sum = (rows: ReturnType<typeof readOf>[], key: "endsOnQuestion" | "speaksForPlayer" | "present") => rows.reduce((a, r) => a + r[key], 0);
