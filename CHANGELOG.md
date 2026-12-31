# Changelog

What changed in each version, newest first. Dates are year-month-day.

## 0.10.0 (2026-12-31)

### Added

- Private worlds on a phone. The computer unlocks them and shares that unlock with one signed-in device from the Remote access page; the password never leaves the computer. Over plain Wi-Fi, sharing asks you to tick that others on the network could read the story. Every lock, from the computer or the phone, ends every share, and so do Stop sharing, turning remote access off and a new link. A shared phone plays but cannot unlock, change the password, or change or copy a private world.

### Security

- A remote device can no longer set the private-worlds password, turn off LM Studio's logging, delete its logs, or let a world past a privacy warning: those are done on the computer.

### Changed

- Looking no longer starts LM Studio. Any `lms` command starts LM Studio in the background when it is closed, so `doctor`, `privacy`, the Models page and Settings now check whether it is running first, and leave it closed when it is. `doctor` then says LM Studio is not open instead of calling your models missing. Starting Loom Scribe with `loom-scribe start`, and loading a model, still start it.
- The model lists in Settings are easier to widen. Each list ends with "Show N more models…", and the switch below them reads "Show every model (N more)" in a bordered box, so the models that fit the card but are not suggested are easy to find.

## 0.9.0 (2026-12-31)

### Added

- **Private worlds.** A world can be made private from its Manage page: it moves into its own file, sealed with AES-256-GCM, and opens only in a tab where the password was given. One password opens them all, a recovery key is the way back in if it is forgotten, and they lock after 30 minutes without use, when locked from the top bar, and when the server stops. While locked, a private world is listed under a name you choose, or not at all. Branches of a private world are private too; deleting one removes it for good. See [Privacy](docs/privacy.md).
- **The gate for private worlds.** Turns in a private world are held back while the model server may keep what it is sent (LM Studio's prompt logging on or unreadable, LM Link on, Ollama's debug log, a server on another computer), with the reason and a way to let them through until the next lock, which stays on screen. Locking waits for a reply still being written, then unloads the chosen models from LM Studio if a private world used them. Loom Scribe's log leaves out what happens inside a private world.
- **Tested with every world private.** `bun run test:private` reruns the suite with every world private, and a canary test plays a private world on a real server and finds none of it in any file the server leaves.
- **Sealed exports and safer restores.** A private world exports only as a sealed `.loomx` file under a password chosen for it, and imports as a private world; plain exports of it are refused. Backups carry the sealed files, a restore keeps private worlds private and leaves out their old plain copies, the privacy panel offers to delete backups that still hold a world in plain form and lists what making it private cannot reach, and the Models page can delete LM Studio's old logs with LM Studio quit.

- **Where your stories may be kept.** `loom-scribe doctor` and the Models page check whether LM Studio writes your prompts to its log files (logging of sensitive data, verbose logging, incoming tokens), how large its log folder is, whether LM Link may run a "local" model on another device, whether the model server is off this computer, and Ollama's and KoboldCpp's debug logging, with the steps to stop each. It reads only settings and file sizes. `loom-scribe privacy --lmstudio-logging off`, or **Turn it off** on the Models page, switches LM Studio's prompt logging off in its settings file, with LM Studio quit and the old file kept. See [Privacy](docs/privacy.md).

## 0.8.0 (2026-12-31)

### Added

- **Import a chat from screenshots.** Add the screenshots of a roleplay played in any app, and a model that reads images (such as GLM-4.6V Flash) copies the chat out of each. The pages are joined where they overlap, you check the chat and say which speaker is you, and the adventure builder plans a world from it whose first session is that chat, so you carry on from where it ends. The pictures go to your model server only and are not kept.
- **Suggested models.** The model lists in Settings show the models the benchmark measured as good that fit your graphics card (read from the card, or set by hand), with what each is best at and how long a reading takes. **Show every model** lists the rest. With nothing measured that fits, a small starter model is suggested in place of an empty list, with how to get it and how to measure your own.
- **The Models page** lists every model on this computer with its size, whether it fits, whether it is loaded, and its benchmark figures, and chooses it for a job. With LM Studio on this computer it loads and unloads models too. Measured models that would fit and are missing are listed with their pages.
- **Measure it.** The Models page runs the reading benchmark on any model, in the background, with progress and a Stop button, loading it alone and putting back what was loaded. The result is kept on this computer and the model lists suggest from it.
- **Slow models are given up on.** A benchmark run, from the app or `loom-scribe bench`, stops when its first 3 readings take longer than 8 minutes together, and the model is marked too slow for play. The limit is a setting on the Models page and `--trial <minutes>` on the command line.
- **Models too large for the card** are left out of the model lists and gathered, closed, at the bottom of the Models page.
- **A world remembers its models.** Playing records the chat and extraction models on the world, next to its own context length, temperature and sampling, and each reply records the model that wrote it. Opening a world set up for other models offers to load its own, at its context length, or to keep the current ones; a model loaded at another context length than the world's is pointed out too.

### Changed

- The adventure builder no longer adds a second entry for a name the plan wrote with words left off ("Barnaby" for "Old Barnaby").

## 0.7.1 (2026-12-29)

### Fixed

- `loom-scribe stop` after a restart with `stop --keep-model` now still unloads the model and stops LM Studio's server when it was `loom-scribe start` that brought them up. Before, the restart found them running, took them for someone else's, and left them up.

## 0.7.0 (2026-12-22)

### Added

- **Looking things up** for the adventure builder: Wikipedia, and a Fandom wiki you name. It finds pages for the names in your sketch; you tick the right ones, and the model plans and writes from them. Entries named in a ticked page are labelled as such, real people get only Wikipedia's first paragraph and no fan wiki, and the pages are credited in the new session's notes. Off until turned on in Settings.
- **Text size** in Settings, under Appearance: Automatic, or 80% to 130% of full size. It is kept for each device on its own, so a phone and a computer can differ.

### Changed

- Text on a phone starts a little smaller (90%). An iPhone's message box stays at 16px so tapping it does not zoom the page.

## 0.6.0 (2026-12-21)

### Added

- **`loom-scribe update` and `loom-scribe upgrade`.** `update` asks GitHub whether there is a newer version (shown as the last release and the commits since, like `0.5.0+5`) and lists what it brings. `upgrade` backs up the database, pulls, installs, builds and runs the doctor; it refuses while the app is running or when you have changed files in the folder.
- **`loom-scribe doctor` checks the install too**: the version, dependencies that no longer match package.json, a web UI older than its source, and where the `loom-scribe` command leads. `doctor --fix` does whichever of the installer's in-folder steps are missing, and nothing when nothing is.
- **Break repeats** (on by default). When the narrator starts to copy six words it has already written, the sixth is swapped for the model's next choice and the reply carries on from there. Speech is left alone. On a 12B model, copies of six words or more in the narration fell from 42 to 88 per 96 replies to 7. See BENCH.md.
- **Presence and frequency penalties** in a world's sampler settings. LM Studio acts on both; it ignores DRY and XTC, which were tried.
- **The adventure builder.** Write a few sentences and the model asks questions back, plans the story (premise, the hidden truth, characters, places, items, plot threads) and writes each entry, then an opening. Every entry says whether it came from your sketch or was invented; facts are kept only when your own words are behind them, and everyone you named gets an entry. Change any entry by hand or by asking; a rewrite keeps what you edited. Nothing goes into a world until you weave it in, as a new world or as a new adventure in one you have. **Keep secrets hidden from me** hides the truth and the secrets for an author who wants to be surprised. See docs/builder.md.

## 0.5.0 (2026-12-21)

### Added

- **Remote access** for one player: a phone or another computer plays here over your network, signed in by a link instead of an account. Turn it on, and see the link and its QR code, at `localhost:4747/admin` or with `loom-scribe admin` (which draws the code in the terminal). It listens on its own port; this computer's page is unchanged. `loom-scribe admin new` makes a new link and signs every device out. Only this computer can manage it. See docs/remote.md, and SECURITY.md for what it exposes.

## 0.4.0 (2026-12-21)

### Added

- **Read it again.** A reply whose reading failed, was given up or never ran (the server stopped first) says so underneath, and one click reads it.
- **Automatic backups.** The app copies its whole database into `data/backups` once a day and keeps the newest seven. Settings lists them and has **Copy now**; `loom-scribe backup` and `loom-scribe restore <file>` work from a terminal, and a restore keeps what it replaced.
- **A bin for deleted worlds.** Deleting a world puts it in the bin on the Manage worlds page for 30 days, with everything in it. **Put back** returns it; **Remove for good** does what Delete used to.
- **Keep replies to the point**, a world setting, on by default. A reply is held to the number of paragraphs the style line names; past it only paragraphs in which somebody speaks stay. Closing paragraphs in which the narrator sums up the mood or tells your character's thoughts are cut. What came off is on the Debug tab. On the 12B model: median reply 213 words to 85, replies closing on the narrator's summing-up 7 of 24 to none, repeated four-word phrases per session 127 to 32 ([BENCH.md](BENCH.md#how-the-narrator-writes)).
- **Openings in the world's voice.** An opening passage written to the reader ("You step into the tavern…"), in a world told in the third person, is reworded once, on the first turn, into the world's person and tense. A rewording is only taken if every spoken line survives word for word and the length holds; the passage as written is kept, and a link under the opening switches between the two.
- **Phrases the narrator leans on.** The Debug tab lists wording the narrator has used in several recent replies ("barely above a whisper"). It is a report and nothing more: asking the narrator for other words was tried and measured, and the phrases it was told to avoid came back about three times as often as phrases it was told nothing about (see BENCH.md).
- **Continue.** Under the newest reply: the narrator carries the scene on without a message from you, and is asked to have someone else make the next move. Replies that follow one another reach the model as one, so chat templates that insist on alternating turns still work.
- **Suggest a move.** Under the message box: three things your character could do or say next, to pick, edit and send. The model sees only the story you have read, not the record, so it cannot give a secret away. Ideas that are instructions ("Ask her about…") or bring in a name the story never showed are passed over. On the 12B model: three usable ideas in 10 of 10 asks, against 4 of 6 before those two checks.
- **Notes.** A tab beside the story for your own notes on a session. They save as you type, go along with an exported session or world, and are never sent to a model: the narrator cannot act on a guess you wrote down.
- **Roll for it.** A link under the message box throws a twenty-sided die for what your character attempts, and the narrator is held to the result: a failure fails, a success succeeds, the middle succeeds at a cost. The number is shown on the reply and kept when you regenerate.
- **Keep in view.** A tick box on any entry pins it, so the narrator is shown it every turn wherever the scene is: the absent character everyone fears, the debt nobody mentions. Twelve to a world; pinned entries are marked in the list and travel with an exported world.
- **Memory meter.** A thin bar under the message box shows how full the model's context was on the newest reply (record, story, room for the reply) and says when older messages have been summarised or left out. It turns amber from 85% and red when nothing is left.
- **The story by its own days.** The Log tab has a second view, By story day: what the record says changed on Day 1, that night, the next morning, across every session of the world. A line opens the exchange it came from.
- **Relationship map.** A link beside Characters on the World tab draws who regards whom, and how, from the Relationships fields the reader keeps up to date. Click a character to open their entry.
- **Export a character as a card.** A link at the foot of a character's entry writes them out as a V2 character card for SillyTavern and similar programs: inside their picture when it is a PNG, as JSON otherwise. What lasts goes in (description, appearance, speech, wants, example lines, the world's lore); the state of the story stays out. Secrets are included, with a second link that leaves them out.
- **Import a SillyTavern chat.** On a world's sessions page, the import button now also takes a SillyTavern chat file (`.jsonl`) and makes a session of it: messages in order, the other swipes of a reply as its other versions, system notes left out. Only the words come across; the record is not changed by them.
- **Share a template.** **Template** on the Manage worlds page downloads a world's setup without its story: its kinds of entry, writing style and settings, and no entries, premise, messages or log. Importing that file makes a new, empty world set up the same way.
- **A light theme.** **Settings → Appearance** switches between dark (still the default), light, and following the device. The choice is kept in the browser.
- `SECURITY.md`: what the app protects (it listens on this computer only, checks where a request comes from, and sends nothing out except your turns to the model server you chose), what it does not, and how to report a fault.
- A GitHub Actions workflow that runs the private-details check, the type check, the tests and the build on Linux, Windows and macOS. It has never run: there is no remote repository yet.
- `bun run speed`: times the app's own work in worlds of 100, 1,000 and 5,000 entries, with no model involved. Figures and findings are in BENCH.md under "A large world".
- **Admitted.** A secret a character says aloud moves to a new Admitted list on their entry. From the next turn the narrator is told it has been said and is not to be taken back, and a reply that denies it is written again once. Take the line out of Admitted to make it hidden again. The reader finds most admissions and not all (about six in seven on test replies); figures and known errors are in BENCH.md.

### Changed

- **A limit on how long a reading may take** (Settings, 120 seconds unless you change it). A model that thinks for minutes and answers nothing no longer holds the turn; the reading is given up and the story goes on.
- **Narrow screens.** On a phone the top bar is two rows (name and buttons, then the world and session menus side by side), the story uses the full width, and the links in a section's heading move under it as a row and no longer break in two. The links under the message box have space between them.
- Very large worlds: the reader's list of known names stops at 4,000 characters (it had no limit, and at 2,000 entries was larger than a small model's context), and a follow-up question offers at most 40 names to choose from.
- The Debug record keeps the title and size of a section left out of the prompt, not its text. Stored turns and exports are smaller in large worlds.
- Keep the story moving: the request to let something give is also sent when two of your last three messages came back to something a character in the scene is hiding, whether or not they were questions. It is not sent within three replies of an admission.

### Fixed

- Asking for another reply no longer loses the one you had when the model server fails or you stop before the first word.
- The single-file program's `doctor` no longer reports on Bun, dependencies and the UI build, none of which it has.
- A reply that addresses your character as "you" in a third-person world is written once more, as a reply in the wrong tense already was; one rewrite covers both. After a second-person opening passage the 12B model wrote "you" in 24 of 24 replies before and 9 of 24 after.
- The request to let something give is still sent when the record has lost track of where the character you are talking to is: whoever the newest reply names counts as present for it.

## 0.3.0 (2026-12-20)

### Added

- **Find.** A tab that searches a world's sessions, record and log at once, and jumps to the message or opens the entry.
- **Save as story.** Any session downloads as a Markdown file that reads as prose, with nothing of the record or the prompts in it.
- **Branch tree.** A branched world remembers which world and checkpoint it came from. The world list, the Manage page and the Saves tab show branches under their parent.
- **Custom types can link and can hold established facts.** A field of your own type can point to a character, a place or another entry, and can be marked as a fact the story must not contradict.
- **Ollama and KoboldCpp** as named model servers beside LM Studio, with their own model lists and context lengths.
- **Text-completion route on the proxy** (`POST /v1/completions`), for frontends that build the whole prompt themselves.
- **Room to think on the proxy.** A reasoning model called through the proxy is given the same thinking allowance the app gives it, and is asked once more when a reply came back as thinking alone.
- **Sampler settings per world:** top P, top K, min P and repeat penalty.
- **Character portraits,** taken from PNG character cards or added by hand, shown in the record and above the story.
- **Lorebooks.** SillyTavern world-info files, character books, NovelAI and Agnai lorebooks import as lore.
- **Openings.** A card's alternate greetings are kept, and a new session can start from any of them.
- **Time.** The record keeps the day and the time of day, and the reader moves them on when the story does.
- **Who answers.** Choose which character speaks in the next reply.
- **Edit any message** where it stands, your own or the narrator's.
- **Reply versions.** Regenerating keeps the earlier versions, with arrows to go back, and takes an optional hint.
- **One-off direction** for the next reply only.
- **Recall by meaning,** with an embedding model from LM Studio, beside recall by matching words.
- **Characters make a move** when the player holds back, acting on what they want.
- **Drafts for older worlds.** The World tab offers to draft what characters made before 0.2.0 are missing, for review.
- **An installer and a command.** `install.ps1` and `install.sh`, and `loom-scribe start`, `stop`, `open`, `status` and `doctor`. The doctor checks that LM Studio is there and has the models the app needs.
- **Single-file build.** `bun run build:exe` makes one program file with the web UI inside it, for a machine with no Bun.

### Changed

- A recalled passage is shown to the narrator as settled fact, not as a quotation to continue.
- The reader was tested on long replies it was never tuned on, and still reads them whole.
- The Find tab shows dates by your own clock, as the Manage pages do.
- The README and the docs have pictures of the app.
- The reader drops a reported contradiction that does not name what the text has instead. This cuts needless rewrites with models that reason before they answer.
- Benchmark: the Gemma 4 and Qwen3 rows were measured again with the thinking allowance in place, and the benchmark now says how many unasked-for proposals were about a newcomer, a known entry or a false conflict.

## 0.2.0 (2026-12-20)

### Added

- **Recall.** Earlier passages that bear on the player's newest message are brought back into view.
- **Branches.** Start a second world from a save, or from where the story stands.
- **Example lines.** Each character can carry lines for the narrator to take the voice from.
- **Types of your own.** A world can define entity types beyond the built-in ones.
- **Room to think.** A reasoning model is given room to finish its answer, both when it writes and when it reads.

### Fixed

- A reply now ends where the narrator starts giving the player a spoken line.
- Character cards written the way older tools and the V3 spec write them are read correctly.
- The server stays up when a proxy client hangs up mid-reply.

## 0.1.1 (2026-12-20)

### Fixed

- The narration keeps to the tense the world's style asks for.

## 0.1.0 (2026-12-20)

First version.

- A local server and web app that sit between you and LM Studio and keep a record of the world: characters, places, items, plot threads and lore.
- After each reply a reader model notes what changed. Safe changes are applied; risky ones wait for review. Every change is in a log and can be undone.
- Contradictions with the record are caught, and a reply that plainly contradicts an established fact is rewritten.
- Templates for different kinds of world, a rolling story summary for long sessions, checkpoints, and world export and import.
- SillyTavern character cards import as characters (JSON and PNG, V1 to V3).
- An OpenAI-compatible proxy, so another frontend can use the record.
- Manage pages for worlds and sessions.
- A benchmark of how well eight local models keep the record.
