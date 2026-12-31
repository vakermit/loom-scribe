# API and proxy

The web UI talks to the server over a small JSON API. You can use the same API from scripts, and other chat frontends can use the OpenAI-compatible endpoint.

All addresses are on `http://localhost:4747` unless you changed the port. The server answers on localhost only and refuses requests that come from another site's pages. There is no authentication there, because nothing outside your machine can reach it.

With [remote access](remote.md) on, the same API is also on the remote port (4748 unless changed), and there every route under `/api` and `/v1` needs the key from the link: as the cookie a signed-in browser sends, or as `Authorization: Bearer <key>`. Without it the answer is 401 with `{ error, signIn: true }`. The routes under `/api/remote` answer only on this machine, except `/api/remote/pair`. So do unlocking, setting or changing the password, making a world private or not, sealed export and import, old backups and the privacy actions (403 from a remote device). A private world answers a remote device only while this computer shares its unlock with it, and 423 otherwise.

Errors come back with an HTTP status and a JSON body of the form `{ "error": "what went wrong" }`. The API is at version 0.1 and may change.

## The OpenAI-compatible endpoint

Point another frontend at:

```
http://localhost:4747/v1
```

| Route | What it does |
| --- | --- |
| `POST /v1/chat/completions` | Adds the world record to the request, sends it to your model server, returns the answer unchanged, then reads the reply for changes |
| `POST /v1/completions` | The same for a frontend in text-completion mode, which sends one finished prompt: the record is written into the prompt. See *Text completion* below |
| `GET /v1/models` | Passed straight through to your model server |

How it behaves:

- **Which world.** Send an `x-loom-world` header with a world's id or name. Without it, the world chosen under **World for the proxy endpoint** in Settings is used, and failing that the only world if there is exactly one. If no world matches, the request is passed through with nothing added.
- **Extraction off.** If the world's Extraction setting is off, the record is still added but the reply is not read.
- **Which model.** The `model` in the request is used. Leave it out, or send `loom-scribe`, to use the chat model from Settings.
- **What is added.** One system message: the client's own system messages first, then Loom Scribe's frame, world state and narration rules. The client's chat turns are sent as they are.
- **Streaming** works. The reply is passed to the client as it arrives, and read for changes once the client has received all of it.
- **Message shapes.** Content may be a string or a list of parts (`[{ "type": "text", "text": "…" }]`, with images beside it). `developer` messages are treated as system messages. Tool calls and tool results are passed on untouched and are not read as story. Other request fields (`temperature`, `stop`, `stream_options` and the rest) go to the model server as sent.
- **A client that hangs up** part-way stops the model server, and the unfinished reply is not read for changes.
- **Thinking** that a model writes into its answer between `<think>` tags is passed on to the client and left out of what is read. It is passed on the same way when the server sends it apart, as `reasoning_content`.
- **Room to think.** A reasoning model's thinking is charged to the same limit as its answer, so a client that asks for 300 tokens can get back 300 tokens of thinking and no answer. The proxy adds what the model is known to spend thinking to the client's `max_tokens` (or `max_completion_tokens`), as Loom Scribe's own chat does, and learns that figure from every reply that passes through. When a reply comes back with thinking and no answer, the request is sent once more with room, and the client receives that reply in the place of the empty one. In a streamed reply the client sees the first try's thinking, then the second try's thinking and answer, and one ending. A reply can therefore run somewhat longer than the limit the client set. Nothing is added when the client sets no limit, or for a model that does not think.
- **Contradictions** become reminders on the next request. The proxy never rewrites a reply, because the client already has it.

### Text completion

Some frontends build the whole prompt themselves, chat format and all, and send it as one string to `POST /v1/completions`. The proxy serves that route too. Chat completion remains the better choice when the frontend offers both, because there the proxy can tell the turns apart for certain.

- **Where the record goes.** Into the prompt, where the model's chat format expects such text: straight after the system heading when the prompt opens with one (ChatML, Llama 3, Mistral's `[SYSTEM_PROMPT]`, Gemma, Phi), otherwise at the head of the first turn, otherwise at the very top after any opening token. The rest of the prompt is sent as it came.
- **Who is in view.** Judged from the last 3,000 characters of the prompt, where the newest turns are.
- **Reading the reply.** The reader is given the reply and the player's newest turn, found by the format's own markers (ChatML, Llama 3, Mistral `[INST]`, Gemma, Phi, Alpaca). In a prompt of any other shape, such as plain `Name:` lines, it is given the reply alone.
- **What is passed through untouched.** A request whose `prompt` is a list of several strings or of token numbers, and any request when no world matches.
- **Everything else** is as for chat: which world, which model, streaming, hang-ups, room for a thinking model, reminders after a contradiction.
- **Your model server must serve `/v1/completions` itself.** LM Studio, llama.cpp and KoboldCpp do. If it does not, its error is passed back as it is.

With the sample world and a 12B model in LM Studio, a ChatML prompt asking for a character's looks got them as the record has them in 12 replies of 12 through this route (6 plain, 6 streamed), against 1 of 6 when the same prompt went straight to the model server.

The endpoint has been exercised against a real model with requests shaped the way OpenAI-style clients send them (the model list, plain and streamed replies with usage, content parts, a hang-up mid-stream). It has not been tried with a particular third-party frontend installed.

What the proxy does not do, because the client owns the chat: trim history to fit the context, keep a running summary, tidy replies, or show chips. Open Loom Scribe's own UI beside the other frontend to see the record and the log change.

## Worlds

| Route | Body | Returns |
| --- | --- | --- |
| `GET /api/worlds` | | Every world |
| `POST /api/worlds` | `{ name, templateId, premise?, style? }` | A world view. The new world has one empty session. |
| `POST /api/worlds` | `{ sample: true, opening?: true }` | The sample world. `opening` starts its session with a written scene. |
| `GET /api/worlds/:id` | | A world view |
| `PATCH /api/worlds/:id` | Any of `name`, `premise`, `style`, `playerId`, `settings` | A world view. `settings` is merged, so send only what changes. |
| `DELETE /api/worlds/:id` | | `{ ok }`. Puts the world in the bin: it leaves every list and keeps everything in it for 30 days. With `?forever=1` it is removed for good, from the bin or straight away. |
| `GET /api/bin` | | `{ worlds, days }`: deleted worlds, newest first, each with `world`, `deletedAt`, `sessions`, `messages` and `daysLeft` |
| `POST /api/worlds/:id/restore` | | The world view. Takes a world out of the bin. |
| `GET /api/worlds/:id/export` | | The world as a `.loomscribe.json` download |
| `GET /api/worlds/:id/template` | | A file download: the world's setup without its story. `{ format: "loom-scribe-template", version: 1, name, templateId, style, settings }`, where `settings` leaves out openings and pins. |
| `POST /api/worlds/from-template` | `{ template, name? }`, where `template` is such a file | A world view of a new world set up as the file says, holding only the clock and one empty session. Unknown settings and settings of the wrong kind are dropped. 400 when it is not a template file. |
| `POST /api/worlds/import` | An exported bundle | A world view of the new world |
| `POST /api/worlds/:id/reset` | `{}` | A world view. Every session is removed, the record returns to how it was set up, and one session is left. An automatic checkpoint is saved first. |
| `GET /api/overview` | | Every world with its sessions: `[{ world, sessions: [{ session, messages, lastAt }] }]` |
| `GET /api/templates` | | The built-in templates with every field definition |

A **world view** is `{ world, template, entities, pending, sessions }`: the world and its settings, its template, the current record, the changes waiting for review, and its sessions.

## The record

| Route | Body | Returns |
| --- | --- | --- |
| `POST /api/worlds/:id/changes` | `{ changes: Change[] }` | `{ events }` plus a world view |
| `POST /api/worlds/:id/types` | `{ label, plural?, always?, discover?, fields: [{ label, kind?, options?, hint?, track?, refType?, hard? }] }`. `kind` is `text` (default), `list`, `enum` or `ref`; an enum needs 2 to 12 `options`. A `ref` is a link to one entry of the type named in `refType`, and a `list` with a `refType` is a list of links; `refType` is a built-in type other than `lore` and `clock`, another of the world's own types, or `self`. `hard: true` makes the field an established fact. Add `id` to replace the definition of a type the world already has. | A world view. The type's id is its label in lower case with nothing between the words; field keys use underscores. 400 with the reason if the type cannot be made, 409 if the name is taken. |
| `GET /api/worlds/:id/upgrade` | | `{ gaps: [{ entityId, name, missing }] }`: characters lacking pronouns, wants, example lines, or with a secret in one block. Fields with a draft already waiting are left out. |
| `POST /api/worlds/:id/upgrade` | | Has the model draft what is missing. `{ drafted, failed, ... }` and a world view; the drafts are pending events with source `draft`. |
| `DELETE /api/worlds/:id/types/:typeId` | | A world view. 409 while the type still has entries, or while another type links to it. |
| `GET /api/worlds/:id/events?limit=200` | | The newest entries of the log. 200 is the default. |
| `POST /api/events/:id/undo` | | `{ event }` plus a world view |
| `POST /api/events/:id/redo` | | the same |
| `POST /api/events/:id/accept` | | the same |
| `POST /api/events/:id/reject` | | the same |

A `Change` is one of:

```jsonc
{ "op": "create", "type": "character", "name": "Edda Crane", "data": { "mood": "wary" } }
{ "op": "set",    "entityId": "…", "field": "mood", "value": "calm" }
{ "op": "set",    "entityId": "…", "field": "appearance", "key": "eyes", "value": "grey" }  // one entry of a map field
{ "op": "set",    "entityId": "…", "field": "name", "value": "Edda Vane" }                  // rename
{ "op": "add",    "entityId": "…", "field": "developments", "value": "The page was found." } // list fields
{ "op": "remove", "entityId": "…", "field": "developments", "value": "The page was found." }
{ "op": "delete", "entityId": "…" }
```

Reference fields take the id of the entity they point to. The types are in `src/shared/types.ts`.

## Sessions and turns

| Route | Body | Returns |
| --- | --- | --- |
| `POST /api/worlds/:id/sessions` | `{ title? }` (send `{}` for none) | The new session |
| `GET /api/sessions/:id` | | `{ session, messages }`. Each message carries its changes and its debug record. |
| `PATCH /api/sessions/:id` | `{ title?, summary?, notes? }` | The session. An empty `summary` clears it, and the messages it covered are sent in full again. `notes` is the player's own text, up to 20,000 characters, and is never sent to a model. |
| `DELETE /api/sessions/:id` | | `{ ok: true }`. Takes back what the session changed in the record. An automatic checkpoint is saved first. |
| `POST /api/sessions/:id/reset` | `{}` | `{ session, messages }`. Empties the session and takes back what it changed. An opening passage is kept. An automatic checkpoint is saved first. |
| `GET /api/sessions/:id/export` | | The session's text as a `.session.loomscribe.json` download |
| `GET /api/worlds/:id/search?q=` | | What the text was found in: `{ query, terms, messages, events, entries, more }`. See below. |
| `GET /api/sessions/:id/story` | | The session as a Markdown file to read: narration as prose, the player's turns as quotations under their character's name |
| `POST /api/worlds/:id/sessions/chat` | A SillyTavern chat file (`.jsonl`) as the raw request body | `{ session, notes }`: the new session, and what was skipped, joined or cut. The record is not changed. 400 when no line of the file is a message. |
| `POST /api/worlds/:id/sessions/import` | An exported session | The new session. Only messages, title and summary are imported. |
| `PATCH /api/messages/:id` | `{ content }` | `{ session, messages }`. Rewrites a message in place. A player's line only changes. The newest reply is read for changes again and the new reading replaces the old; an older reply keeps its changes and anything newly read is left pending. Reading takes a few seconds. |
| `DELETE /api/sessions/:id/last` | | `{ session, messages }`. Removes the newest message and whatever it changed. |
| `POST /api/sessions/:id/turn` | `{ text, direction?, speaker?, roll? }` | An event stream. `direction` is a one-line request for this reply only ("make her angrier"); it is shown to the narrator and not kept. `speaker` is the id of the character who should answer; anything else is ignored. `roll: true` rolls a twenty-sided die for what the player attempts and holds the narrator to the result (1 a disaster, 2 to 7 a failure, 8 to 13 a success at a cost, 14 to 19 a success, 20 a triumph); a whole number from 1 to 20 is taken as a die already rolled. The reply's `debug.roll` says what came up. |
| `POST /api/sessions/:id/suggest` | `{}` | `{ suggestions }`: up to three things the player could send next. The model is shown the latest part of the story, the scene and the player's character, and none of the record. Nothing is saved. |
| `POST /api/sessions/:id/continue` | `{ direction?, speaker? }` or nothing | An event stream. The narrator carries on from its own newest reply; no message is added for the player. Refused when the newest message is the player's. |
| `POST /api/sessions/:id/regenerate` | `{ direction?, speaker? }` or nothing | An event stream. Replaces the newest reply, keeping the old one as a version of it. A reply that was rolled for keeps its roll: the die is not thrown again. |
| `POST /api/sessions/:id/opening` | `{ index }` | `{ session, messages }`. Starts an empty session from one of the world's openings (`world.settings.openings`, counted from 0). 409 when the session already has messages, 400 when there is no such opening. |
| `POST /api/sessions/:id/opening/version` | `{ index }` | The session view. Shows the opening as written (0) or as reworded for the world's voice (1), once the first turn has reworded it. |
| `GET /api/worlds/:id/timeline` | | `{ kept, days }`: the changes the story made to the record, grouped by the story's own day and time of day. Each day has `parts` (one for each time of day), each part has `entries` with a `messageId`, a `sessionId` and the `changes` that exchange made. `kept` is false when the world has no clock. |
| `PUT /api/worlds/:id/pins/:entityId` | `{ pinned }` | A world view. Pins or unpins one entry; a pinned entry is shown to the narrator every turn. Twelve at most. The list is `world.settings.pinned`, and a settings patch cannot change it. |
| `DELETE /api/worlds/:id/openings/:index` | | A world view. Removes one opening. Openings are otherwise added by importing a card; a settings patch cannot change them. |
| `POST /api/sessions/:id/read` | | `{ session, messages }`. Reads the newest reply for changes once more, for a reading that failed, was given up or never ran. What an earlier reading saved is set aside first. 400 when the newest message is not a reply. |
| `POST /api/sessions/:id/version` | `{ index }` | `{ session, messages }`. Shows another version of the newest reply (counted from 0) and reads it for changes again, so it can take a few seconds. 400 when the newest message has no such version. |

**Search** looks through one world: every message of every session, the record as it reads (links by the name they point to), and the log of changes with the passage each was read from. `q` is words and `"quoted phrases"`; a match holds all of them, in any order, whatever the case. `messages` items are `{ messageId, sessionId, sessionTitle, role, text, createdAt }`, `entries` are `{ entityId, name, type, field, text }`, and `events` are `{ eventId, summary, evidence?, status, source, messageId?, sessionId?, createdAt }`. `text` is the words around the first match. Each list is newest first and stops at 40; `more` says which were cut short. A query of one letter is refused with 400.

### The turn event stream

`turn` and `regenerate` answer with `text/event-stream`. Each `data:` line is one JSON event. Lines starting with `:` are keep-alives and can be ignored.

| `type` | Other fields | Meaning |
| --- | --- | --- |
| `user` | `message` | Your message was stored |
| `token` | `text` | The next piece of the reply |
| `assistant` | `message` | The reply as stored, after tidying. Sent again if the reply is rewritten. |
| `status` | `text` | What is happening now, for a progress line |
| `restart` | | The reply so far repeats the last one and is being written again. Discard the tokens shown. |
| `revise` | `clashes` | The reply contradicts the record and is being rewritten. Discard the tokens shown. |
| `changes` | `messageId`, `events`, `debug` | What the reply changed, and the full debug record for the turn |
| `error` | `message` | The turn failed |
| `done` | | The end of the stream |

Closing the connection stops the turn. What had been written by then is kept as the reply, and it is not read for changes.

A minimal client:

```ts
const res = await fetch(`http://localhost:4747/api/sessions/${sessionId}/turn`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ text: "I ask Mara for the key." }),
});
const decoder = new TextDecoder();
let buffer = "";
for await (const chunk of res.body!) {
  buffer += decoder.decode(chunk, { stream: true });
  let cut: number;
  while ((cut = buffer.indexOf("\n\n")) >= 0) {
    const line = buffer.slice(0, cut);
    buffer = buffer.slice(cut + 2);
    if (!line.startsWith("data:")) continue;
    const event = JSON.parse(line.slice(5));
    if (event.type === "token") process.stdout.write(event.text);
    if (event.type === "changes") console.log("\n", event.events.map((e) => e.summary));
  }
}
```

## Checkpoints and cards

| Route | Body | Returns |
| --- | --- | --- |
| `GET /api/worlds/:id/checkpoints` | | The world's checkpoints |
| `POST /api/worlds/:id/checkpoints` | `{ name? }` (send `{}` for none) | The new checkpoint |
| `POST /api/checkpoints/:id/load` | | A world view. An automatic checkpoint of the state you left is saved first. |
| `POST /api/checkpoints/:id/branch` | `{ name? }` (send `{}` for none) | A world view of a new world made from the checkpoint. The checkpoint's own world is not changed. |
| `POST /api/worlds/:id/branch` | `{ name? }` (send `{}` for none) | A world view of a new world copied from this one as it stands |
| `DELETE /api/checkpoints/:id` | | The remaining checkpoints |

A branched world has an `origin`: `{ worldId, worldName, from, messages, at }`, where `from` is the checkpoint's name, or empty for a branch of the world as it stood. It is on the world wherever a world is returned.
| `GET /api/worlds/:id/portraits/:entityId` | | The entity's picture, with its own content type. 404 when it has none. A world view lists which entities have one under `portraits`, as `{ entityId: hash }`. |
| `PUT /api/worlds/:id/portraits/:entityId` | The image file itself (PNG, JPEG, WebP or GIF, up to 4 MB) as the raw request body | A world view. Text chunks are removed from a PNG before it is stored. |
| `DELETE /api/worlds/:id/portraits/:entityId` | | A world view. |
| `POST /api/worlds/:id/lorebook` | The lorebook file itself (JSON), as the raw request body | `{ lorebook: { name, added, notes } }` plus a world view. Entries become lore; names the world already has are skipped. |
| `GET /api/worlds/:id/entities/:entityId/card` | | A file download: the character as a V2 character card. A PNG with the card embedded when the character has a PNG picture, JSON otherwise. `?secrets=0` leaves the character's secrets out. 400 for an entry that is not a character. |
| `POST /api/worlds/:id/cards?session=:sessionId` | The card file itself, JSON or PNG, as the raw request body | `{ card: { name, greeted, notes } }` plus a world view. The card's greetings are added to `world.settings.openings`. |

`session` is optional. When it names a session with no messages, the card's first message becomes its opening.

## The adventure builder

A draft is kept in its own table and touches no world until it is woven in. Each step that asks the model answers with the whole draft; a 502 means the model's answer could not be read, and the draft is unchanged. Every route that asks the model needs a chat model chosen in Settings.

| Route | Body | Returns |
| --- | --- | --- |
| `GET /api/builder` | | The drafts, newest first: `{ id, worldId, worldName, name, stage, sketch, updatedAt }` |
| `POST /api/screens/read` | `{ image }`: a PNG, JPEG or WebP data URL, up to 8 MB | `{ lines: [{ speaker, side, text }] }`, the chat in the screenshot, read by `visionModel`. The picture is not kept. Refused until `visionModel` is set |
| `POST /api/builder` | `{ sketch, worldId?, templateId? }`, or `{ transcript: [{ speaker, text }], player, worldId?, templateId? }` for a chat imported from screenshots, `player` being one of its speakers | A new draft, read: `facts`, `named`, `questions`, at stage `questions`. The draft is kept even if the reading fails. A draft from a chat is woven in with the chat as its session's messages in place of an opening. |
| `GET /api/builder/:id` | | The draft |
| `PUT /api/builder/:id` | Any of `sketch`, `name`, `premise`, `truth`, `player`, `timeOfDay`, `opening`, `veil`, `templateId` (a new world, before planning), `facts` (`[{ text, quote }]`), `answers` (by question id), `sources` (ticked or not, by page id: `{ [id]: boolean }`), `fandom` (a Fandom wiki's name, host or a link to it; empty for none) | The draft |
| `DELETE /api/builder/:id` | | The drafts left |
| `POST /api/builder/:id/lookup` | `{ terms: string[], fandom? }` | The draft with the pages found added to `sources` (`[{ id, term, site, title, url, description, text, real, use }]`), the ones there before keeping their ticks, and `lookupNotes`. Refused unless `lookup` is on in the settings |
| `DELETE /api/builder/:id/sources` | | The draft with only its ticked pages |
| `POST /api/builder/:id/read` | | Reads the sketch again: new facts and questions |
| `POST /api/builder/:id/outline` | `{ instruction? }` | The plan, at stage `workbench`. Entries the author edited are kept. |
| `POST /api/builder/:id/pieces` | `{ type, name, role }` | The draft with the entry added, unwritten |
| `PUT /api/builder/:id/pieces/:key` | Any of `name`, `role`, `include`, `data` (fields by name; an empty value clears one) | The draft. Each field in `data` is marked as the author's. Renaming carries links along. |
| `DELETE /api/builder/:id/pieces/:key` | | The draft without it |
| `POST /api/builder/:id/pieces/:key/fill` | `{ instruction? }` | The draft with that entry written, keeping the author's fields |
| `POST /api/builder/:id/opening` | `{ instruction? }` | The draft with an opening |
| `POST /api/builder/:id/weave` | | The world as `GET /api/worlds/:id` returns it, with `sessionId` (the new session) and `notes`. The draft is deleted. |

In a draft, links between entries are names, not ids; they become ids when it is woven in.

## Settings and models

| Route | Body | Returns |
| --- | --- | --- |
| `GET /api/health` | | `{ ok, version }` |
| `GET /api/settings` | | The connection settings, with `hasApiKey` in place of the key |
| `PUT /api/settings` | Any of `provider`, `baseUrl`, `apiKey`, `chatModel`, `extractModel`, `embedModel`, `proxyWorldId`, `readLimit` (seconds, a number), `lookup` (whether the adventure builder may look things up online), `visionModel` (a model that reads images, for importing a chat from screenshots), `gpuMemoryGb` (graphics memory in GB, 0 to read it from the card) | The settings |
| `GET /api/models` | | `{ models }` from the model server |
| `GET /api/models/guide` | | `{ gpu, models, missing, canLoad }`: every model the server lists or LM Studio has on disk, each with `sizeGb`, `loaded`, `contextLength`, `tested` (benchmark figures), `fits` (`yes`, `tight` or `no` with 8K context) and `suggested`; measured models worth downloading; and whether Loom Scribe can load models itself |
| `POST /api/models/load` | `{ id, contextLength?, unload?: string[] }` | Loads a model on disk with LM Studio's command line, first unloading those in `unload`. The guide. Only for LM Studio on this computer |
| `POST /api/models/unload` | `{ id }` | Unloads it. The guide |
| `GET /api/shelf` | | Private worlds as this tab sees them: `{ setUp, unlocked, idleMinutes, worlds: [{ id, label, hidden, name? }], allowed, remote }`. Hidden worlds and names are left out until this tab unlocks. `remote` is true on the remote port, where `unlocked` means this computer shares its unlock with the device |
| `POST /api/shelf/setup` | `{ password }` | Sets the password: `{ recoveryKey, token }`. 409 if one is set |
| `POST /api/shelf/unlock` | `{ password }` or `{ recoveryKey }` | `{ token }` for this tab, sent back as the `X-Loom-Unlock` header (or `?u=` on a picture or a download). 401 when wrong |
| `POST /api/shelf/lock` | | Seals and closes every private world, and ends every tab's unlock and every device's share. A shared device may ask for it too |
| `POST /api/privacy/allow` | | Lets private worlds' requests through the gate, for the reasons that stand now, until the next lock: `{ allowed }`. A request the gate holds gets 428 with `{ error, gate: true }` |
| `POST /api/worlds/:id/export-sealed` | `{ password }` | The world as a sealed `.loomx` file under that password |
| `POST /api/worlds/import-sealed` | the file; password in `X-Loom-File-Password` | Opens a sealed file as a new private world. 401 when the password is wrong |
| `GET /api/worlds/:id/private/old-backups` | | `{ backups }`: backups that hold the world in plain form. `DELETE` deletes them |
| `POST /api/privacy/lmstudio-logs-delete` | | Deletes what is in LM Studio's log folder; 409 while LM Studio runs |
| `POST /api/shelf/password` | `{ password }` | A new password, while unlocked |
| `POST /api/worlds/:id/private` | `{ label?, hidden? }` | Makes the world private |
| `PATCH /api/worlds/:id/private` | `{ label?, hidden? }` | What it is called while locked, and whether it is listed then |
| `DELETE /api/worlds/:id/private` | | Makes it not private again |
| `POST /api/privacy/lmstudio-logging-off` | | Turns LM Studio's prompt, verbose and token logging off in its server settings file, keeping a copy; 409 while LM Studio runs. `{ checks, canTurnOff }` |
| `GET /api/privacy` | | `{ checks }`: where the model server may keep your stories (LM Studio's prompt logging and log folder, LM Link, a server off this computer, Ollama's debug log), each with `level`, `title` and `fix` |
| `POST /api/models/measure` | `{ id, trialMinutes? }` | Starts the benchmark on a model in the background (409 while one runs). `{ job }` |
| `GET /api/models/measure` | | `{ job }`: the run in progress or last finished, with `state`, `done`, `total`, `ms` and, when done, `result`; or null |
| `DELETE /api/models/measure` | | Stops the run. `{ job }` |
| `PUT /api/worlds/:id/models` | `{ chat, extract }` | Sets the models the world is played with. Playing sets them too. `{ world }` |
| `GET /api/backups` | | `{ backups, folder, keep }`: the copies of the whole database in the data folder, newest first, each with `name`, `bytes`, `at` and `kind` (`auto`, `manual` or `before-restore`) |
| `POST /api/backups` | | Makes a copy now and returns the same list. There is no route to restore one: that is `loom-scribe restore`, with the app stopped. |

The API key is write-only: it can be set, and it is never returned.

## Remote access

All but the last answer only on this machine's own port.

| Route | Body | Returns |
| --- | --- | --- |
| `GET /api/remote` | | `{ enabled, port, listening, available, error?, addresses, customBase, base, url, devices, shelfUnlocked }`. `url` is the sign-in link, present while remote access is on. `devices` are the devices seen signed in since the app started, each `{ id, ip, lastSeen, label, encrypted, shared }`: `encrypted` when it came over https or Tailscale, `shared` while this computer shares its private worlds with it. |
| `PUT /api/remote` | Any of `enabled` (true or false), `port` (1024 to 65535, or 0 for the app's port plus one), `base` (an http or https address to put in the link, or empty for the first one found) | The same view |
| `POST /api/remote/devices/:id/share` | `{ share, acceptPlain? }` | Shares this computer's unlock with one device, or stops (`share: false`). Sharing needs this tab unlocked (423 otherwise), a device seen since the app started (404), and `acceptPlain: true` for a device over plain Wi-Fi (409 without it). Every lock, turning remote access off and a new link end every share. The same view. |
| `POST /api/remote/token` | | A new key, so a new link; every device is signed out. The same view. |
| `GET /api/remote/qr` | | The link's QR code as SVG. 404 while remote access is off. |
| `POST /api/remote/pair` | `{ token }` | On the remote port only: signs the device in, setting the cookie. 401 for a wrong key, 429 after twenty wrong keys from one address in a quarter of an hour. |
