import type { Origin } from "./tree.ts";

export type { Origin };

export type FieldKind = "text" | "list" | "map" | "ref" | "enum" | "flag";
export type Risk = "low" | "high";
export type ClashPolicy = "regenerate" | "remind" | "ignore";

export interface FieldDef {
  kind: FieldKind;
  label: string;
  /** Shown in the editor and given to the extractor so it knows what the field holds. */
  hint: string;
  /** A caution shown to the narrator beside this field, such as how a secret is to be handled. */
  narratorNote?: string;
  /** What the reader is shown in its place. The reader only needs to know the value is hidden, not how to play it. */
  readerNote?: string;
  /** Left out of what the reader is shown: it is there to guide the writing and says nothing about the story. */
  narratorOnly?: boolean;
  /** A list whose entries are lines of speech: shown to the narrator one to a line, in quotation marks. */
  lines?: boolean;
  /** true: extractor may change it. "once": extractor may fill it while empty. false: edited by hand only. */
  extract?: boolean | "once";
  /** A setting of the entry, not a fact about it: left out of what the narrator and the reader are shown. */
  unseen?: boolean;
  /** Off the checklist, yet kept up from the story by a question of its own: the day and the time of day. */
  ownQuestion?: boolean;
  /** An established fact. Implies extract "once"; a differing statement in the story is a clash, never a change. */
  hard?: boolean;
  /** What to do when the story conflicts with this field. Defaults to "regenerate" for hard fields, else "remind". */
  clash?: ClashPolicy;
  /** High-risk changes wait in the review queue. */
  risk?: Risk;
  /** For ref fields, and list fields whose values name other entities. */
  refType?: string;
  /** For map fields whose keys name other entities. */
  keyRefType?: string;
  /** For map fields with free keys: the keys the extractor may use. The editor accepts any key. */
  keys?: string[];
  options?: string[];
  /** Fields emptied when this one is set, for either/or pairs such as an item's holder and location. */
  clears?: string[];
  /** For a list: another list field of the same entry whose values are left out when this one is shown to the narrator or the reader. Secrets are shown less what has been admitted. */
  less?: string;
  /** Values that mean the entity can no longer act, such as a status of dead. The story changing anything else about it is then a contradiction. */
  inert?: string[];
}

export interface EntityTypeDef {
  label: string;
  plural: string;
  fields: Record<string, FieldDef>;
  /** Fields included when an entity is only mentioned in passing. */
  brief: string[];
  /** The extractor may add new entities of this type when the story introduces them. */
  discover?: boolean;
  /** Entities of this type are always put before the narrator, not only when the story names them. */
  always?: boolean;
  /** Defined in a world by its owner, on top of the world's template. */
  custom?: boolean;
}

/** What a world's owner enters to define an entity type of their own. Ids and field keys are made from the labels. */
export interface CustomTypeInput {
  label: string;
  plural?: string;
  always?: boolean;
  discover?: boolean;
  fields: {
    label: string;
    /** "ref" is a link to one entry of the type named in `refType`. A "list" with a `refType` is a list of such links. */
    kind: "text" | "list" | "enum" | "ref";
    options?: string[];
    hint?: string;
    track?: boolean;
    /** The id of the type a link points at: a built-in type, another of the world's own, or "self" for this type. */
    refType?: string;
    /** An established fact: the story may fill it in while it is empty, and may not change it after. */
    hard?: boolean;
  }[];
}

export interface Template {
  id: string;
  name: string;
  description: string;
  /** How the engine decides who is in the scene: by shared location, or by a flag on the character. */
  presence: { mode: "location" } | { mode: "flag"; field: string };
  types: Record<string, EntityTypeDef>;
}

export type FieldValue = string | boolean | string[] | Record<string, string>;

export interface Entity {
  id: string;
  worldId: string;
  type: string;
  name: string;
  data: Record<string, FieldValue>;
}

export type Op = "create" | "set" | "add" | "remove" | "delete";

export interface Change {
  op: Op;
  entityId: string;
  /** create only */
  type?: string;
  /** create only */
  name?: string;
  /** create only: initial field values */
  data?: Record<string, FieldValue>;
  /** "name" renames the entity; anything else is a template field. */
  field?: string;
  /** Map fields: which entry. */
  key?: string;
  value?: FieldValue;
}

/** "draft" is something the model wrote at the user's request for them to accept or reject. */
export type EventSource = "user" | "extraction" | "import" | "seed" | "draft";
export type EventStatus = "applied" | "pending" | "rejected" | "undone";

export interface WorldEvent {
  id: number;
  worldId: string;
  sessionId: string | null;
  messageId: string | null;
  source: EventSource;
  change: Change;
  status: EventStatus;
  risk: Risk;
  confidence: number | null;
  evidence: string | null;
  /** Human-readable line, written when the event is recorded so it survives later renames. */
  summary: string;
  createdAt: string;
}

/** The record's changes laid out by the story's own clock. */
export interface TimelineEntry {
  sessionId: string | null;
  messageId: string;
  /** What that exchange changed, in the log's own wording. */
  changes: string[];
}

export interface TimelinePart {
  /** The time of day, or "" when the clock had none. */
  time: string;
  entries: TimelineEntry[];
}

export interface TimelineDay {
  day: string;
  parts: TimelinePart[];
}

export interface Timeline {
  /** False when this world keeps no clock: there are no days to lay anything out by. */
  kept: boolean;
  days: TimelineDay[];
}

/** A first passage a session can start from: a card's greeting, or the sample world's first scene. */
export interface Opening {
  /** Where it came from, usually the card's name. */
  from: string;
  text: string;
}

/**
 * How the narrator's model picks each word, beyond temperature. Each one is optional: left out, it is not sent,
 * and the model server's own setting applies.
 */
export interface Sampler {
  /** Keep the likeliest words that together make up this share of the probability. Above 0, up to 1. */
  topP?: number;
  /** Keep only this many of the likeliest words. A whole number, 1 or more. */
  topK?: number;
  /** Drop words less likely than this fraction of the likeliest one. 0 to 1. */
  minP?: number;
  /** Make words already used less likely. 1 is off; above 1 discourages repeats. */
  repeatPenalty?: number;
  /** Make any word already used less likely, once, however often it was used. 0 is off. OpenAI's own field. */
  presencePenalty?: number;
  /** Make a word less likely the more often it has been used. 0 is off. OpenAI's own field. */
  frequencyPenalty?: number;
}

export interface WorldSettings {
  /** Tokens the model can hold. Match this to the context length the model is loaded with. */
  contextLength: number;
  /** Ceiling for injected world state. */
  injectBudget: number;
  /** Tokens kept free for the reply. */
  replyReserve: number;
  temperature: number;
  /** Narration only. Empty by default: nothing but temperature is sent. */
  sampler: Sampler;
  extraction: "auto" | "off";
  /** Extraction changes below this confidence wait for review. */
  autoApplyThreshold: number;
  regenerateOnClash: boolean;
  /** End a reply where a new paragraph would open with the player character's name: the narrator has started writing their part. */
  stopAtPlayer: boolean;
  /** Hold a reply to the paragraph count the style line names, and cut closing paragraphs that only sum up the mood or tell the player's thoughts. */
  toThePoint: boolean;
  /** Swap out the word that would carry on a run of six the narrator has already written (loops.ts). */
  breakLoops: boolean;
  /** "auto" folds the oldest messages into a running summary once they no longer fit the context. */
  summarize: "auto" | "off";
  /** Entity types this world adds to its template, by type id. Changed through the types routes only. */
  customTypes: Record<string, EntityTypeDef>;
  /** First passages an empty session can start from. Changed through the openings routes and by importing a card. */
  openings: Opening[];
  /** Bring back earlier passages that share uncommon words with the newest message, once they are no longer sent. */
  recall: boolean;
  /** Ask the narrator, for one turn, to move the story: when the player has asked a question three messages running, or holds back. */
  nudge: boolean;
  /** Ids of entries the narrator is shown every turn, wherever the scene is and whoever is in it. Changed through the pins route only. */
  pinned: string[];
  /**
   * The models this world was last played with, kept as it is played; with its context length, temperature and
   * sampling above, it is how the world was set up to run. Changed through the world models route only.
   */
  models: WorldModels;
}

export interface WorldModels {
  /** The narrator. Empty until the world is first played. */
  chat: string;
  /** The reader. Empty means the narrator reads too. */
  extract: string;
}

export interface World {
  id: string;
  name: string;
  templateId: string;
  /** Setting, tone and ground rules, written by the user. */
  premise: string;
  /** How the narrator should write. */
  style: string;
  playerId: string | null;
  settings: WorldSettings;
  createdAt: string;
  /** Set on a world that was branched from another. */
  origin?: Origin;
  /** Set on a private world, kept in its own sealed file. */
  private?: boolean;
}

export interface Session {
  id: string;
  worldId: string;
  title: string;
  /** One-shot reminders injected into the next turn, then cleared. */
  corrections: string[];
  /** A running account of the messages the model no longer sees in full. */
  summary: string;
  /** Id of the last message the summary covers. */
  summaryThrough: string | null;
  /** The player's own notes on this story. They are never shown to the narrator or to the reader. */
  notes: string;
  createdAt: string;
}

export interface Checkpoint {
  id: string;
  worldId: string;
  name: string;
  /** Saved by the app before a load, so the load can be taken back. */
  auto: boolean;
  messages: number;
  createdAt: string;
}

export interface ContextSection {
  title: string;
  tokens: number;
  included: "full" | "brief" | "dropped";
  /** What was sent. Empty for a section that was dropped. */
  text: string;
}

export interface Clash {
  entityId: string;
  entityName: string;
  field: string;
  key?: string;
  known: string;
  stated: string;
  evidence: string;
  policy: ClashPolicy;
  /** How to put it to the narrator, where the usual "field is X, not Y" would read oddly. */
  correction?: string;
}

export interface TurnDebug {
  system: string;
  sections: ContextSection[];
  systemTokens: number;
  historyTokens: number;
  historySent: number;
  historyDropped: number;
  extraction?: {
    model: string;
    raw: string;
    dropped: { item: unknown; reason: string }[];
    clashes: Clash[];
    error?: string;
    ms: number;
  };
  regenerated?: { reason: string; previous: string };
  /** What was taken off the reply to keep it to the point, so the player can see nothing was hidden. */
  cut?: string;
  /** Passages from earlier in the session that were put back in front of the narrator this turn. */
  recalled?: { text: string; score: number; by?: "words" | "meaning" | "both" }[];
  /** The die rolled for the player's move, which the reply was held to. */
  roll?: Roll;
  /** What the player asked of this one reply, from outside the story. */
  direction?: string;
  /** The character the player asked to hear from in this reply. */
  speaker?: string;
  /** The model that wrote the reply. */
  model?: string;
  /** Why recall by meaning was not used on this turn, when it was asked for. */
  recallNote?: string;
  /** This turn carried the request to let something give, because the player had asked three questions running. */
  nudged?: boolean;
  /** Why: three questions running ("press"), or a message that held back ("lead"). */
  nudgeKind?: "press" | "lead";
  /** With a "press" nudge: the one secret the narrator was asked to let go of. */
  give?: string;
  /** Repeats broken while the reply was written: the run it would have copied, and the word taken in place of its last. */
  loops?: { run: string; took: string }[];
  /** Phrases the narrator had used in several of the replies before this one. Reported only: see worn.ts for why they are not sent back. */
  worn?: string[];
  /** Present when this turn folded older messages into the session summary. */
  summarized?: { messages: number; ms: number; error?: string };
}

/** One wording of a reply. Regenerate keeps the earlier ones so the player can go back. */
export interface MessageVersion {
  content: string;
  /** The direction it was written under, if any. */
  direction?: string;
}

export interface Message {
  id: string;
  sessionId: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  debug: TurnDebug | null;
  events: WorldEvent[];
  /** Every version of this reply, oldest first, the one shown included. Absent when there has only been one. */
  versions?: MessageVersion[];
  /** Which of `versions` is shown, counted from 0. */
  version?: number;
}

export interface AppSettings {
  provider: string;
  baseUrl: string;
  hasApiKey: boolean;
  chatModel: string;
  /** Empty means use the chat model. A small fast model here keeps extraction from slowing the story. */
  extractModel: string;
  /** An embedding model for recall by meaning. Empty means recall matches words only. */
  embedModel: string;
  /** Seconds the reader may spend on one reply before the reading is given up. 0 means no limit. */
  readLimit: number;
  /** Whether the adventure builder may look things up on Wikipedia and Fandom wikis. Off unless turned on. */
  lookup: boolean;
  /** A model that reads images, for importing a chat from screenshots. Empty until one is chosen. */
  visionModel: string;
  /** Graphics memory in GB, to say which models fit. 0 means read it from the card. */
  gpuMemoryGb: number;
}

/** A copy of the whole database in the data folder's `backups` folder. */
export interface BackupInfo {
  name: string;
  bytes: number;
  at: string;
  kind: string;
}

export interface ModelInfo {
  id: string;
  loaded?: boolean;
  contextLength?: number;
  kind?: string;
}

/** A model as the Models page and the suggested lists show it: what the server says, what is on disk, and what was measured. */
export interface GuideModel {
  id: string;
  /** "llm", "vlm" or "embeddings", where known. */
  kind?: string;
  loaded: boolean;
  /** The context it is loaded with, for a loaded model. */
  contextLength?: number;
  sizeGb?: number;
  /** On this computer, as LM Studio's command line lists it. False for a model only the server lists. */
  onDisk: boolean;
  /** From the benchmark, for a model it measured. */
  tested?: {
    name: string;
    tag: "best" | "fast" | "good" | "slow" | "weak";
    note: string;
    changes: number;
    conflicts: number;
    secondsPerReading: number;
    /** Of how many, when not the full 32 changes and 9 conflicts (a run cut short). */
    changesWanted?: number;
    conflictsWanted?: number;
    /** Measured on this computer, with Measure it, rather than taken from BENCH.md. */
    here?: boolean;
  };
  /** The last run of Measure it on this computer, whatever came of it. */
  measured?: { at: string; read: number; total: number; stopped?: "slow" | "cancelled"; changes: number; changesWanted: number; conflicts: number; conflictsWanted: number; secondsPerReading: number; failed: number };
  /** Whether it fits the card with 8K context. Absent when the size or the card is not known. */
  fits?: "yes" | "tight" | "no";
  /** Measured as good and fits, or might. */
  suggested: boolean;
}

export interface ModelGuide {
  gpu: { name: string; memoryGb: number; source: "detected" | "set" } | null;
  models: GuideModel[];
  /** Measured models that would fit and are not on this computer, to download. */
  missing: { name: string; tag: string; note: string; link?: string; fileGb: number }[];
  /** Whether Loom Scribe can load and unload models itself: LM Studio on this computer, with its command line. */
  canLoad: boolean;
  /** The model to start with, when no model on this computer has been measured. */
  starter?: { name: string; note: string; link: string; get: string; fileGb: number; /** Its id, when it is on this computer already. */ have?: string };
}

/** A run of Measure it, in progress or finished. */
export interface MeasureJob {
  model: string;
  state: "loading" | "running" | "done" | "failed" | "cancelled";
  startedAt: string;
  finishedAt?: string;
  done: number;
  total: number;
  /** Time spent reading so far, in ms. */
  ms: number;
  /** In the trial readings, which decide whether the model is quick enough to go on. */
  trial: boolean;
  trialMinutes: number;
  error?: string;
  result?: GuideModel["measured"] & { model: string; stopped?: "slow" | "cancelled" };
}

export type RollOutcome = "disaster" | "failure" | "partial" | "success" | "triumph";

/** A twenty-sided die rolled for one move. 1 is the worst outcome, 2 to 7 fail, 8 to 13 succeed in part, 14 to 19 succeed, 20 is the best. */
export interface Roll {
  value: number;
  of: 20;
  outcome: RollOutcome;
}

export type TurnEvent =
  | { type: "user"; message: Message }
  | { type: "token"; text: string }
  | { type: "assistant"; message: Message }
  | { type: "status"; text: string }
  | { type: "revise"; clashes: Clash[] }
  /** The reply so far is being thrown away and written again from the start. */
  | { type: "restart" }
  /** The session's opening passage was reworded into the world's voice before the first reply. */
  | { type: "opening"; message: Message }
  | { type: "changes"; messageId: string; events: WorldEvent[]; debug: TurnDebug }
  | { type: "error"; message: string }
  | { type: "done" };

/** One session's text, for moving a story between worlds or keeping a copy. It carries no record changes. */
export interface SessionBundle {
  format: "loom-scribe-session";
  version: 1;
  /** Where it came from, for the reader's information only. */
  world: { name: string; templateId: string };
  session: Pick<Session, "title" | "summary" | "summaryThrough" | "createdAt"> & { notes?: string };
  messages: Pick<Message, "id" | "role" | "content" | "createdAt">[];
}

/** A world with its sessions and how much has been written in each. */
/** A deleted world waiting in the bin. */
export interface BinnedWorld {
  world: World;
  deletedAt: string;
  sessions: number;
  messages: number;
  /** Whole days until it is cleared away for good. */
  daysLeft: number;
}

export interface WorldOverview {
  world: World;
  sessions: { session: Session; messages: number; lastAt: string | null }[];
}

export interface WorldBundle {
  format: "loom-scribe-world";
  version: 1;
  world: World;
  events: WorldEvent[];
  sessions: Session[];
  messages: Omit<Message, "events">[];
  /** Characters' pictures, base64. In a downloaded world and a branch; left out of checkpoints, which are about the story. */
  portraits?: { entityId: string; mime: string; data: string }[];
}

/** What a search of one world found. Each list is newest first and stops at a limit; `more` says which were cut short. */
export interface SearchResult {
  query: string;
  /** The words and quoted phrases looked for, in lower case. */
  terms: string[];
  messages: { messageId: string; sessionId: string; sessionTitle: string; role: "user" | "assistant"; text: string; createdAt: string }[];
  events: { eventId: number; summary: string; evidence?: string; status: string; source: string; messageId?: string; sessionId?: string; createdAt: string }[];
  entries: { entityId: string; name: string; type: string; field: string; text: string }[];
  more: { messages: boolean; events: boolean; entries: boolean };
}

/** Where a piece of an adventure draft came from, so the author can tell what they asked for from what was made up. */
/** "lookup": the name came from a reference page the author ticked, not from them and not from the model. */
export type DraftOrigin = "sketch" | "invented" | "world" | "lookup";

/** A page looked up for a draft, on Wikipedia or a Fandom wiki. Only those the author ticks are shown to the model. */
export interface DraftSource {
  id: string;
  /** The name it was found for. */
  term: string;
  /** "Wikipedia", or the Fandom wiki's name. */
  site: string;
  title: string;
  url: string;
  /** Wikipedia's few words on what the page is about. Empty for a Fandom page. */
  description: string;
  /** The page's opening, a few sentences, as the model is shown it. */
  text: string;
  /** A living person or a group of them, by Wikipedia. Only Wikipedia's opening is taken for them. */
  real: boolean;
  use: boolean;
}

/** One entry of a draft, before it is in any world. Links to other entries are by name until the draft is woven in. */
export interface DraftPiece {
  key: string;
  type: string;
  name: string;
  /** One line on what this entry is for in the story. */
  role: string;
  origin: DraftOrigin;
  /** Whether the model has written its fields yet. */
  filled: boolean;
  data: Record<string, FieldValue>;
  /** Fields the author changed by hand. A rewrite by the model keeps them. */
  edited: string[];
  /** Left out when the draft is woven in, without being deleted from the draft. */
  include: boolean;
  /** What could not be kept from the model's answer, in plain words. */
  notes: string[];
}

export interface DraftFact {
  text: string;
  /** The author's own words it was read from. Empty for a fact the author added by hand. */
  quote: string;
}

export interface DraftQuestion {
  id: string;
  text: string;
  /** Answers the model suggests. The author may pick one, write their own, or leave it to the model. */
  options: string[];
  /** Empty means "you decide". */
  answer: string;
}

export interface AdventureDraft {
  id: string;
  /** The world it will be woven into. Null for a draft that makes a new world. */
  worldId: string | null;
  worldName: string;
  templateId: string;
  /** "sketch": written, not yet read. "questions": read, questions waiting. "workbench": planned, pieces to fill and fix. */
  stage: "sketch" | "questions" | "workbench";
  sketch: string;
  facts: DraftFact[];
  /** Names the author used, kept so that each one gets an entry. */
  named: { name: string; kind: string }[];
  questions: DraftQuestion[];
  /** The new world's name, or the adventure's title in an existing world. */
  name: string;
  premise: string;
  /** What really happened or is going on. Shown to the model while it writes, and kept out of the story itself. */
  truth: string;
  player: string;
  timeOfDay: string;
  pieces: DraftPiece[];
  opening: string;
  /** Hide secrets and the truth behind a click, for an author who wants to be surprised in play. */
  veil: boolean;
  /** Pages looked up for it. Absent in a draft from before lookups. */
  sources?: DraftSource[];
  /** The Fandom wiki to look things up on as well as Wikipedia, as a host name. */
  fandom?: string;
  /** What the last lookup has to say, such as a name it did not ask the Fandom wiki about. */
  lookupNotes?: string[];
  /** A chat imported from screenshots, which the story carries on from. Absent for a draft written as a sketch. */
  transcript?: { speaker: string; text: string }[];
  notes: string[];
  createdAt: string;
  updatedAt: string;
}
