# The adventure builder

The adventure builder turns a few sentences into a whole story to play: a premise, the truth behind it, the characters with their secrets and their voices, the places, the things that matter, the plot threads and an opening passage. It can make a new world, or a new adventure inside a world you already have.

Nothing it writes goes into a world until you say so. Until then it is a draft you can change, entry by entry, by hand or by asking the model.

Making a world by hand, from **New world**, is still there and works as before.

## Starting

Open it from **New world**, then **Build it with the model**, or from the World tab of a world you have, **Build an adventure** (beside the characters). Choose whether it makes a new world or goes into one you have, and for a new world what should be tracked. Then write your sketch:

> Tom is the character. Mara is the old widow of the lighthouse keeper and is the keeper now. She has the key to the desk that has the missing log page. The mystery is what happened on Tuesday when the light went out. Ilse, the harbour master, is around too.

It needs a chat model chosen in Settings: the builder writes with it.

## From screenshots of a chat

A roleplay played somewhere else (another app, a website, a phone) can carry on here. Choose **Screenshots of a chat** at the top of the builder, or follow the link under the buttons on the New world page.

1. **Choose a model that reads images.** The ones LM Studio marks as reading images are listed first. A small one does the job: GLM-4.6V Flash (about 8 GB) was the one tried. It only reads the screenshots; the story is still written by your chat model. On a 16 GB card LM Studio swaps one out for the other when it has to, which takes a moment, and unloads the image model by itself after an hour idle.
2. **Add the screenshots**, top of the chat first. They start in the order of their file names, which for screenshots is the order they were taken; move them with the arrows if that is wrong. Up to 30.
3. **Read them.** Each screenshot is sent to the image model on its own, which copies out every message with who sent it and which side of the screen it is on. About 30 seconds each, with a Stop button. The pictures go to your model server and nowhere else, and are not kept.
4. **Check the chat.** The screenshots are joined where they overlap: a message both show is kept once, the fuller reading of it. Rename a speaker everywhere at once, choose which one is you, fix any word, join a message the model split in two, or take one out. Where an app shows no names, the model is told to leave the name empty, and the side of the screen decides: a bubble on the same side as a named one is that person's. If a side has no name anywhere, it is called "left" or "right" for you to rename.
5. **Build from this chat.** From here it is the builder as below: the chat takes the place of the sketch, the facts and questions are read from it, and the plan has everyone who speaks in it. There is no opening to write: the chat itself becomes the new session's story so far, your lines as yours and the rest as the narrator's, and you carry on from where it ends.

A small model misses a message now and then, most often when a screenshot starts with the cut-off end of one. Each screenshot shows how many messages it gave; **Read again** on one that looks short reads it once more. A screenshot that gives fewer than two messages is read a second time without asking.

Tried on three overlapping phone screenshots of an invented nine-message chat between two people, with GLM-4.6V Flash and MN Violet Lotus 12B. The words came out as on screen, though quotation marks sometimes changed from double to single. The screenshot that starts with a cut-off message was read eight times: six readings had all five of its messages, one had three, and one only the cut-off scrap, which is why a short reading is now read again. Through the page, all three read in about 90 seconds and joined into the nine messages in order, and the builder planned a world with both speakers, the places and the item the chat named, then opened its session on the chat. The first try at joining matched names as well as words, and the model named one person "Juniper" on one screenshot and "right" on the next, so now words decide and names only break ties for short messages.

## Questions

The model reads the sketch and shows you two things.

**What your sketch says.** Each thing it states, as a sentence, with your own words beside it. A sentence is kept only when the words it came from are really in your sketch, so nothing the model imagined is passed off as yours. Take out any that are wrong, and add any it missed: every one of these must hold in the story.

**A few questions** about what the sketch leaves open, each with answers to choose from. Pick one, write your own, or leave it empty to let the model decide.

Every name you used gets an entry later, whether or not the model's plan keeps it.

## Looking it up

A 12B model half-knows Hogwarts and makes up the rest. If your story is set somewhere real or from a book or a show, or stars a band you like, the builder can read about it first. Turn on **Look things up on Wikipedia and Fandom wikis** in Settings, under Adventure builder; it is off until you do.

On the questions page, **Look it up** takes the names to look up (your sketch's names to start with; up to six at a time) and, if you like, a Fandom wiki: its name, such as `harrypotter`, or a link to one of its pages. **Find pages** shows the pages it found, a few sentences of each, with a link to the page itself. A page whose title is the name you gave starts ticked. Tick the ones that are right and untick the rest: only ticked pages are shown to the model, the first six, a few sentences each, so a model with 8K of context still has room for the story.

With pages ticked, the plan takes people, places and things from them, spelled as they are there. A group such as a band or a family becomes its members, each an entry of their own. Entries named in a ticked page are labelled **From a page you chose**, beside **From your sketch** and **Invented**. The plan lists the pages it was written with, and when the draft goes into a world, the new session's notes credit them with their links, as their licence (CC BY-SA) asks.

**Real people.** When Wikipedia has a name as a living person, or as a band or another group of them, the page is marked **Real people**, only its first paragraph is taken, and the Fandom wiki is not asked about that name at all: Wikipedia's opening is public, plain facts, where a fan wiki keeps birthdays, heights and gossip. The model is told to write them as fictional versions of their public selves, as fan fiction does, and to leave their private lives out.

**What leaves your computer.** Only the names you look up, sent to en.wikipedia.org and to the Fandom wiki you named; never your sketch, your stories or anything else. No other site is ever asked, whatever you type. With the setting off, Loom Scribe never goes online.

Tried on "the Stray Kids going to Hogwarts" with MN Violet Lotus 12B: with the band's Wikipedia page and the Harry Potter wiki's Hogwarts Castle page ticked, two plans made the members characters by their stage names (all eight in one, seven in the other), each labelled as from the page, and set the story in Hogwarts Castle and the Forbidden Forest. Before the builder was told that a group is its members, the same plan came back with no characters but one called "Stray Kids". Two runs on one model, not a measurement.

## The workbench

**Plan the story** writes the plan: a name, a premise, the truth (what really happened, which the player is there to find out), who you play, and every entry with one line on its part in the story.

Each entry is marked:

- **From your sketch**: you named it, in the sketch or in an answer. A person counts by their first name; a place or a thing only by its whole name.
- **Invented**: the model made it up to fill the story out.
- **Already in the world**: when building into a world you have. These are used, never made again.

**Write every entry** fills them in one at a time, with a line saying which it is on, and **Stop** halts it; each entry is kept as soon as it is written. On any entry:

- **Write again**, or type a change and press **Change** ("make her younger", "she should hate the sea").
- **Edit** it by hand. A field you edit is marked *yours*, and a rewrite by the model keeps it. Empty it to have it written again.
- **Leave out** keeps it in the draft without putting it in the world. **Remove** takes it out of the draft.
- **Add** an entry of your own to any group.

A link to another entry (where someone is, who holds something, how one character regards another) is kept only when it names an entry of the draft or the world. Anything else is left out, and the entry says so.

**Plan again**, with a change typed in ("add a second suspect", "set it in winter"), plans the whole story over. It keeps every entry you have edited and replaces the rest.

Your own character is given a description and a look, and nothing more: what they think, want, hide and say is yours to play.

### The truth and the secrets

The truth is what the model writes the characters from. It does not go into the world. The characters who know a part of it get that part as their secrets, in the order they would give them up, and the narrator plays those the way it plays any secret: denied at first, then given up a piece at a time.

If you want to be surprised in play, tick **Keep secrets hidden from me**. The truth and every secret are then hidden behind a click, and you can still write, rewrite and weave without reading them.

### The opening

**Write the opening** writes the first passage, in the world's voice, ending where your character can act. It is cut after the last of its first four paragraphs in which someone speaks, since a small model tends to run on into what your character does next. Edit it, or ask for a change. It is optional.

## Weaving it in

**Create the world** (or **Add it to** a world you have) puts every entry in at once, chooses your character as the player, sets the clock, and starts a session with the opening (or, from screenshots, with the chat). For a world you had, its premise and its story so far are not changed: the adventure is added as entries and a new session named after it, and the opening is kept with the world's other openings.

An entry that was never written goes in with its name and its one line as its description.

Drafts are kept until they are woven in or deleted, so you can close the page and come back. Unfinished drafts are listed on the builder's first page.

## How well it works

Tried with MN Violet Lotus 12B at Q4_K_S on the sketch above: the reading found five facts, each from the sketch's own words, and asked three questions that mattered. The plan took about 20 seconds. Writing all eleven entries took about a minute, and the entries kept to each other: the harbour master's secrets carried the truth, the keeper held the key, the log was missing its page. The opening ran on past the point where the player could act, which is why it is now cut. One entry came back thin (a key described only as "Key"), and two exits named places the plan did not have and were left out.

That is one run on one model, not a measurement. A larger model writes richer entries and keeps to the format more often. When an answer cannot be read, the builder says so and changes nothing; try again.
