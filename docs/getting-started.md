# Getting started

## What you need

- [Bun](https://bun.sh) 1.3 or newer. Loom Scribe runs on Bun and uses its built-in SQLite; Node is not needed.
- A model server that speaks the OpenAI chat API. [LM Studio](https://lmstudio.ai) is the default. Any other server with an OpenAI-compatible `/v1` address works through the generic module.
- A model. Anything your machine runs comfortably will narrate. How well it keeps the record is a separate question: see [BENCH.md](../BENCH.md) and `bun run bench`.

## Install and start

```sh
bun install
bun run build
bun run start
```

Then open http://localhost:4747.

`bun run build` builds the web UI once. If you skip it, the server answers with "The web UI has not been built. Run: bun run build".

## Connect your model server

1. In LM Studio, load a model and start the local server (Developer tab, or `lms server start`). Note the context length the model is loaded with.
2. In Loom Scribe, open **Settings**. On a fresh install the button on the first screen is **Settings and import**.
3. Under **Model server**:
   - **Provider**: *LM Studio*, or *OpenAI-compatible server* for anything else.
   - **Base URL**: `http://localhost:1234/v1` for LM Studio. The generic module starts at `http://localhost:8080/v1`; change it to your server's address.
   - **API key**: leave empty for a local server. If you set one it is stored on this machine only and never shown again.
   - **Chat model**: the model that writes the story.
   - **Extraction model**: the model that reads each reply for changes. Leave it on *(same as chat model)* to begin with.
4. Press **Save connection**. **Save and reload models** refreshes the model list after you load a different model.

## Your first world

**Load the sample world** gives you a small lighthouse mystery with characters, places, items and plot threads already on record. The README's [See it remember](../README.md#see-it-remember) walkthrough uses it.

To start your own, choose **New world**:

- **World name**.
- **What should be tracked**: the template. It is fixed once the world exists. See [Worlds](worlds.md#templates).
- **Premise**: where and when the story happens, its tone, and any ground rules. It is sent to the model every turn and you can change it later.

Then, on the **World** tab, add a character for yourself and choose it as **Player character** under **World details**. The scene follows that character and the narrator is told never to act for them.

Last, open **Settings** and set the world's **Context length** to the context length your model is loaded with. Token counts are estimates that err on the high side, so the story will not overflow the model, but a wrong setting wastes room or drops history early.

## The screen

- **Chat**, on the left. Enter sends; Shift+Enter starts a new line. Under each reply are chips for the changes it caused, each with **Undo**.
- **World**: the record. Every field is editable.
- **Review**: changes waiting for your yes or no. A number on the tab shows how many.
- **Log**: the changes made to this world, newest first, each with its status.
- **Saves**: checkpoints.
- **Debug**: what was sent to the model for the selected turn and what the reader made of the reply. The **Debug on / Debug off** button in the header shows or hides it.

## Command line

```
loom-scribe serve [--port 4747] [--data <dir>]
loom-scribe bench [--model <id>] [--base-url <url>] [--verbose] [--data <dir>]
```

From a checkout, `bun run start` is `serve` and `bun run bench` is `bench`. Pass flags after the script name: `bun run start --port 5000`.

| Variable | Meaning |
| --- | --- |
| `LOOM_SCRIBE_PORT` | Port for `serve` when `--port` is not given. Default 4747. |
| `LOOM_SCRIBE_DATA` | Data folder when `--data` is not given. |
| `LOOM_SCRIBE_API_KEY` | API key for the model server. Overrides the one saved in Settings. |
| `LOOM_NO_SECOND_LOOK` | Set to any value to turn off the reader's follow-up question. For measuring; see [How it works](how-it-works.md#the-follow-up-question). |

## Where your stories live

Everything is in one SQLite file, `data/loom-scribe.db` inside the project folder unless you pass `--data`. That covers worlds, the change log, chat history, checkpoints and your connection settings.

- The `data/` folder is ignored by git. So are exported world files (`*.loomscribe.json`).
- To back up one world, export it from **Manage worlds…** in the World menu, or from **Settings** under **Backup**. An export contains the whole story, so keep it somewhere private.
- To back up everything, stop the server and copy the `data` folder.

## Privacy

The server listens on `127.0.0.1` only and refuses requests addressed to any other host name or sent from another site's pages. It makes no network requests of its own except to the model server you configured. There is no telemetry.

## When something is off

| What you see | What to check |
| --- | --- |
| No models in the list | The model server is not running, or the Base URL is wrong. Fix it and press **Save and reload models**. |
| `bench` says "No model chosen" | Pick a chat model in Settings, or pass `--model <id>`. |
| Replies stop mid-thought | Raise **Reply length** in the world's settings. A reply that ends mid-sentence is trimmed back to its last whole sentence. |
| Early events are forgotten sooner than expected | **Context length** is set lower than the model's. |
| The narrator forgets a fact that is on record | Open the Debug tab for that turn. If the entry is marked *dropped* under **Context sent**, raise **World state budget** or the context length. |
| A change was missed | Add it by hand on the World tab. Short replies are read more reliably than long ones. |
| A change is wrong | Press **Undo** on its chip, or reject it under Review. |
| Turns feel slow | Reading the reply is a second model call. Choose a smaller **Extraction model**, or set **Extraction** to *Off* for that world and keep the record by hand. |
