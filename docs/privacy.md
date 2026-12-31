# Privacy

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
