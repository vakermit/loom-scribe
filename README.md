# Loom Scribe

**The world remembers.**

Loom Scribe is a local roleplay engine for people who run language models on their own machine. It sits between you and your model server and keeps a database of the story world: who the characters are, what they look like, where they are, who holds what, and which plot threads are open. Every reply is read for changes, the record is updated, and the relevant parts of the record go back into the model's context on the next turn.

![The story on the left with chips for the changes a reply caused, and the world's record on the right](docs/images/story.png)

Chat frontends usually treat consistency as prompt text you maintain by hand. Loom Scribe treats it as data: every change is an entry in a log you can inspect, undo, or approve.

Status: early (v0.7). It runs, it is tested, and it is still changing. The [changelog](CHANGELOG.md) says what each version added.

Free for noncommercial use; commercial use needs permission. See [Licence](#licence).

## What it does

- **Tracks world state by itself.** After each reply, a second model call reads the exchange and fills in a fixed checklist: who moved, what changed hands, who is new. The schema limits names and options to what is on record, and each answer is checked against the world before it is saved.
- **Shows its work.** Changes appear as chips under the reply that caused them. Every one can be undone. Risky changes (a death) and low-confidence ones wait in a review queue.
- **Catches contradictions.** If a reply gives a character the wrong eye colour, has a dead character speak, or puts an item in the wrong hands, the reply is regenerated once with the fact restated. A rewrite is reserved for contradictions that are beyond doubt; softer slips become a quiet reminder on the next turn.
- **Budgets the context.** The scene, the characters in it and active plot threads go in first. Entities elsewhere are added when the story mentions them. Lower priorities are shortened or dropped to fit a token budget, and a debug view shows what was sent.
- **Takes types of your own.** Factions, ships, spells, house rules: define a type with its fields on the World tab, and the narrator is shown its entries and the reader keeps them up to date like any other.
- **Remembers long stories.** When a session outgrows the model's context, the oldest messages are folded into a running summary you can read and correct. When you bring up something from back then, the passages it came from are put in front of the narrator again, word for word.
- **Lets you go back.** Save a checkpoint before a risky scene and load it later. The state you leave is saved too, so a load can be undone.
- **Finds it again.** Search a world's sessions, record and log at once, and jump to the message.
- **Hands you the story.** Any session saves as a Markdown file that reads as prose, with none of the machinery in it.
- **Lets you try both ways.** Branch a second world from any save, or from where you stand, and play each on by itself.
- **Builds an adventure from a paragraph.** Write a few sentences; the model asks a few questions, plans the story and writes each character, place, item and plot thread, marking what came from you and what it made up. Change any entry by hand or by asking, then weave it into a new world or one you have.
- **Imports character cards.** SillyTavern cards (PNG or JSON) become a character and lore entries, and every greeting on the card becomes an opening that a new session can start from. A PNG card's picture becomes the character's portrait. SillyTavern World Info files and other lorebooks come in as lore.
- **Stays on your machine.** The server listens on localhost only and refuses requests from other sites. Worlds and chat history live in a local SQLite file that git ignores.

## Requirements

- [Bun](https://bun.sh) 1.3 or newer
- A model server with an OpenAI-compatible API. [LM Studio](https://lmstudio.ai) is the default. Ollama and KoboldCpp have modules of their own; llama.cpp server and others work through the generic one.

## Quick start

```sh
./install.sh          # Windows: .\install.ps1
loom-scribe open
```

The installer builds the app, adds the `loom-scribe` command, and checks that LM Studio and a model are there. `loom-scribe open` starts the app (and, with LM Studio, its server and your model) and opens http://localhost:4747. Pick your model in Settings, and load the sample world to try it. `loom-scribe stop` shuts down what it started, and `loom-scribe doctor` tells you what is wrong when something is. `loom-scribe update` says whether there is a newer version, and `loom-scribe upgrade` gets it.

Without the installer: `bun install`, `bun run build`, `bun run start`.

To run it on a machine that has no Bun, build one program file with the web UI inside it: `bun run build:exe` writes `dist/loom-scribe` (`loom-scribe.exe` on Windows). Copy that file anywhere and run `loom-scribe open`. It keeps its worlds in a `data` folder beside itself.

Set the world's context length (Settings) to match the context length your model is loaded with. Token counts are estimated, and the estimate errs on the high side.

For development, `bun run dev` runs the API server and the Vite dev server together at http://localhost:5173.

## Documentation

| Guide | What it covers |
| --- | --- |
| [Getting started](docs/getting-started.md) | Installing, connecting a model server, your first world, where your data lives |
| [Worlds](docs/worlds.md) | Templates and fields, editing the record, review and undo, checkpoints, backups, character cards |
| [Settings](docs/settings.md) | Every connection and world setting, with defaults |
| [Adventure builder](docs/builder.md) | Turning a few sentences into a whole world or a new adventure, with the model, before anything goes in |
| [Choosing a model](docs/models.md) | Suggested models for 8, 16 and 32 GB graphics cards, how much memory each takes, and which file to download |
| [Privacy](docs/privacy.md) | What the model server may keep of your stories, such as LM Studio's prompt logs, and how to check and stop it |
| [Remote access](docs/remote.md) | Playing from your phone or another computer, signed in by a link or QR code |
| [How it works](docs/how-it-works.md) | What happens in a turn: context, reading the reply, contradictions, the summary |
| [API and proxy](docs/api.md) | The HTTP API, the turn event stream, and the OpenAI-compatible endpoint for other frontends |
| [Development](docs/development.md) | Code layout, tests, adding a model server or a template |
| [BENCH.md](BENCH.md) | Measured results for several local models |
| [CHANGELOG.md](CHANGELOG.md) | What changed in each version |
| [SECURITY.md](SECURITY.md) | What the app protects, what it does not, and how to report a fault |

## See it remember

This takes about five minutes with the sample world, a lighthouse mystery.

1. Load the sample world and turn **Debug** on. The story opens in the keeper's kitchen; you play Tom Arden.
2. Send: `I ask Mara for the key to the lamp room.` When she hands it over, a chip appears under the reply: *Brass Key · held by → Tom Arden*. The World tab now lists the key under Tom. If she refuses, ask again or regenerate: she is written to be difficult.
3. Open **Settings** and set the world's context length to 2048, so that old messages fall out of the model's view quickly.
4. Play six or seven turns about anything else. In the Debug tab, watch the history count: before long the first exchange is no longer sent, and a *Story so far* block appears above the chat. The summary is short and loses detail; the record does not.
5. Send: `I check my pockets.` The narrator still knows Tom has the key, because the record says so and the record is sent every turn.
6. Press **Undo** on the chip from step 2. The World tab shows the key back with Mara at once.

Undo corrects the record, not the story: it is for a change the reader got wrong. If the text still says Tom took the key, a later reading may record it again. To take an event out of the story itself, use **Regenerate** or **Delete last message** while that reply is still the newest.

Set the context length back to match your model afterwards.

## Steering a reply

Under the message box, **Direct the next reply** opens a one-line field for a word to the narrator: *Make her lose her temper. Bring Ilse in. A storm breaks outside.* It goes with your next message, or with **Regenerate** if you press that instead, and is then forgotten. It is not part of the story: the reply shows a small *You asked* line, and nothing else keeps it.

The same panel has a list, **Who answers**. Pick a character and the next reply opens with them; pick one who is somewhere else and they come in first. Without it, a narrator with two characters in the room tends to let the same one do the talking: in nine undirected replies with both women in the kitchen, the keeper was named first every time and the pilot appeared twice. Chosen, the pilot led all nine.

**Continue**, under the newest reply, has the narrator carry the scene on without a message from you: someone else in the scene makes the next move. Nothing is added on your side, and a direction or a chosen speaker goes with it as it would with a message.

**Suggest a move**, under the message box, asks the model for three things your character could do or say next. Pick one and it lands in the box for you to change or send; nothing reaches the story until you do. The model is shown only what you have already read, never the record, so a suggestion cannot give away what a character is hiding. Tried ten times in a row on the 12B model it gave three usable ideas every time, though they stay close to the obvious.

**Roll for it**, beside it, throws a twenty-sided die for what your character is about to attempt. The narrator is told the result as a ruling, not a suggestion: a failure fails, a success succeeds, and the middle of the range succeeds at a cost. The number is shown on the reply, and Regenerate keeps it, so a bad roll cannot be thrown again by asking for another reply. Tried on the 12B model, a failing roll was kept to in five sessions of six; with no roll, the same move succeeded six times of six.

**Regenerate** keeps what it replaces. Once the newest reply has been regenerated, arrows beside it step back and forward through its versions, up to eight. The one you leave showing is the one the story goes on from: its text is put in place and read for changes again, and what the other version had changed in the record is withdrawn. Once you send your next message the choice is made; older replies keep their versions in an export but can no longer be switched.

**Edit**, which appears beside a message's name when you point at it, rewrites that message where it stands.

- Your own line just changes. The reply after it was written to the old wording and is not rewritten.
- The newest reply is read for changes again, and the new reading replaces the old one in the record.
- An older reply keeps what it changed, so that mending a typo cannot hand a key back. Use Undo on its chips for anything the new wording no longer says. Whatever is newly read from it waits in the Review tab: the story has gone on since, and it is for you to say whether an old line should change the record now.

An edit does not rewrite the running summary. If the message has already been folded into *Story so far*, correct that by hand as well.

On a 12B model, directions about what happens were followed in 16 of 18 replies. Directions about length were not: asked to keep it to two sentences, the replies got shorter and one in six obeyed. For length, change the world's style line instead.

## How well does my model read a story?

Extraction quality depends on the model. Measure it before you build a world on it:

```sh
bun run bench
bun run bench --model <model-id> --verbose
```

This runs 50 short sample exchanges through the extractor, then fifteen long replies taken from real play (five the reader was tuned on and ten it was not), and reports how many expected changes were found, how many contradictions were caught, whether quiet turns were left alone, and how long a reading takes. Results for several models are in [BENCH.md](BENCH.md). You can set a separate model for extraction in Settings.

## What to expect from a small model

- **The record is only as good as the reader.** A 12B model catches most moves and handovers: 30 of 32 in short replies, and 14 of 16 in ten long, busy ones it was never tuned on, where it also saved 2 that had not happened. Long replies take twice as long to read. Correct the record by hand when a chip is missing or wrong: every field in the World tab is editable, and every chip has an Undo.
- **Some contradictions need no model.** A wrong hair or eye colour and a scar on the wrong side are caught by plain text checks, which read English only. Anything the reader reports about a dead character is treated as a contradiction. Subtler ones (the wrong person holding an item, a scene in the wrong room) depend on the model noticing.
- **The narrator may still speak for you.** The rules tell the model to stop at your turn, and a reply is ended where it gives your character a spoken line or opens a paragraph with their name (a world setting, on by default). A bare "he said" is only taken for your character when everyone else in the scene is known to be a "she", or the other way round, so give your characters **Pronouns**. A small model can still describe what your character sees, feels or does without quoting them. Regenerate, or say so in the world's style.
- **The summary is a small model's summary.** Once a story outgrows the context, older messages are folded into a short running summary, capped so that it cannot crowd out the record. It keeps the thread and drops detail. Facts that must survive belong in the record.
- **Models that think before answering are slow readers.** They work, but each reading can take ten seconds or more.

## Templates

A world is created from a template that decides what is tracked.

| Template | Tracks |
| --- | --- |
| Full RPG | Characters, locations, items, plot threads, lore, the time. Who is where and who holds what. |
| Characters + Narrative | Characters, plot threads, lore, the time. No map or inventory to maintain. |

**The time.** Every new world has one entry called *Now*, holding the day ("Day 1", or a weekday or a date if you prefer) and the time of day. The narrator is always told it, and it is shown beside the session picker. When a reply uses a word about time, the reader is asked one small extra question, and the clock moves if the narration shows evening coming on or a night going by. A counted day moves on by itself when the time of day goes back round. A time that is only talked about ("come back at dawn") does not move it. A world made before this existed keeps no time until you press **Start keeping time** under *Time* in the record.

Templates are plain data in `src/server/templates.ts`. Each field says whether the extractor may change it, whether it is a hard fact, and what happens when the story contradicts it.

## Using another frontend

Loom Scribe also serves an OpenAI-compatible endpoint. Point another chat frontend at `http://localhost:4747/v1` and the world record is added to each request, with replies read for changes afterwards. Choose which world with an `x-loom-world` header (id or name); with a single world it is used automatically. Both chat completion and text completion are served, and a model that thinks before it answers is given room to.

## Adding a model server

A backend is one file exporting a `ProviderModule`. `src/server/providers/lmstudio.ts` is the smallest example. Register it in `src/server/providers/index.ts`.

## Layout

```
src/server/   API, event log, context assembly, extraction, providers
src/bench/    extraction benchmark and its corpus
src/shared/   types shared by server and UI
web/          React UI
tests/        bun test
scripts/      dev runner and the private-info check
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). In short: `bun test` and `bun run typecheck` should pass, and the pre-commit hook that blocks personal details should be on:

```sh
git config core.hooksPath .githooks
```

## Licence

Copyright (c) 2026 vakermit.

Loom Scribe is released under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). You may use, change and share it for any noncommercial purpose: personal play, hobby projects, study, research, and use by charities, schools and public bodies. Keep the licence and the `Required Notice` line in [NOTICE](NOTICE) with any copy you pass on.

Commercial use needs written permission from the author. To ask, open an issue on the project's repository.

The source is public, but this is not an open source licence in the OSI sense: it does not allow commercial use.

## Not yet

Multi-user play, and reaching the app from another machine.
