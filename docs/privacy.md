# Privacy

## Private worlds

A world can be made **private**: it is moved out of the main database into a file of its own, locked with a password, and opened only in a browser tab where the password was given.

- **Set a password** on a world's Manage page, under **Make it private**. One password opens every private world. A few words in a row make a good one; it must be at least 10 characters.
- **Keep the recovery key.** It is shown once, when the password is set, and you type part of it back. If the password is forgotten, the recovery key is the only other way in: nobody, including Loom Scribe, can open a private world without one of them.
- **Unlock** from the top bar, or by choosing a locked world in the world list. The unlock lasts for that tab: closing the tab ends it. **Lock private** closes every private world, in every tab. They also lock after 30 minutes without use, and when `loom-scribe stop` ends the server.
- **While locked**, a private world is listed under a name you choose ("Private world" unless you change it), or not listed at all if you tick **Leave it out of the list while locked**.
- **Make it not private** moves it back into the main database. **Deleting** a private world deletes it for good; it does not go to the bin.
- A **branch** of a private world is private too, in a file of its own.

How it is kept: each private world is a SQLite database sealed with AES-256-GCM under its own random key, in `data/private/<id>.loomw`. While unlocked it is read into memory and sealed back to its file a few seconds after each change; the version before is kept as `.bak`. The world keys are sealed with a shelf key, and the shelf key with a key made from your password by scrypt (and again from the recovery key). When a world is made private, the main database overwrites the deleted rows and is compacted, so its story is not left in free pages or the write-ahead log. Requests about a private world need this tab's unlock, sent as a header rather than a cookie, and must come from Loom Scribe's own page, port and all.

**The gate.** A private world's turns, and anything else that would send its story to the model (the builder, suggestions, recall by meaning), are held back while the model server may keep what it is sent: LM Studio logging prompts or replies, or settings that could not be read; LM Link on; Ollama with `OLLAMA_DEBUG`; or a model server on another computer. The dialog says which, and **Send anyway until I lock** lets them through until you next lock; a note above the story says so meanwhile. Plain worlds are never held.

**Locking** waits for a reply still being written, so that it is sealed too. If something from a private world was sent to the model since the last unlock, locking also unloads the chat, reading and recall models chosen in Settings from LM Studio, which keeps what it was sent in memory while a model stays loaded. While a request runs inside a private world, Loom Scribe's own log says only that something happened there, never what.

**Leaving a private world.** A private world is never exported in plain form: on the Manage page its **Export sealed** asks for a password for the file, and the file (`loom-world-<date>.loomx`, a name that says nothing about the world) opens only with it, on any computer with Loom Scribe. Importing a `.loomx` file brings it in as a private world. Its session exports, template and character cards are refused while it is private; make it not private first to share them.

**Backups** made from now on carry the private worlds' sealed files beside the main database, still sealed. Backups made before a world was private hold it in plain form: its privacy panel counts them and offers to delete them. **Restoring** a backup (`loom-scribe restore`) keeps every private world private: a world that is private now is left out of the restored copy, whatever the backup held, and a private world deleted since comes back from the sealed copy beside the backup.

**LM Studio's old logs** can be deleted from the Models page, with LM Studio quit fully, once you are sure you no longer want them. Loom Scribe never opens them.

**How it is tested.** `bun run test:private` runs the whole test suite again with every world made private, and fails on anything that breaks other than the refusals listed above. The canary test runs a real server in a scratch folder, plays a private world with a word found nowhere else, makes a backup, searches, exports it sealed, locks and stops, then searches every file left in the folder (the database, its journal, the backups, the sealed files and the log) for that word and the world's names. None may be found.

What it protects: copies of your data folder (a backup drive, a synced folder, a copied file) and a person opening Loom Scribe on your computer without the password. What it does not: anyone using your computer account while the worlds are unlocked, programs running as you, and the model server, which is sent the story with every turn (see below). For someone who shares your computer, a separate Windows or macOS account is the real wall. Copies made before a world was made private (backups, downloaded files) are not changed. Private worlds are unlocked only on the computer Loom Scribe runs on. A phone signed in over [remote access](remote.md) opens them only while that computer shares its unlock with it (see [Private worlds on a phone](remote.md#private-worlds-on-a-phone)), and the OpenAI-compatible proxy refuses them.

## Where your stories may go

Loom Scribe keeps your worlds in one database on this computer and sends nothing to anyone but the model server you choose (and, only when you turn it on, Wikipedia or a Fandom wiki for the adventure builder's lookups). The model server is the part to look at: with every turn it is sent the world's record, the story so far and what you typed.

## What the model server may keep

**LM Studio** can write every prompt it is sent to log files on disk, in plain text, in `.lmstudio/server-logs` in your home folder. That happens when, in its Developer section, logging of sensitive data (prompts and replies) or verbose logging is on. Logging of incoming tokens writes the model's replies too. LM Studio also keeps the latest log lines in memory, shown in its Developer section, until it is quit, and any program on your account can watch prompts as they arrive with `lms log stream`.

**LM Link**, when it is on, can run a model at `localhost:1234` on another of your devices, so a server that looks local may send your prompts elsewhere.

**Ollama** logs what it is sent when `OLLAMA_DEBUG` is set. **KoboldCpp** prints every prompt when started with `--debugmode`.

**A server on another computer** receives every prompt. That is fine for a server of your own; the owner of any other can read and keep what you play.

## The check

`loom-scribe doctor`, and the Models page under **Where your stories may be kept**, look for each of these:

- whether LM Studio logs prompts, verbose output or the model's replies, read from its server settings (`.lmstudio/.internal/http-server-config.json`). A setting that cannot be read is reported as not known, never as off;
- how large LM Studio's log folder is and where it is, from the files' sizes alone;
- whether LM Link is on, from `lms link status`. It counts as off only when LM Studio says so;
- whether the model server's address is on this computer;
- `OLLAMA_DEBUG` for Ollama, and a reminder about `--debugmode` for KoboldCpp.

Loom Scribe reads those settings and sizes and nothing else: it never opens the logs. The only change it makes to another program is the one below, and only when you ask.

## What to do

1. Turn LM Studio's prompt logging off. The switches may be hidden until LM Studio's Developer Mode is on (Settings, Developer). The simpler way: quit LM Studio fully, from its window and from its icon by the clock, then run `loom-scribe privacy --lmstudio-logging off`, or use **Turn it off** on the Models page. That sets logging of sensitive data, verbose logging and logging of incoming tokens to off in LM Studio's server settings file (`.lmstudio/.internal/http-server-config.json`), keeps the file as it was beside it (ending in `.before-loom-scribe`), and is refused while LM Studio runs, as LM Studio writes its settings back when it closes. Opening LM Studio again also clears the lines it kept in memory.
2. Decide about the old logs. Those written while prompts were logged hold your stories. To remove them, quit LM Studio fully and delete what is in its `server-logs` folder. Deleting is not wiping: copies may stay in the recycle bin, in OneDrive or in backups of your home folder.
3. If LM Link is on and you want every prompt to stay on this computer, run `lms link disable`.
4. Run `loom-scribe privacy` (or `loom-scribe doctor`) again to see the result.

Your own Windows or macOS account, and full-disk encryption (BitLocker or FileVault), protect the database and LM Studio's folders from anyone who does not sign in as you.
