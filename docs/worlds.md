# Worlds

A world is a premise, a narration style, and a record: the characters, places, items, plot threads and lore the story has established. The record is what Loom Scribe sends back to the model so that it does not have to remember.

To have the model build a world, or a new adventure in one, from a few sentences, see [the adventure builder](builder.md).

## Templates

A world is made from a template, which decides what is tracked. The choice is fixed once the world exists.

| Template | Tracks | Who is "in the scene" |
| --- | --- | --- |
| **Full RPG** | Characters, locations, items, plot threads, lore | Everyone whose location is the player's location |
| **Characters + Narrative** | Characters, plot threads, lore | Every character whose *In scene* box is ticked |

Pick Full RPG when where people are and who holds what matters. Pick Characters + Narrative when the story is about people and you do not want a map or an inventory to maintain.

### What is tracked, field by field

"Reader" below is the model call that reads each reply for changes (see [How it works](how-it-works.md)).

**Characters**

| Field | Holds | The reader may | If the story contradicts it |
| --- | --- | --- | --- |
| Description | Who they are, in a sentence or two | fill it once, while empty | nothing |
| Pronouns | he, she or they. Used to tell whose line a bare "he said" is | not touch it | – |
| Appearance | Permanent details by part: eyes, hair, build, height, age, skin, marks | fill each part once | the reply is rewritten when a plain text check confirms it (hair, eyes, left and right); otherwise a reminder on the next turn |
| Outfit | What they are wearing now | change it | nothing |
| Personality | Lasting traits | not touch it | – |
| Speech | How they talk | not touch it | – |
| Example lines | Two to five things they might say, in their own words | not touch it, and not be shown it | – |
| Mood | Current emotional state | change it | nothing |
| Wants | What they are after in the story, and what pulls against it | not touch it | – |
| Status | alive, unconscious, missing or dead | propose a change, which always waits for review | the reply is rewritten |
| Location (Full RPG) | Where they are now | change it | a reminder on the next turn |
| In scene (Characters + Narrative) | Whether they are present | change it | a reminder on the next turn |
| Relationships | How they regard another character, by name | change it | nothing |
| Secrets | What they know and hide, one piece per line, least damaging first | not touch it | – |
| Admitted | The secrets they have already told someone in this story, each in the words of its Secrets line | add a line, when they say one aloud | the reply is rewritten once when they deny what they have told |

Example lines are worth filling in. On a 12B model with the sample world, 30 replies each way: with them, the keeper addressed the player by his surname, as her Speech field asks, in 13 replies; with the same Speech field and no example lines, in none. No example line was reused, and the narration stayed in the past tense. Replies also ran longer (a median of 121 words against 89). Write the lines in the tense your story is told in.

Appearance is a *hard fact*: once the eyes are grey, a reply that says green is a contradiction, never an update. Secrets are shown to the narrator with a note that the character denies or dodges them at first and gives them up one piece at a time, in the order written, when pressed again or caught in a lie. A secret the character says aloud moves to **Admitted** without your doing anything: from the next turn the narrator is told it has been said and is not to be taken back, and is no longer told to hide it. The line stays in Secrets too, so the two lists read side by side; take it out of Admitted to make it hidden again, or add it there yourself when the reader missed it. The reader misses about one admission in seven and now and then records one that was only a hint ([figures](../BENCH.md#what-a-character-has-admitted)). Wants gives a character a reason to act and to speak. A character with a secret and no wants tends to stonewall. See [How it works](how-it-works.md#1-assembling-the-context).

A character whose status is dead can no longer act. Anything the reader reports about them after that is treated as a contradiction.

**Locations** (Full RPG): Description (filled once), Current state (changes freely: dark, flooded, on fire), Exits (yours to edit).

**Items** (Full RPG): Description (filled once), State (broken, lit, locked), and either **Held by** a character or **Lying at** a location. Setting one clears the other. A reply that puts an item in the wrong hands or the wrong place is rewritten.

**Plot threads**: Summary (filled once), Status (active, foreshadowed or resolved), Developments (a short note each time the story reveals something new). Active threads are sent every turn. Foreshadowed ones are sent with an instruction to hint and not resolve.

**Lore**: Text and Keywords. A lore entry is sent only on turns where its name or one of its keywords appears in the last four messages. The reader never changes lore.

The reader may also add new characters, locations and items when the story introduces them.

### Filling in what a character is missing

Pronouns, Wants, Example lines and a secret written in pieces all change how the narrator writes a character, and a world made before those fields existed, or from a character card, has none of them. When any character lacks one, the World tab says so at the top and lists who is missing what.

**Draft them for me** asks the model for a suggestion per character, going by the sheet and by what the story has already said of them. Each suggestion waits in **Review**: nothing changes until you accept it, and you can edit the character afterwards. Your own character is only ever asked for pronouns. A secret is offered for splitting only when it is one long block (30 words or more, or three sentences); a draft that came back as a confession in the character's own voice is dropped, since the narrator would read it as something already said.

Read the drafts before accepting. The model is guessing at your story, and a drafted want can be wrong in ways that matter.

## Types of your own

A template's types are fixed, but a world can add up to eight of its own: factions, ships, spells, house rules, whatever this story keeps track of. **+ Add a type of your own** at the foot of the World tab asks for:

- **A name**, singular and plural. It cannot be the name of a built-in type.
- **Fields**, up to twelve. Each is *text*, a *list*, *one of a set* of choices you give, a *link to an entry*, or *links to several entries*. A short hint says what the field holds; the reader is told it.
- **What a link points at**: a character, a location, an item, a plot thread, another type of your own, or the type itself (a faction's allies are factions). A faction's leader is then a character of the world, not a name typed out: rename the character and the faction follows, and the reader can only answer with someone the record has. Lore and the time cannot be linked to.
- **An established fact**, per field. The story may fill the field in while it is empty and cannot change it afterwards. A reply that contradicts it is corrected: written again at once when the field is a choice or a link, where the difference is beyond doubt, and by a quiet reminder on the next turn when it is text.
- **The reader may change it as the story goes**, per field. Leave it off for a field only you should edit.
- **Always show entries to the narrator.** With this off, an entry is shown when the story names it, like a character who is elsewhere. With it on, every entry is in front of the narrator on every turn, which suits a few standing facts and costs context for many.
- **The reader may add new entries** when the story introduces them. Off by default, because a small model is quick to invent entries.

The first two fields are what is shown when there is only room for a line. A world's own types are saved with it: they travel in an exported world, a checkpoint and a branch.

**Edit type** reshapes a type without touching its entries. A field you remove is hidden, not erased; put it back under the same name and its values return. **Delete type** appears once the type has no entries, and is refused while another type has a field that links to it.

What a type of your own cannot have: a part in who is in the scene, or in who holds what. A link from a faction to its base does not put anyone there. Those belong to the built-in types.

With a 12B model reading, a *Faction* type with a leader and a base as links: the link was changed to the right entry in 4 exchanges of 4 where leadership or the base passed to someone else, and left alone in 4 of 4 where it was only talked about. Eight cases written for the purpose, so a first look and no more.

## Editing the record

Everything on the **World** tab is yours to change.

- **World details** holds the premise, the narration style and the player character.
- **+ Add** beside a heading makes a new entry of that type.
- Click an entry to edit it. Each kind of field has its own control: text boxes, lists, key and value pairs, a picker for references to other entries, a menu for fixed options, a tick box for yes or no.
- Your edits are recorded in the same log as the reader's, so they can be undone too.
- **Relationship map**, beside the Characters heading, draws the Relationships fields as arrows: who has a view of whom, and what it is. A view is one-way, so two characters can be joined by two arrows that say different things. Click a character to open their entry. The same is listed in words under the drawing.
- **Keep in view**, under an entry's name, pins it: the narrator is shown that entry every turn, wherever the scene is. Without it an entry is shown when it is in the scene or the last few messages name it. Use it for the absent character everyone is afraid of, or the debt nobody mentions. A world can pin twelve entries, and each one takes room from the rest; pinned entries are marked in the list.

When the reader misses something, add it here. When it gets something wrong, undo the chip.

## Chips, review and the log

Every change to the record is an entry in a log. Nothing is overwritten silently.

- **Chips** under a reply show what that reply changed. **Undo** takes a change back; **Redo** puts it back.
- **Review** holds changes that were not applied by themselves: anything high-risk (a change of status, such as a death), anything the reader was unsure of, and a few cases where the text is ambiguous (an item that seems to have been put down by someone still carrying it). **Accept** applies one; **Reject** discards it.
- **Log** lists the newest 200 changes with their source (you, the reader, or a seed such as the sample world or a character card) and status. The words a change was based on show when you hover over its chip, and beside it in Review.
- **By story day**, at the top of the Log, lays the same changes out by the story's own clock: each day, each part of the day, and what changed then, across every session of the world. Click a line to go to the exchange it came from. Only what the story changed is shown, not the setting up of the world, and a world with no Clock entry has no days to show.

Undo corrects the record, not the story. If the text still says a thing happened, a later reading may record it again. To take an event out of the story itself, use **Regenerate** or **Delete last message** while that reply is still the newest. Both also take back whatever the reply changed.

## Sessions

A world can have several sessions, chosen from the menu in the header. Each session has its own chat history and its own running summary. All sessions share one record, so what happens in one is true in the others.

## The Manage pages

**Manage worlds…** at the foot of the World menu lists every world with what it tracks, how many sessions and messages it holds and when it was last played. **Manage sessions…** at the foot of the Session menu lists the sessions of the open world. The number in a world's **Sessions** column opens that world's sessions, whichever world is open.

![The Manage worlds page, with two branches listed under the world they came from](images/manage.png)

On the worlds page:

- **Open** returns to the story in that world.
- **Export** downloads the world as a `.loomscribe.json` file. **Import a world or template** loads one as a new world.
- **Template** downloads the world's setup without its story, for sharing. See [Sharing a template](#sharing-a-template).
- **Reset** starts the world's story over. Every session and message goes, and the record returns to how the world was set up: what you entered by hand, what a character card brought and what the world started with all stay. One session is left, with the opening passage if the story began with one.
- **Delete** puts the world in the **Bin** at the foot of the page, with its sessions, saves and history untouched. From there **Put back** returns it as it was. After 30 days in the bin a world is removed for good; **Remove for good** does that at once, and is the one action here that cannot be taken back.

On a world's sessions page:

- **Open** and **Rename** do what they say. **New session** adds an empty one.
- **Export** downloads one session's text as a `.session.loomscribe.json` file: its messages, name and running summary. **Import a session or chat** adds such a file to this world as a new session. Only the text comes across. What that story changed in its own world's record is not replayed, because the two worlds need not hold the same characters and places.
- **Save as story** downloads the session as a Markdown file (`.md`) to read or pass on: a title, the world's name and the dates, then the story, with your turns set apart as quotations under your character's name and the narration as prose. It holds the text as it stands, with the version of each reply that is showing. Nothing of the record, the secrets, the prompts or the settings is in it. It cannot be imported back; use **Export** for that.
- **Reset** empties the session and takes back what it changed in the record. Other sessions are left alone.
- **Delete** removes the session and takes back what it changed in the record.

Before a reset, or before a session is deleted, the world is saved as an automatic checkpoint, so the action can be taken back from the **Saves** tab.

## The story summary

When a session no longer fits the model's context, its oldest messages are folded into a summary that is sent in their place. It appears as **Story so far** above the chat, and you can correct it there. See [How it works](how-it-works.md#6-the-running-summary) for the details and [Settings](settings.md) to turn it off.

## Finding things

![The Find tab with a search for "key": two passages of story, one entry and one log line](images/find.png)

The **Find** tab looks through the world you are in: every session's story, the record, and the log of changes. Type a name, a word or two, or a `"phrase in quotes"`. Every word has to be there, in any order; capitals do not matter.

- **In the story** lists the messages, newest first, with the session each is in. Click one to go to it: its session opens if another was showing, and the message is brought into view and outlined for a moment.
- **In the record** lists the entries that hold the words, and which field. A character is found by the place they are in, and an item by who holds it, because links are read as the names they point to. Click one to open it on the World tab.
- **In the log** lists changes whose summary, or the passage they were read from, holds the words. Click one to see the reply it came from.

Each list stops at the newest 40. Search stays inside the one world, and secrets are included: this is your own record you are looking through.

## Checkpoints

The **Saves** tab keeps named copies of the whole world: the record, the log and every session.

- **Save checkpoint** before a scene you might want to take back. The name is optional.
- **Load** replaces the world with the copy. The state you are leaving is saved first as an automatic checkpoint, so a load can itself be taken back.
- **Branch** starts a second world from a checkpoint and opens it. The world you were in is left exactly as it is, so you can play the same story two ways. **Branch a new world from here** does the same from where the world stands now, with no checkpoint needed.
- **Delete** removes a checkpoint.

A branch is a full, separate world: the record, every session and every message as they were saved. It is named after the world and the save, which you can change on the World tab. It starts with no checkpoints of its own, and deleting either world leaves the other alone.

A branch remembers where it came from: which world, which checkpoint (or "as it stood"), and how far the story had got. That shows in three places:

- The **world list** at the top and the **Manage** page put each branch under the world it was made from, indented, so a story played three ways reads as a tree. Manage adds a line such as *Branched from Greywick Light at the checkpoint "Before the storm", 12 messages in*.
- The **Saves** tab of a branch says the same, with a button to open the parent. The Saves tab of a parent lists the worlds branched from it.

If the parent is deleted, the branch moves to the top of the list and still names the world it came from. A world file you download and import again is a copy, not a branch, and carries no such note. Branches made before this was added have none either.

## Backup and moving worlds

From **Manage worlds…**, or in **Settings** under **Backup**, export a world to a `.loomscribe.json` file. It contains the record, the full log, every session and every message, so keep it private. Under **Import**, load such a file; it arrives as a new world and never overwrites an existing one.

### Sharing a template

A world file is the whole story and should stay private. A **template** file is only the setup, and is made to be passed on:

- which built-in set of entry kinds the world started from, and the [kinds of entry made for it](#types-of-your-own);
- its writing style;
- its settings: context sizes, temperature and sampling, what the reader does, the nudges.

It holds no entries, no premise, no messages, no log, no openings and no pins. It is a small JSON file, so you can read all of it before you send it; the names of your own entry kinds and their fields are in it, and so is the writing style as you wrote it.

**Template** in a world's row on the Manage worlds page downloads it as `name.template.loomscribe.json`. **Import a world or template** on the same page takes such a file and makes a new, empty world set up the same way, with nothing in it but the clock. Settings the file should not carry, or that this version does not know, are dropped on the way in.

## Character cards

**Import character card** on the World tab reads SillyTavern and TavernAI cards, versions 1 to 3, as JSON or as a PNG with the card embedded. The older TavernAI and Pygmalion JSON exports (`char_name`, `char_persona` and so on) are read too. Cards packed as `.charx` archives are not; export those as PNG or JSON.

A card's `{{char}}` and `{{user}}` are filled in, with a V3 card's nickname standing for `{{char}}` when it has one. Comment placeholders are removed. Any other placeholder is left as written and listed in the import notes, because it has no meaning here. An always-on book entry, which has no keywords of its own, is given the character's name as keyword. Entries whose keys are patterns and not words are skipped.

What comes across:

- The character, with the card's description (up to 1,500 characters).
- Example dialogue. The character's own turns become **Example lines** (the first five, up to 240 characters each, with stage directions between asterisks removed). Dialogue that is not written as `Name: line` turns is kept whole in the Speech field (up to 600 characters).
- Each usable entry of the card's character book, as a lore entry with its keywords (up to 1,200 characters each).
- The scenario, as the world's premise if the world has none yet.
- The first message, as the opening of the current session if that session has not started.
- Every greeting, the first message and the alternates alike, as an **opening** of the world. See below.
- The picture, when the card is a PNG, as the character's **portrait**. See below.

What does not, and is reported after the import:

- The card's system prompt, post-history instructions and creator notes. They exist to rewrite the narrator's rules, which here belong to the world.
- Greetings marked for group chats only.
- Appearance, outfit, mood and relationships. Cards are free prose, so those fields are left for the story to fill in.
- Entries whose names the world already has.

After importing into a new world, add a character for yourself and choose it as the player character.

### Importing a SillyTavern chat

A story begun in SillyTavern can go on here. On a world's sessions page (**Manage sessions…**), **Import a session or chat** also takes a SillyTavern chat file: the `.jsonl` file under `data/default-user/chats/<character>/` in a SillyTavern folder. It becomes a new session in that world.

- Your messages and the character's come across in order. `{{user}}` and `{{char}}` are filled in, with this world's player character where there is one.
- The other swipes of a reply are kept as its other versions, up to eight, with the one you had chosen showing.
- System notes and hidden messages are left out. Two messages running from the same side, as in a group chat, are joined into one.
- **Only the words are imported.** Nothing is read out of them into the record, so the world's entries stay as they were. Import the character's card first, then bring the World tab up to where the story stands; the last reply shows as not read, and **Read again** under it reads that one.

### Exporting a card

At the foot of a character's entry, **Export as a character card** writes that character out as a V2 card, the format SillyTavern and similar programs read. If the character has a PNG picture the card is carried inside it (`name.card.png`); otherwise it is a JSON file.

A card holds who a character is, not where their story has got to:

- **In:** description, pronouns, appearance, speech, wants, personality, example lines (as the card's example dialogue), the world's premise (as the scenario), any opening that came from this character (as greetings), and the world's lore (as the character book).
- **Out:** mood, outfit, where they are, their relationships, and what they have admitted.
- The player character's name is written as `{{user}}`, so whoever plays the card next is not called by your character's name.
- **Secrets** are written into the description, with the note that they are given up a piece at a time. A card is read by a model, and the secrets are what make the character hold something back. Anyone you give the file to can read them too, so there is a second link that exports the card **without their secrets**.

Save your edits before exporting: the card is made from the saved record.

### Portraits

A character can have a picture. A PNG card is a picture with the card written into it, so importing one gives the new character that picture. For anyone else, open the character and use **Add a picture** (PNG, JPEG, WebP or GIF, up to 4 MB).

Portraits show beside the character in the record, at the top of the character's page, and in a strip above the story naming who is in the scene with you. The strip appears once somebody in the scene has a picture.

Three things worth knowing:

- A picture never goes to the model. It is for you.
- The text inside a PNG is removed before the picture is stored: the card itself, with its system prompt and creator's notes, and any camera data. A JPEG you add yourself is kept as it is.
- Pictures are stored in the database beside the record, not in it. They go with a downloaded world and a branch. Checkpoints leave them out, so loading a checkpoint never changes a picture, and deleting a character leaves its picture in the database until the world is deleted. A world file with pictures in it is larger by about a third more than the pictures' own size.

### Lorebooks

**Import lorebook**, beside *Lore* on the World tab, reads a lorebook file into lore entries. It takes:

- a SillyTavern World Info export (`.json`);
- a character book as a V2 or V3 card carries it, or a card file itself, for the book inside it;
- NovelAI and Agnai lorebook exports, which differ only in what the fields are called.

Each usable entry becomes one lore entry: its title (or first keyword) as the name, its text (up to 1,200 characters) and up to twelve keywords. As with any lore, the narrator is shown an entry when one of its keywords comes up in the last few messages.

An **always-on** entry has no keywords: it is the kind that holds the rules of the world. It is imported with **Always in view** ticked, and the narrator is shown it every turn. That room comes out of the world's budget for the record (*Inject budget* in World details), so a book with many of them crowds out the characters. Untick it on entries that only matter now and then, and give those a keyword. You can tick it on any lore entry of your own, too.

What is left out, and reported after the import: disabled entries, entries with no text, entries with neither keywords nor always-on, entries whose keys are patterns (`/like this/i`), anything after the first 300, and names the world already has. A second set of keywords that the original requires as well is ignored: the first set alone brings the entry in.

### Openings

A world keeps a list of openings: first passages a story can start from. Importing a card adds all of the card's greetings to it, and the sample world has its first scene there. Whenever a session is empty, the chat lists them under the blank-page note, each with where it came from. **Start here** puts that passage in as the narrator's first words, and the story goes on from your reply. **Remove** takes one off the list for good.

So a second session with the same card can begin from another greeting, which is what alternate greetings are for. Nothing is read into the record from an opening: it sets the scene, and the record is what you or the card set up.

Card greetings are usually written to the reader, in the present tense: "You push the door open…". In a world whose style asks for the third person, the narrator would follow that voice for the rest of the story. So when you send your first message, an opening like that is reworded once into the world's voice, with every spoken line kept as it was. A note under the first message says so, and **Show it as written** brings the original back.

A greeting's `{{user}}` is filled in with the player character's name as it was when the card was imported. Import the card after choosing the player character, or edit the passage once the session has started (**Edit** beside the message). The list holds up to 24 passages and travels with an exported world.
