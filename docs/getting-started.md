# Getting started

## What you need

- [Bun](https://bun.sh) 1.3 or newer. Loom Scribe runs on Bun and uses its built-in SQLite; Node is not needed.
- A model server that speaks the OpenAI chat API. [LM Studio](https://lmstudio.ai) is the default. Ollama and KoboldCpp can be chosen by name, and any other server with an OpenAI-compatible `/v1` address works through the generic module.
- A model. Anything your machine runs comfortably will narrate. How well it keeps the record is a separate question: [Choosing a model](models.md) suggests one for your graphics card, and [BENCH.md](../BENCH.md) has the measurements.

## Install

From the folder you cloned or unpacked:

| System | Command |
| --- | --- |
| Windows (PowerShell) | `.\install.ps1` |
| macOS, Linux | `./install.sh` |

The installer:

1. Checks for Bun. If it is missing it offers to run Bun's own installer, and stops if you say no.
2. Installs the dependencies and builds the web UI.
3. Creates a `loom-scribe` command in Bun's bin folder (`~/.bun/bin`, or `~/.local/bin` on a system where Bun lives elsewhere), and tells you if that folder is not on your PATH.
4. Checks LM Studio: that its command-line tool is there, and that there is a chat model on disk. With none, it offers to download one through LM Studio (`lms get`); with some but none chosen, it lists them and asks which should narrate.
5. Prints the same report as `loom-scribe doctor`.

It asks before installing Bun and before downloading a model, and does neither with `-Yes` (`--yes`). `-NoCommand` (`--no-command`) skips step 3. `-Uninstall` (`--uninstall`) removes the command and nothing else: your stories stay in the `data` folder.

If PowerShell refuses to run the script, start it with `powershell -ExecutionPolicy Bypass -File .\install.ps1`.

To do it by hand instead: `bun install`, `bun run build`, and then `bun src/cli.ts` wherever this guide says `loom-scribe`.

## Start, stop, check

| Command | What it does |
| --- | --- |
| `loom-scribe open` | Starts the app if it is not running, and opens it in your browser. |
| `loom-scribe start` | Starts the app in the background at http://localhost:4747. With LM Studio it also starts LM Studio's server and loads the chosen models (chat, reader, and the recall model if one is set), if they are not already up. `--no-model` leaves the model server alone. |
| `loom-scribe stop` | Stops the app and undoes what `start` did: it unloads the models `start` loaded and stops LM Studio's server if `start` was what started it. Anything that was already running is left running. `--keep-model` leaves the models too. |
| `loom-scribe status` | Says whether the app is running, and where. |
| `loom-scribe doctor` | Checks what the installer sets up and what the app needs: Bun, the version you have, the dependencies and whether they match package.json, the web UI build and whether it is older than its source, the `loom-scribe` command, the data folder, the port, LM Studio, the models on disk, and whether the chosen model is loaded with enough context for your worlds. Each problem comes with what to do about it. It changes nothing, so run it as often as you like. Exits non-zero when something has to be fixed. |
| `loom-scribe doctor --fix` | Also does the installer's steps for this folder that are missing or out of date, and only those: installs the dependencies, builds the web UI. Run twice, the second run does nothing. It never installs Bun, downloads a model or touches your PATH. |
| `loom-scribe update` | Asks GitHub whether there is a newer version, and lists the commits it brings. The version reads as the last release and the commits since it: `0.5.0+5` is five commits after 0.5.0. Changes nothing. |
| `loom-scribe upgrade` | Gets the newer version: backs up the database (as a backup marked `upgrade`), runs `git pull`, installs the dependencies, builds the web UI, then runs `doctor` from the new version. Stop the app first. It will not pull over files you changed in this folder, or over commits of your own. Your stories in `data` are never touched by git. |
| `loom-scribe setup` | The installer's last step by itself: offers a model download when there is none, and a choice of narrator when none is chosen. |
| `loom-scribe serve` | Runs the app in the terminal until you press Ctrl+C. Nothing is started or stopped for you. |
| `loom-scribe admin` | Remote access, for playing from your phone: says whether it is on and shows the link and its QR code. `admin on`, `admin off`, and `admin new` for a new link. See [Remote access](remote.md). |

`start.cmd` and `stop.cmd` (Windows, double-click) and `start.sh` and `stop.sh` do the same as `loom-scribe open` and `loom-scribe stop` without the command being installed.

All of them take `--data <dir>` for a data folder other than `data`, and `start`, `open`, `doctor` and `serve` take `--port <number>`. `update` and `upgrade` need a copy made with `git clone`; a downloaded zip or the single-file program gets newer versions from the [releases page](https://github.com/vakermit/loom-scribe/releases). A background server writes its output to `loom-scribe.log` in the data folder. `stop` only ever stops a server that `start` started from the same data folder; one run with `serve` is stopped in its own terminal.

A model is loaded with the largest context length any of your worlds is set to (8192 if none is larger). With a model server other than LM Studio, or LM Studio on another machine, `start` and `stop` leave the model server alone and `doctor` only checks that it answers and offers the chosen model.

## Connect your model server

1. `loom-scribe start` does this step for LM Studio once a model is chosen. The first time, or by hand: in LM Studio, load a model and start the local server (Developer tab, or `lms server start`). Note the context length the model is loaded with.
2. In Loom Scribe, open **Settings**. On a fresh install the button on the first screen is **Settings and import**.
3. Under **Model server**:
   - **Provider**: *LM Studio*, *Ollama*, *KoboldCpp*, or *OpenAI-compatible server* for anything else.
   - **Base URL**: filled in when you choose a provider: `http://localhost:1234/v1` for LM Studio, `http://localhost:11434/v1` for Ollama, `http://localhost:5001/v1` for KoboldCpp. The generic module starts at `http://localhost:8080/v1`; change it to your server's address.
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

![The story on the left, the World tab on the right](images/story.png)

- **Chat**, on the left. Enter sends; Shift+Enter starts a new line. Under each reply are chips for the changes it caused, each with **Undo**.
- **World**: the record. Every field is editable.
- **Review**: changes waiting for your yes or no. A number on the tab shows how many.
- **Log**: the changes made to this world, newest first, each with its status.
- **Find**: searches this world's sessions, record and log at once.
- Under the message box, a thin bar marked **Memory** shows how full the model's context was on the newest reply, and says when the oldest messages have stopped being sent word for word. Click it for the breakdown: the record and rules, the story so far, the room kept for the reply.
- **Notes**: your own notes on this session: who said what, what you suspect. They save as you type, travel with an exported session or world, and are never shown to the narrator or the reader.
- **Saves**: checkpoints.
- **Debug**: what was sent to the model for the selected turn and what the reader made of the reply. The **Debug on / Debug off** button in the header shows or hides it.

![The Log tab: every change with where it came from and an Undo](images/log.png)

## Command line

```
loom-scribe serve [--port 4747] [--data <dir>]
loom-scribe backup [--data <dir>]
loom-scribe restore <backup file> [--data <dir>]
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
- **Everything is copied once a day without your asking.** When the app starts, and daily while it runs, it copies the whole database into `data/backups` and keeps the newest seven. **Settings** lists them under **Copies of everything** and has a **Copy now** button; `loom-scribe backup` does the same from a terminal.
- To go back to a copy, stop the app and run `loom-scribe restore <file>`, with a name from that list. What was there before is kept as a backup of its own (`…-before-restore.db`), so a restore can be undone the same way.
- The copies sit on the same disk as the original. For a copy that survives the disk, stop the server and copy the `data` folder somewhere else.

## Privacy

The server listens on `127.0.0.1` only and refuses requests addressed to any other host name or sent from another site's pages. It makes no network requests of its own except to the model server you configured, and, only if you turn on looking things up for the adventure builder, to Wikipedia and the Fandom wiki you name. There is no telemetry.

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
