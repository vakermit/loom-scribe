# Development

Loom Scribe is TypeScript throughout, run by [Bun](https://bun.sh). The server uses `bun:sqlite` and no web framework. The UI is React 19 built with Vite. There are two runtime dependencies, both React.

## Running from source

```sh
bun install
bun run dev
```

`bun run dev` starts the API server on port 4747, restarting on change, and the Vite dev server on http://localhost:5173, which proxies `/api` and `/v1` to it. Use the 5173 address while developing.

| Script | Does |
| --- | --- |
| `bun run dev` | API server and Vite together |
| `bun run build` | Builds the UI into `dist/web` |
| `bun run build:exe` | Builds one program file with the UI inside it, into `dist` |
| `bun run start` | Serves the built UI and the API on port 4747 |
| `bun run bench` | Measures how well a model reads story text |
| `bun test` | The test suite |
| `bun run test:private` | The suite again with every world private; see [privacy.md](privacy.md) |
| `bun run typecheck` | `tsc --noEmit` over server, UI, tests and scripts |
| `bun run check:private` | Scans every file headed for the repository for personal details |

## The single-file program

`bun run build:exe` builds the UI, then compiles the server, the command line and the UI into one file: `dist/loom-scribe`, or `dist/loom-scribe.exe` on Windows. It needs no Bun and no `node_modules` where it runs, and is about 95 MB because the Bun runtime is inside it.

- It takes every command the source does: `loom-scribe open`, `start`, `stop`, `status`, `doctor`, `serve`, `bench`.
- Its worlds go in a `data` folder beside the program file, unless `--data` or `LOOM_SCRIBE_DATA` says otherwise.
- `--target` builds for another system, for example `bun run build:exe --target bun-linux-x64` or `bun-darwin-arm64`. Bun downloads that system's runtime the first time. Only the Windows build has been run; the others are untested.

How it works: `scripts/build-exe.ts` writes a small entry file that hands the built UI to `src/embedded.ts` as data and then starts `src/cli.ts`. The server serves the UI from memory when it has been given one, and from `dist/web` otherwise. The program file is not signed, so Windows and macOS may ask before running it the first time.

## Layout

```
src/cli.ts               the loom-scribe command: start, stop, status, open, doctor, setup, update, upgrade, serve, bench
src/updates.ts           where this copy stands in git, for update, upgrade and doctor; the install checks doctor adds
src/launcher.ts          what those commands are made of: the run-state file, LM Studio's CLI, the doctor's checks
src/server/backup.ts     daily copies of the database, and putting one back
src/embedded.ts          the built UI held in memory, for the single-file program
src/shared/types.ts      types used by server and UI: templates, changes, events, settings, turn events
src/shared/tree.ts       the order of a branch tree, and the line that says where a branch came from
src/server/
  app.ts                 HTTP routes, the localhost guard, the event stream
  db.ts                  SQLite schema
  store.ts               worlds, sessions, messages, connection settings, defaults
  events.ts              the change log and the record worked out from it
  templates.ts           the built-in templates
  context.ts             what is sent to the model each turn
  chat.ts                one turn: narrate, tidy, read, rewrite, record, fold
  extract.ts             the reader: checklist schema, follow-up question, checks
  clock.ts               the day and the time of day: one small question of its own
  slips.ts               model-free contradiction checks (colours, left and right)
  summary.ts             the running summary and its cap
  checkpoints.ts         saving and loading whole-world copies
  bundle.ts              export and import
  manage.ts              the Manage pages: overview, reset, session files, a session as a story
  search.ts              Find: one world's sessions, record and log
  cards.ts               character card import
  portraits.ts           characters' pictures: type check, PNG text removal, storage
  lorebook.ts            lorebook import (SillyTavern World Info and its cousins)
  proxy.ts               the OpenAI-compatible endpoint
  sample.ts, seed.ts     the sample world
  providers/             model server modules
src/bench/               the benchmark runner, its corpus and its own frozen copy of the sample world
web/src/                 the React UI
tests/                   bun test
scripts/                 dev runner, single-file build, private-info check, first-token timing
scripts/shots/           sets up the sample story and takes the pictures in docs/images
```

[How it works](how-it-works.md) follows a turn through these files.

## Tests

```sh
bun test
```

The tests need no model server. `tests/helpers.ts` has a `ScriptedProvider` that stands in for one: a test queues the narration, the reader's answer, the follow-up answer and the summary it wants, then asserts on what was stored and what was sent. Each test gets its own in-memory database.

When you change behaviour, add or change a test that would have failed before. When you fix a fault found in live play, pin it with a test first.

## Measuring a change to the reader

Tests check that the code does what it says. They cannot tell you whether a prompt change helps a real model. When a new model is benchmarked, add it to `src/shared/catalog.ts` with its figures from BENCH.md, tagged by `tagFor`: with what players measure themselves (Measure it, kept in their own database), that list alone decides which models Loom Scribe suggests. A link there must be one docs/models.md gives.

For anything in `extract.ts` that changes what the model is asked, run the benchmark before and after on at least one model:

```sh
bun run bench --model <model-id> --verbose
```

Compare all of: expected changes found, conflicts caught, unasked-for proposals, quiet turns left alone, and needless rewrites. A change that finds one more handover and triples the unasked-for proposals is a loss.

`bun run bench --time` reads only the exchanges written for the story's clock (`src/bench/time.ts`), and `--clock` runs everything with a clock on record, which should leave the other figures where they were.

`bun run bench --recall --model <embedding-model-id>` measures something else: how often an earlier passage is found again by words, and by words and meaning. Its messages are in `src/bench/recall.ts`.

Cases live in `src/bench/corpus.ts` (short exchanges) and `src/bench/long.ts` (long replies from real play, scored apart). A case is an exchange in the sample world plus what a careful reader should record:

```ts
{
  name: "item changes hands",
  user: "I ask her for the key to the lamp room.",
  reply: "Mara unhooked the brass key from her belt and dropped it into Tom's palm.",
  expect: [{ entity: "Brass Key", field: "holder", value: "Tom Arden" }],
}
```

`setup` adjusts the sample world first, and `clash` lists recorded facts the reply gets wrong. Keep corpus text free of adult content and real people: the corpus ships with the code.

`scripts/first-token.ts` measures how long a player waits for the first word of a reply against a running server.

## Adding a model server

A backend is one file exporting a `ProviderModule`:

```ts
export interface ProviderModule {
  id: string;
  label: string;
  defaultBaseUrl: string;
  create(options: { baseUrl: string; apiKey: string }): Provider;
}
```

A `Provider` lists models, answers a chat request in one piece (`chat`), streams one (`chatStream`), and passes an OpenAI-format request through unchanged for the proxy (`forward`). The types are in `src/server/providers/types.ts`.

Most servers speak the OpenAI API, so the usual module extends `OpenAICompatProvider` and overrides what differs. `lmstudio.ts` is the smallest example: it changes only how the model list is fetched. `ollama.ts` and `koboldcpp.ts` do the same from those servers' own APIs. Register the module in `src/server/providers/index.ts` and it appears in Settings.

One thing to keep if you write a provider from scratch: when the server refuses a request, throw an error whose message says `Model server answered <status>: …`, as `OpenAICompatProvider` does. The reader looks for a 4xx status in that message to decide whether to retry without the `response_format` JSON schema.

## Changing what is tracked

Templates are plain data in `src/server/templates.ts`. A template names its entity types and how presence in a scene is decided; a type names its fields. Each field has a kind and some flags:

| Flag | Effect |
| --- | --- |
| `kind` | `text`, `list`, `map`, `ref`, `enum` or `flag`. Decides the editor control and the shape of the reader's checklist entry. |
| `hint` | Shown in the editor and given to the reader. Write it for the model: say what the field is and what it is not. |
| `extract` | `true` (default): the reader may change it. `"once"`: it may fill it while empty. `false`: edited by hand only. |
| `hard` | An established fact. A differing statement in the story is a contradiction, never a change. |
| `clash` | `regenerate`, `remind` or `ignore`. Defaults to `regenerate` for hard fields and `remind` for the rest. |
| `risk` | `"high"` sends every change to review. |
| `refType`, `keyRefType` | The entity type a reference, or a map's keys, must name. |
| `options` | The allowed values of an `enum`. |
| `clears` | Fields emptied when this one is set, for either/or pairs such as an item's holder and location. |
| `inert` | Values that mean the entity can no longer act, such as a status of dead. |
| `narratorNote` | A caution shown to the narrator beside the field. |

`brief` on a type lists the fields used for an entry's short form. `discover: true` lets the reader add new entries of that type.

Adding a field to a built-in template works for existing worlds: the field is simply empty until set. Custom entity types defined per world, from the UI, are not supported yet.

## Keeping personal details out

Stories, settings and exports are ignored by git (`data/`, `*.db`, `*.loomscribe.json`, `.env`). On top of that, `scripts/check-private.ts` scans files for home-directory paths, email addresses, private keys and API tokens, and refuses data files outright. Turn it on as a pre-commit hook once per clone:

```sh
git config core.hooksPath .githooks
```

Terms of your own (a name, a host name) go in `.private-patterns`, one regular expression per line. That file is ignored by git.

Test data and examples use invented names and `example.com` addresses.

## Style

- Comments say why, not what.
- User-facing text is plain: no jargon in the UI that the README has not explained.
- No new runtime dependency without a reason that a few lines of code cannot meet.
- Behaviour that depends on a model gets a benchmark number, not an anecdote.

See [CONTRIBUTING.md](../CONTRIBUTING.md) for how to send a change and the terms contributions are accepted under.
