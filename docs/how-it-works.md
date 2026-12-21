# How it works

Loom Scribe keeps two things apart that most chat frontends keep together: the **story**, which is text, and the **record**, which is data. The model writes the story. Loom Scribe keeps the record, sends the relevant part of it with every turn, and updates it from what the model wrote.

## The record is a log

The log is the source of truth. Every change is an entry in an append-only log: who made it (you, the reader, or a seed such as the sample world or a character card), what it changed, which reply it came from, the words it was based on, and a status.

| Status | Meaning |
| --- | --- |
| applied | Counted in the record |
| pending | Waiting in the Review tab |
| rejected | Refused in review |
| undone | Applied once, then taken back |

The record you see is worked out from the applied entries and can be rebuilt from them at any time. That is why any change can be undone or redone, why deleting a reply takes its changes with it, and why a checkpoint or an export is a complete copy.

## One turn

```
you send a message
  → context is assembled from the record, the summary and recent chat
  → the model narrates (streamed to the screen)
  → the reply is tidied
  → a second call reads the exchange for changes
  → contradictions are found; the reply may be rewritten once
  → changes are recorded and shown as chips
  → older chat is folded into the summary if it no longer fits
```

### 1. Assembling the context

The system prompt has three parts.

**The frame.** A line saying the model is the narrator, who the player is, the world's premise, and the running summary if there is one.

**The world state.** Introduced as the authoritative record, never to be contradicted or recited. Entries are considered in this order:

1. Corrections owed from the last turn. These are always included.
2. The location the player is in.
3. The characters present.
4. The items in the scene, with who holds each.
5. Entries you pinned with **Keep in view**.
6. Active plot threads.
7. Foreshadowed threads, with an instruction to give a sign or a hint and not yet the whole of it.
8. Anything else the last few messages mention by name, and lore entries whose keywords appear.

Each entry has a full form and, for most, a short form. When the budget cannot hold everything, every entry gets its short form first and the remainder buys full forms in the order above. What did not fit is marked *dropped* in the Debug tab.

**How to write.** The world's narration style, then the player rule: the other characters answer what the player's character said and did, and the narrator never writes what the player's character says, thinks or does, and stop at the player's turn.

After the system prompt comes as much recent chat as fits. The narration rules are also added in brackets to the newest player message as it is sent, because a small model weighs what it read last far above the system prompt. That note is not stored in the chat.

**When a scene goes in circles.** A small model asked to keep a secret keeps it forever: pressed five times about the dark lamp, the sample's keeper admitted nothing in any of four test sessions. Three things work against that. With all three, on the same 12B model, she gave ground in about five of six sessions; with the first two alone, in about half. The counts are small and were judged by reading the sessions, so take them as a direction and not a rate:

- A character's **Secrets** are shown with a note that they are denied or dodged at first and then given up one piece at a time, in the order written, each time the character is pressed again or caught in a lie. So write a secret as a short list, least damaging piece first.
- A character's **Wants** says what they are after and what pulls against it. A character who only hides has no reason to speak.
- When each of your last three messages asked a question, the turn carries a one-off request to let something give. So does a turn where two of your last three messages came back to something a character present is hiding, question or not: "I open the log and point at the stub where the page was torn out" presses as hard as any question. "Came back to" means the message shares a word of substance with one of their secrets, the names of the people talking aside; the message between is often the push itself ("So it was you.") and shares nothing, which is why two of three is enough. The request is never sent twice within three replies, nor within three replies of an admission, and the Debug tab shows when it was sent. It follows your pressing and not the story: telling a stalled scene from a moving one by the record was tried first and failed, because the reader notes something on nearly every reply.
- When your newest message holds back ("I wait.", "I say nothing and watch her."), the turn asks for another character to make the next move, every other turn at most. On a 12B model, in sessions where the player only waited and watched, the keeper in the sample world kept saying the lamp had been lit for six turns running without the request; with it she offered to show the lamp room, took the conversation outside, or gave up part of her secret on about half the turns that carried it. The first wording of the request also asked for the scene to end somewhere new, and the narrator began walking the player's character out of rooms (3 replies in 24); the present wording does not (1 in 24, the same as with no request).
- What a character gives up stays given up. A secret said aloud moves to the character's **Admitted** list ([below](#what-was-said-aloud)), and a later reply that denies it in the secret's own words is written again. Without this the same model took an admission back later in one test session of three. With it, the model still sometimes goes back to denying in words of its own ("a mistake in the mechanism"), and that is not caught.
- A reply that repeats one of the last six word for word is written once more. A stalled scene on a small model sometimes hands back a reply from three turns earlier.

These notes are worded without present-tense verbs on purpose. The narrator tends to write in the tense it is addressed in, and a rule phrased as "a reply never leaves things where it found them" pulled a past-tense story into the present tense in 15 of 20 test replies.

### 2. Narration and tidying

The reply is streamed as it is written. Four things are done to it without a model:

- If **Keep replies to the point** is on, the reply is shaped without a model (`shape.ts`): it is held to the paragraph count the style line names, speech past that count is kept, and closing paragraphs that sum up the mood or tell the player character's thoughts come off. Generation stops as soon as the rest is certain to be cut. Measured on a 12B model, those closing paragraphs were where most repeated phrasing lived (see [BENCH.md](../BENCH.md#how-the-narrator-writes)).
- If the world's setting is on, generation ends where the narrator starts to speak for the player: where a new paragraph would open with the player character's name, or where a quoted line is given to them (`"Why?" Tom Arden asked.`). Small roleplay models write the player's lines whatever the rules say, in about a quarter of replies in testing; this ends the reply at the last thing someone else did, and what the player's character was made to do just before the line goes with it. A bare "he said" counts only when "he" can be nobody else: every other character in the scene, or named in the reply, must be known to go by the other pronoun, from their **Pronouns** field or from how their description speaks of them. English only.
- Closing lines that hand the story back ("What will you do next?", "The choice is yours") are trimmed.
- A reply that ends mid-sentence, as one that ran into the length limit does, is cut back to its last whole sentence. A reply you stopped yourself is kept as it stood.

**Stop.** The Stop button ends generation at once: the model server goes idle within a second or two and the words already written are kept exactly, mid-sentence if that is where they ended. A stopped reply is not read for changes, so nothing in it reaches the record; if it moved someone or changed hands with something, regenerate it or edit the record yourself. Stopped before the first word, the turn leaves your message with a **Generate reply** link under it. (Checked by hand with a 12B model in LM Studio.)

If the reply repeats the previous one, it is thrown away and written once more with the model told why.

<a id="breaking-repeats"></a>**Breaking repeats.** A small model copies its own wording forward, reply after reply: "her voice steady but with an undercurrent of", "Mara Venn did not look up". The DRY sampler stops that inside some model servers, but LM Studio ignores it when it is sent, and it will not let a word be banned by name. So it is done on words, while the reply streams (`loops.ts`). Each time a word is finished, the last six words are checked against every run of six the narrator has written in the session so far, and against earlier in the same reply. When they match, the model is asked for its likeliest next words at the point just before the sixth, and the first that does not carry the copy on, start another copy, or fall below a 1% chance is taken; the reply streams on from there. Speech is left alone, and a run never reaches across a line break or a quotation mark. A copy that cannot be broken is let run to its end. It needs a server that reports its next-word choices (LM Studio does) and a model that does not think before it answers; at most six swaps are made in a reply. Measured on a 12B model over 96 replies each way: copies of six words or more in the narration went from 75, 42 and 88 in three runs without it to 7 with it ([BENCH.md](../BENCH.md#breaking-repeats)).

**Models that think first.** Some models reason before they answer, and the thinking is charged to the same token limit as the reply. With a 500-token reply limit, a 30B reasoning model came back empty on 2 turns in 6 and cut short on the rest. The model provider now watches what each model spends on thinking, adds that much (with headroom, up to 3,000 tokens) to its later requests, and keeps the same amount of the context free. A reply that was nothing but thinking is asked for once more. The thinking itself is never shown or stored, whether the server sends it apart or the model writes it between `<think>` tags. What a model needs is learned again after a restart, so its first turn can be slow. The same goes for the reader: an answer cut off by the thinking is asked for once more with room for both. The proxy endpoint does the same for other frontends: asked directly with a 120-token limit, a 30B reasoning model returned thinking and no answer 8 times in 8; the same request through the proxy was answered on its first try 8 times in 8, half of them streamed. On the benchmark this took a 30B reasoning model from 25 of 32 changes with 4 failed readings to 27 and 28 of 32 with none.

**Tense.** You will usually write your own part as "I sit down across from her": first person, present tense. A small model follows that. With a style that asked for the past tense, about one first reply in five came back in the present, and once the first reply is in the wrong tense the rest of the session follows it. Two things are done about it when the world's style names a tense:

- The note sent with your message ends on the tense, with a verb in each form: "Past tense throughout (she said, she looked), never the present (she says, she looks)." Naming the tense without the example verbs made no measurable difference.
- A reply that speaks of your character as "you", in a world whose style asks for the third person, is treated the same way and shares the one rewrite. It is judged outside quoted speech: two or more of "you" and "your", or one at the head of a sentence. After an opening passage written as "You step off the boat…", a 12B model wrote "you" in 24 of 24 replies; with the rewrite, in 9 of 24 ([BENCH.md](../BENCH.md#how-the-narrator-writes)).
- So the cause is dealt with first. On the first turn of a session that began from an opening, an opening that speaks to the reader ("You step off the boat…") or is in the wrong tense is reworded once into the world's own voice (`opening.ts`), at a low temperature, and kept only if it passes four checks: no "you" outside speech, the tense the style asks for, a length between 0.7 and 1.4 of the original, and every spoken line still there. The passage as written is kept as a second version of the first message. With that, the same test gave "you" in 1 of 24 replies, and none needed rewriting.
- Wording the narrator has used in several recent replies is found without a model (`worn.ts`) and listed on the Debug tab. It is not sent back to the narrator: named phrases came back about three times as often as phrases left alone.
- A reply that still comes back in the other tense is thrown away and written once more. The first try is kept in the Debug tab. The check counts a few dozen common verbs outside quoted speech and only acts when one tense clearly outnumbers the other, so it is for stories in English; in another language it does nothing.

### 3. Reading the reply

A second model call is given the record, your message and the reply, and must answer with a JSON object that fits a schema built for this world at this moment. The schema is a checklist:

- one plain sentence on what happened, written first so the model reads the exchange before it fills in anything;
- one list per field the reader may change, where names and options can only be ones that are on record;
- one list per type the reader may add to (new characters, locations, items);
- a list for statements that disagree with the record.

For facts about where someone is or who holds something, the reader must also say whether the exchange *changes* it or it *was already so*, and quote the words. That distinction is what separates an event from a contradiction: "she hands him the key" is a change; "he took out the key he had been carrying all along", when the record says someone else holds it, is a conflict.

Reading is done at temperature 0. If the model server refuses the schema, the request is retried without it and the answer is parsed as best it can be.

### The follow-up question

Small models miss things in long replies. After the first reading, Loom Scribe asks at most four narrow questions when the exchange gives it reason to:

- *Where is the player?* when the exchange names another place and the first reading did not move them.
- *Where is this character?* for a character the record places elsewhere whom the exchange names.
- *Who holds this item?* for an item the exchange names that the first reading said nothing about.

Each answer must come with a quote from the exchange, and only an answer that differs from the record counts. The follow-up is a second, much smaller call, and it runs on a minority of turns. If it fails, the first reading stands.

### What was said aloud

A character's secrets are never on the checklist: a model asked what her secrets are now copies them out of the prompt. One narrow question is asked in its place, on the turns where a character with a secret says a word that touches one: for each secret, *does she give it away in what she says aloud here?* The answer is a quote and one of three words: reveals, denies or neither. It is believed only when

- the quote is found in that character's own speech in the reply. A paragraph whose narration names somebody else and not her is left out, since a narrator sometimes writes the player's line too, and the player saying it is not her owning up;
- the quote is not made of questions alone ("Revenue men? At the landing stage?" gives nothing away);
- the quote shares two words of substance with the secret, or one where it is the thing she says she did ("I put out the light"). One shared word anywhere was the first rule, and in play it took "I keep my log private" for an admission that she had torn a page out of it.

A secret that passes moves to **Admitted**. From the next turn the narrator is shown it there, as something said aloud and not to be denied again, and no longer among the things to hide. The same question covers the secrets already admitted: an answer of "denies", in words that are hers and touch the secret, is a contradiction, and the reply is written again once with the admission restated.

This is one more small call, made only on turns where it has something to ask about. It reads English, like the nudges. The figures, and where it goes wrong, are in [BENCH.md](../BENCH.md#what-a-character-has-admitted).

### The clock

The day and the time of day live in one entry, *Now*, that the narrator is always shown. They are not on the checklist. The first version put them there, and in the one benchmark run made that way the rest of the reading came out slightly lower on every count. One run cannot tell that from chance, but there was no reason to risk it: who is where matters more than what hour it is.

So the clock has a question of its own (`src/server/clock.ts`), asked only when the exchange uses a word about time. The model is shown the recorded day and time of day and the exchange, and answers with three things in this order: the words of the narration that show the time, the part of the day, and the day. The order matters. Asked for the hour first, a 12B model answered "evening" and then quoted "It was full night".

The answer moves the clock only if:

- it differs from the record;
- the quoted words are in the exchange, outside anybody's speech (`"Come back at dawn," she said` is talk about a time);
- the quote is not a length of time or another day's ("all morning", "since last night").

Two things are done in code and not left to the model. If the quoted words name exactly one part of the day, that is the answer, whatever the model chose: it quoted "Dawn." and answered "morning". And if the time of day has gone back round, from night to morning, and the model left the day alone, a counted day moves on by one. Small models report the morning and forget the night: 1 of 3 day changes found before this rule.

Changes to the clock show as chips under the reply like any others, and Undo takes them back.

### 4. Checking the reading

The model's answer is a proposal. Before anything is recorded it goes through checks that use no model:

- A proposal that only restates the record, in the same or other words, is dropped.
- A long passage lifted from the narration into a short field is dropped.
- A value for a hard fact that differs from the record is never a change. It is a contradiction.
- Anything reported about a character who is dead is a contradiction.
- A quote that cannot be found in the exchange halves the reader's confidence.
- An item reported as lying in a room while its holder is standing in that room waits for review, unless the words say it was put down.

Two more checks read the reply directly, in English only: a hair or eye colour that differs from a present character's record, and a mark on the wrong side (a scar on the right hand that the record puts on the left).

Each surviving change is then applied or sent to review. It waits for review if its field is high-risk (a change of status) or if confidence is below the world's auto-apply threshold.

### 5. Contradictions

What happens to a contradiction depends on the field (see the tables in [Worlds](worlds.md#what-is-tracked-field-by-field)):

- **Rewrite.** For a character's status, for who holds what, for appearance when a plain text check confirms the slip, and for a character denying a secret they have already told, the reply is written again once, with the fact restated. The second version replaces the first on screen and is read again. The Debug tab keeps the version that was replaced.
- **Remind.** For softer conflicts, such as a character in the wrong room, the reply stands and the fact is restated quietly at the top of the next turn's world state.
- **Ignore.** For fields that are meant to drift, such as mood or outfit.

A rewrite is reserved for cases beyond doubt: a named person, place or option differs, or a model-free check confirms it. A model's opinion that two descriptions differ earns a reminder at most. A contradiction reported on a link, a choice or a yes/no is dropped unless it names what the text has instead (a person or place on record, one of the options, yes or no), which is how the vague reports of a reader that thinks aloud are kept from rewriting a good reply. Anything still in conflict after a rewrite becomes a reminder.

### 6. The running summary

When a turn could not fit all of its chat history, the oldest messages are folded into the session's summary, and from then on the summary is sent in their place.

- Enough is folded at once that the remaining chat takes about half the room, so folding happens every so often and not every turn. The newest four messages are never folded.
- The summary is rewritten on every fold, not appended to.
- It is capped at 15% of the context, between 150 and 500 tokens. A model that overruns is asked once to shorten it; whatever is still over loses its oldest sentences.
- If the summary call fails, nothing is lost: the messages stay as they are and the next turn tries again.

### Recall

A summary keeps the thread and loses the wording. So when the narrator can no longer see part of the session, either because it was folded into the summary or because it was left out for room, your newest message is compared with what the narrator wrote back then. Up to three passages that bear on it are put back into the system prompt, word for word and in story order, under **Already told**, with a line saying that every name, number and event in them stands as written.

- By default no model is involved. The narrator's earlier replies are cut into pieces of a paragraph or two and scored with BM25 against the words of your message. A piece must share two content words with it, or one that is rare in the session: sharing "lamp" in a story about a lighthouse proves nothing.
- Only the narrator's text is brought back, never your own lines, which are in your voice and not the story's.
- It costs at most 6% of the context, between 120 and 350 tokens.
- Matching words finds "the hive" and misses "the bees' house". Word endings are trimmed for English only.
- With a **recall model** chosen in Settings, meaning is compared as well. Each piece is turned into a vector by the embedding model, once, and kept in the database; your message is embedded on each turn (a few milliseconds) and compared with all of them. A piece's score is how far it stands out from the others in closeness, plus its word score, so a passage can come back for its words, for its meaning, or for both. The Debug tab says which. This needs at least eight pieces to compare; before that, words alone decide.
- The vectors are made from your story's text and stay in your database. They are removed with the world, and are not part of an export: an imported world makes its own.
- If the embedding model cannot be reached, the turn goes on with words alone and the Debug tab says why.
- The Debug tab lists what was recalled on a turn. A world setting turns it off.

How the passages are shown matters. Three ways were tried on a 12B model, 24 replies each from the same three sessions, asking for a ship's name, home port and crew that the narrator had given eight turns earlier. Under a heading that only said the passages were from earlier, 68 of the 72 details came back right. Worded as settled fact and placed last before the writing rules, 72 of 72. Placed beside the newest message instead, 48 of 72. The second is what Loom Scribe does.

How much recall helps at all was checked once, on a 12B model with the context cut to 2,500 tokens so that early replies dropped out. The narrator was asked to name a ship, seven unrelated turns followed, and it was asked for the name again. Five sessions each way: with recall the same name came back in 3, without it in none. That is a small sample, and recall is no guarantee: in one session the passage was put back in front of the model and it made up another name all the same. The running summary had kept the name in 2 of the 10 sessions.

Recall by meaning was measured twice with `nomic-embed-text-v1.5`. On the recall benchmark (`loom-scribe bench --recall`: 20 messages against the 140 passages of the benchmark's own narration) words alone found 8 of 8 scenes named in their own words and 4 of 8 spoken of in other words; with meaning added, 8 of 8 and 6 of 8. And through the whole turn on a 12B model, three sessions, asking for "a vessel that sank in front of you" eleven turns after the narrator had told of a wreck in words the question shares none of: by words the passage came back in 0 of 12 replies and the ship was named right in 4 (the summary had kept it in one session); with the recall model, in 8 of 12 and 8.

Two limits. A message about nothing that was told still brings passages back, because some passage is always the closest: three for each of four such messages in the benchmark, against two or so by words alone. It costs the same small budget and no more. And a bar set high enough to stop that was tried and dropped: it looked right on 140 passages and then missed the one that mattered in a real session of 34.

The summary carries the thread of the story. It is written by the extraction model (the chat model unless you set another), it is short, and it loses detail. Facts that must survive belong in the record, which is why the two are kept apart.

## Why a checklist and not free-form output

An earlier version asked the model for a free list of changes. Small models invented field names, renamed characters and reported the same fact in three ways. A fixed checklist, with names and options limited by the schema to what is on record, removes those failures before they can happen and leaves the model only the question it is good at: did this happen in the text or not.

## What it cannot do

- It reads English. The model-free checks are English-only; the rest follows the model.
- It does not understand the story. It tracks the fields a template defines and nothing else.
- It cannot stop a model from describing what your character sees, feels or does, or from ignoring a move you made. It ends a reply where your character is given a spoken line, and no more than that. It can only make those slips visible and cheap to undo.
- It does not remember everything. Once a message is folded into the summary, its detail is gone from the model's view unless it is in the record or [recall](#recall) brings the passage back, and recall only looks when your message touches on it.

Measured behaviour for several models is in [BENCH.md](../BENCH.md).
