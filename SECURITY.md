# Security

Loom Scribe is a program you run on your own computer, for yourself. This page says what it protects, what it does not, and how to report a fault.

## What it is built to keep in

Stories written with it are private, and often not something their owner wants seen. The design follows from that:

- **It listens on this machine only, unless you turn on remote access.** The server binds `127.0.0.1`. It also refuses any request whose `Host` is not `localhost`, `127.0.0.1` or `[::1]`, and any request whose `Origin` is another site. That keeps other computers on your network out, and keeps a web page open in your browser from reading or changing your worlds.
- **It calls nobody but your model server.** The app makes no requests of its own apart from those to the model server set under **Settings**. There is no telemetry, no update check and no account.
- **Everything is in one folder.** Worlds, sessions, messages, settings, daily copies and the server's own log live in the data folder (`data/` beside the program unless `LOOM_SCRIBE_DATA` or `--data` says otherwise). The app writes nowhere else; files you export go where your browser saves them.
- **An API key is never handed back.** A key for a hosted model server is stored in the database and used for requests to that server. The settings the page receives say only whether one is set.
- **Imported files are data.** Character cards, lorebooks, chats, world files and template files are parsed with size limits and nothing in them is run. A card's own system prompt and post-history instructions are ignored. The text written into a PNG card is stripped before the picture is kept.

## What it does not protect against

- **Other people and programs on the same computer.** There is no login. Anything that can reach the port from this machine, or read the data folder, can read and change everything. The database is not encrypted, and the API key in it is stored as plain text.
- **The model server you point it at.** Your story, the record and your messages are sent to it on every turn. With LM Studio, Ollama or KoboldCpp on this machine they stay here. If you set a hosted address, they go to that company, under its terms.
- **What you export.** A world file, a session file, a story export and a backup hold the whole text of the story. A character card holds that character's secrets unless you export it without them. A template file holds only kinds of entry, writing style and settings.
- **What an imported file says.** The words in a card, lorebook or chat are shown to the narrator as part of the story, so a file from a stranger can steer the writing or carry text you would not have chosen. It cannot run anything or reach outside the world it was imported into. Read what you import.
- **Remote access, once you turn it on.** It listens on a second port on every network address the computer has, and lets in any device that has the link ([how it works](docs/remote.md)). The link is the only key: whoever has it can read and change every story. On a home network the traffic is not encrypted, so anyone who can watch that network can read it. Only this machine can turn it on, show the link or make a new one.
- **Opening the main port to a network.** Putting port 4747 behind a tunnel or a reverse proxy removes the first protection on this page, and there is no login behind it. The server's `Host` check will refuse such requests; do not work around it. Use remote access and its own port instead.

## What counts as a fault worth reporting

- A way to reach the API from another machine without the remote access link, or from another site's page.
- A way for a remote device, signed in or not, to turn remote access on or off, read the link or make a new one.
- A way to read or write a file outside the data folder through the API or an imported file.
- A way for an imported file to run code, or to change a world other than the one it was imported into.
- The API key, or any story text, leaving the machine other than in requests to the configured model server.
- A dependency with a known fault that this program's use of it exposes.

Not faults of this kind: what a model chooses to write; someone with access to your user account reading your data folder; faults in the model server itself.

## Reporting

Please do not open a public issue for something that could be used against other people's stories. Use the repository's private reporting instead: the **Security** tab, then **Report a vulnerability**. Say which version (`loom-scribe --version`), what you did, and what happened. Leave your own story text out.

Fixes go into the newest release. Older versions are not patched.

## Keeping the repository clean

The pre-commit hook (`git config core.hooksPath .githooks`) and the same check in CI block home-directory paths, email addresses, keys and data files from being committed. See [CONTRIBUTING.md](CONTRIBUTING.md).
