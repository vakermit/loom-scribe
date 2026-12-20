# Worlds

A world is a premise, a narration style, and a record: the characters, places, items, plot threads and lore the story has established. The record is what Loom Scribe sends back to the model so that it does not have to remember.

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
| Appearance | Permanent details by part: eyes, hair, build, height, age, skin, marks | fill each part once | the reply is rewritten when a plain text check confirms it (hair, eyes, left and right); otherwise a reminder on the next turn |
| Outfit | What they are wearing now | change it | nothing |
| Personality | Lasting traits | not touch it | – |
| Speech | How they talk | not touch it | – |
| Mood | Current emotional state | change it | nothing |
| Status | alive, unconscious, missing or dead | propose a change, which always waits for review | the reply is rewritten |
| Location (Full RPG) | Where they are now | change it | a reminder on the next turn |
| In scene (Characters + Narrative) | Whether they are present | change it | a reminder on the next turn |
| Relationships | How they regard another character, by name | change it | nothing |
| Secrets | What they know and hide | not touch it | – |

Appearance is a *hard fact*: once the eyes are grey, a reply that says green is a contradiction, never an update. Secrets are shown to the narrator with a caution not to have the character blurt them out.

A character whose status is dead can no longer act. Anything the reader reports about them after that is treated as a contradiction.

**Locations** (Full RPG): Description (filled once), Current state (changes freely: dark, flooded, on fire), Exits (yours to edit).

**Items** (Full RPG): Description (filled once), State (broken, lit, locked), and either **Held by** a character or **Lying at** a location. Setting one clears the other. A reply that puts an item in the wrong hands or the wrong place is rewritten.

**Plot threads**: Summary (filled once), Status (active, foreshadowed or resolved), Developments (a short note each time the story reveals something new). Active threads are sent every turn. Foreshadowed ones are sent with an instruction to hint and not resolve.

**Lore**: Text and Keywords. A lore entry is sent only on turns where its name or one of its keywords appears in the last four messages. The reader never changes lore.

The reader may also add new characters, locations and items when the story introduces them.

## Editing the record

Everything on the **World** tab is yours to change.

- **World details** holds the premise, the narration style and the player character.
- **+ Add** beside a heading makes a new entry of that type.
- Click an entry to edit it. Each kind of field has its own control: text boxes, lists, key and value pairs, a picker for references to other entries, a menu for fixed options, a tick box for yes or no.
- Your edits are recorded in the same log as the reader's, so they can be undone too.

When the reader misses something, add it here. When it gets something wrong, undo the chip.

## Chips, review and the log

Every change to the record is an entry in a log. Nothing is overwritten silently.

- **Chips** under a reply show what that reply changed. **Undo** takes a change back; **Redo** puts it back.
- **Review** holds changes that were not applied by themselves: anything high-risk (a change of status, such as a death), anything the reader was unsure of, and a few cases where the text is ambiguous (an item that seems to have been put down by someone still carrying it). **Accept** applies one; **Reject** discards it.
- **Log** lists the newest 200 changes with their source (you, the reader, or a seed such as the sample world or a character card) and status. The words a change was based on show when you hover over its chip, and beside it in Review.

Undo corrects the record, not the story. If the text still says a thing happened, a later reading may record it again. To take an event out of the story itself, use **Regenerate** or **Delete last message** while that reply is still the newest. Both also take back whatever the reply changed.

## Sessions

A world can have several sessions, chosen from the menu in the header. Each session has its own chat history and its own running summary. All sessions share one record, so what happens in one is true in the others.

## The story summary

When a session no longer fits the model's context, its oldest messages are folded into a summary that is sent in their place. It appears as **Story so far** above the chat, and you can correct it there. See [How it works](how-it-works.md#6-the-running-summary) for the details and [Settings](settings.md) to turn it off.

## Checkpoints

The **Saves** tab keeps named copies of the whole world: the record, the log and every session.

- **Save checkpoint** before a scene you might want to take back. The name is optional.
- **Load** replaces the world with the copy. The state you are leaving is saved first as an automatic checkpoint, so a load can itself be taken back.
- **Delete** removes a checkpoint.

## Backup and moving worlds

In **Settings**, under **Backup**, export the current world to a `.loomscribe.json` file. It contains the record, the full log, every session and every message, so keep it private. Under **Import**, load such a file; it arrives as a new world and never overwrites an existing one.

## Character cards

**Import character card** on the World tab reads SillyTavern and TavernAI cards, versions 1 to 3, as JSON or as a PNG with the card embedded.

What comes across:

- The character, with the card's description (up to 1,500 characters).
- Example dialogue, stored in the character's Speech field (up to 600 characters).
- Each usable entry of the card's character book, as a lore entry with its keywords (up to 1,200 characters each).
- The scenario, as the world's premise if the world has none yet.
- The first message, as the opening of the current session if that session has not started.

What does not, and is reported after the import:

- The card's system prompt, post-history instructions and creator notes. They exist to rewrite the narrator's rules, which here belong to the world.
- Alternate greetings.
- Appearance, outfit, mood and relationships. Cards are free prose, so those fields are left for the story to fill in.
- Entries whose names the world already has.

After importing into a new world, add a character for yourself and choose it as the player character.
