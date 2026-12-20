# Loom Scribe

**The world remembers.**

Loom Scribe is a local roleplay engine for people who run language models on their own machine. It sits between you and your model server and keeps a database of the story world: who the characters are, what they look like, where they are, who holds what, and which plot threads are open. Every reply is read for changes, the record is updated, and the relevant parts of the record go back into the model's context on the next turn.

Chat frontends usually treat consistency as prompt text you maintain by hand. Loom Scribe treats it as data: every change is an entry in a log you can inspect, undo, or approve.

Status: early (v0.1). It runs, it is tested, and it is still changing.

## What it does

- **Tracks world state by itself.** After each reply, a second model call reads the exchange and proposes changes as schema-constrained JSON. Each proposal is checked against the world before it is saved: the entity must exist, the field must be one the template allows, references must resolve, and the quoted evidence must appear in the text.
- **Shows its work.** Changes appear as chips under the reply that caused them. Every one can be undone. Risky changes (a death, a deletion) and low-confidence ones wait in a review queue.
- **Catches contradictions.** If a reply gives a character the wrong eye colour or has the wrong person holding an item, the reply is regenerated once with the fact restated. Softer slips become a quiet reminder on the next turn.
- **Budgets the context.** The scene, the characters in it and active plot threads go in first. Entities elsewhere are added when the story mentions them. Lower priorities are shortened or dropped to fit a token budget, and a debug view shows what was sent.
- **Stays on your machine.** The server listens on localhost only and refuses requests from other sites. Worlds and chat history live in a local SQLite file that git ignores.

## Requirements

- [Bun](https://bun.sh) 1.3 or newer
- A model server with an OpenAI-compatible API. [LM Studio](https://lmstudio.ai) is the default; llama.cpp server, Ollama, KoboldCpp and others work through the generic module.

## Quick start

```sh
bun install
bun run build
bun run start
```

Open http://localhost:4747, pick your model in Settings, and load the sample world to try it.

Set the world's context length (Settings) to match the context length your model is loaded with. Token counts are estimated, and the estimate errs on the high side.

For development, `bun run dev` runs the API server and the Vite dev server together at http://localhost:5173.

## How well does my model read a story?

Extraction quality depends on the model. Measure it before you build a world on it:

```sh
bun run bench
bun run bench --model <model-id> --verbose
```

This runs a set of sample exchanges through the extractor and reports how many expected changes were found, how many contradictions were caught, and how many unasked-for changes were proposed. You can set a separate, smaller model for extraction in Settings so reading replies does not slow the story down.

## Templates

A world is created from a template that decides what is tracked.

| Template | Tracks |
| --- | --- |
| Full RPG | Characters, locations, items, plot threads, lore. Who is where and who holds what. |
| Characters + Narrative | Characters, plot threads, lore. No map or inventory to maintain. |

Templates are plain data in `src/server/templates.ts`. Each field says whether the extractor may change it, whether it is a hard fact, and what happens when the story contradicts it.

## Using another frontend

Loom Scribe also serves an OpenAI-compatible endpoint. Point another chat frontend at `http://localhost:4747/v1` and the world record is added to each request, with replies read for changes afterwards. Choose which world with an `x-loom-world` header (id or name); with a single world it is used automatically.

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

`bun test` and `bun run typecheck` should pass. To block commits that contain home-directory paths, email addresses, keys or local data files, enable the hook once:

```sh
git config core.hooksPath .githooks
```

Personal terms of your own can go in `.private-patterns`, one regular expression per line. That file is ignored by git.

## Not yet

Long-session summarization, retrieval over old history, tool-calling extraction, custom entity types, and multi-user play.
