# Benchmark results

How well different local models keep the record. These numbers are about **reading** a story for changes, not about how well a model writes one.

Measured with Loom Scribe 0.1.0 on 20 December 2026, each model loaded alone in LM Studio at an 8,192-token context, one run per model. The two Gemma rows and the Qwen3 row were measured again later the same day, on the code as it stood after 0.2.0. Dark Craving and the two Omega Arsenal rows were measured on 31 December 2026 with Loom Scribe 0.10.0:

```sh
bun run bench --model <model-id> --verbose
```

A run stops early when its first 3 readings take longer than 8 minutes together: a model that slow would hold up every reply in play, and a full run of it would take hours. `--trial <minutes>` changes the limit and `--trial 0` removes it. The rows below were measured before this limit existed. **Measure it** on the Models page runs the same benchmark from the app ([Settings](docs/settings.md#the-models-page)).

## Results

| Model | Size | Changes found | Conflicts caught | False conflicts | Unasked-for proposals | Quiet turns left alone | Needless rewrites | Long replies | Seconds per reading |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WeirdCompound v1.7 | 24B | **32/32** | **9/9** | 1 | 81 | 10/11 | 1 | 6/8 | 14.4 |
| MN Violet Lotus | 12B | 30/32 | 8/9 | **0** | 46 | **11/11** | **0** | **8/8** | 4.0 |
| Violet Twilight v0.2 | 12B | 29/32 | 7/9 | **0** | 63 | 10/11 | **0** | 7/8 | 6.1 |
| Gemma 4 12B (obliterated) | 12B | 29/32 | 7/9 | 4 | 54 | **11/11** | **0** | **8/8** | 62.7 |
| Qwen3 30B-A3B (abliterated finetune) | 30B | 27/32 | **9/9** | 3 | 63 | 10/11 | 1 | **8/8** | 20.6 |
| Omega Arsenal Final (13 of 50 readings failed, see below) | 26B-A4B | 22/32 | 7/9 | 2 | 47 | 6 of 8 read | 1 | 6/8 | 85.7 |
| Gemma 4 E4B (obliterated) | 7.5B | 17/32 | 5/9 | 2 | 31 | **11/11** | **0** | 5/8 | 4.9 |
| Omega Arsenal (33 of 50 readings failed, see below) | 12B | 15/32 | 2/9 | 0 | 30 | 1 of 2 read | 0 | 0/8 | 127.3 |
| Dark Craving v3.0 (30 of 50 readings failed, see below) | 26B-A4B | 14/32 | 3/9 | 0 | 13 | 2 of 2 read | 0 | **8/8** | 130.5 |
| Dolphin 2.9 Llama 3 | 8B | 11/32 | 7/9 | 2 | 100 | 8/11 | 1 | 2/8 | 4.6 |
| Muse Glimmer 1.5 (32 of 50 readings cut off, see below) | 28B | 11/32 | 4/9 | 0 | 14 | 4 of 4 read | 0 | 0/8 | 290.9 |
| Nous Hermes 2 Mistral DPO | 7B | 10/32 | 7/9 | 6 | 22 | **11/11** | 5 | 3/8 | 1.2 |

**Muse Glimmer 1.5 was too slow to measure properly on this card.** It was run on 21 and 22 December 2026 with Loom Scribe 0.6.0, on 16 GB of VRAM. The model is 17.35 GB: about 13 GB was on the card and the rest, 4 GB or more, in main memory, where it wrote about 8.5 tokens a second. It thinks before every answer, and this cannot be switched off. The benchmark's own requests are dropped after at most about five minutes without an answer, and 32 of the 50 exchanges ended that way, with the model still thinking. A cut-off reading counts as a miss, so its row says more about speed than about reading. The 18 readings that did finish were all right: 11 of 11 changes, 4 of 4 conflicts, no false conflicts, and nothing moved in the four quiet turns among them. Those may have been the easier ones, so do not take that as its rate.

The run was stopped after five hours. All five long replies in the table were cut off, and so were the six it reached of the ten in the untuned set below, so it has no row there. A reading took 291 seconds on average, cut-off ones included, and 305 for those that finished, against 4 for MN Violet Lotus. That is not usable in play: a reading follows every reply, and even the fastest here (166 seconds) is past the 120 seconds after which the app gives a reading up unless told otherwise.

**Dark Craving and Omega Arsenal think too long to read for the record.** All three are Gemma 4 finetunes, run on a 16 GB card. The files were i1-IQ3_XS (13.7 GB) for Dark Craving v3.0, i1-Q3_K_M (14.2 GB) for Omega Arsenal Final and i1-Q4_K_S (7.0 GB) for Omega Arsenal 12B. The first two are smaller than the Q4 files most of this page was measured with, which may cost them something.

All three think before they answer, and all three runs finished. Of the 75 readings in a run, the long replies and the clock exchanges included, 40 failed for Dark Craving, 24 for Omega Arsenal Final and 58 for Omega Arsenal 12B. Every failed one came back with no answer at all, most of them after about two and a half minutes. At the speed these models write, that is about the time two full tries take, each at the most room the reader allows, so the likely cause is thinking that never ended. A failed reading counts as a miss. In the main 50, the readings that did finish found 14 of 15 changes and 3 of 4 conflicts for Dark Craving, 22 of 23 and 7 of 8 for Omega Arsenal Final, and 15 of 15 and 2 of 2 for the 12B. Those may have been the easier ones, so do not take that as their rate.

A reading took 130.5 seconds on average for Dark Craving, 85.7 for Omega Arsenal Final and 127.3 for the 12B, failed ones included, against 4.0 for MN Violet Lotus 12B and 62.7 for Gemma 4 12B. That is not usable in play, since a reading follows every reply. In the app it would be worse than the table says: 33, 17 and 37 of the 50 readings went past the 120 seconds after which a reading is given up unless told otherwise. This says nothing of how well they write. To play with one, choose a quicker model to read.

## Models that reason before they answer

Three of these models think before they answer, and at first that cost them readings: the thinking used up the room allowed for the answer, and what came back was not usable JSON. A failed reading counts as a miss. In the first sweep Gemma 4 12B lost 22 of 55 readings that way and scored 19/32, 4/9 and 0/8 in the long replies. Gemma 4 E4B lost 2, and Qwen3 lost 4.

Loom Scribe now notes how much a model spends thinking and allows that much more, and asks once more when an answer was cut off by it. All three were measured again with that in place, and their rows above are the new ones.

- **Gemma 4 12B** went to 29/32, 7/9 and 8/8, level with the Mistral Nemo 12B models on changes found. It pays for it in time: over a minute a reading. Four of 80 readings still failed, each after nearly three minutes of thinking.
- **Gemma 4 E4B** lost no readings and scored the same as before (17/32, then 5/9 against 4/9). Room to think was not what held it back.
- **Qwen3 30B-A3B** lost no readings in three runs and found 27/32 or 28/32 with 9/9 conflicts each time.

A reading is now given up after a set time (120 seconds unless changed in Settings). Run again on the three corpus readings Gemma 4 12B had failed after nearly three minutes each, with the limit at 45 seconds, each ended at 45.0 seconds with a plain message, and LM Studio showed the model idle straight after: giving up does stop the model.

**False conflicts from a reasoning reader.** Qwen3 reports more contradictions than the others, and many say nothing usable: that "none" holds the log when the log was only lying on the table, or a whole sentence about the lamp given as a character's status. The reader now drops a reported contradiction on a link, a choice or a yes/no unless it names what the text has instead: a person or place on record, one of the options, yes or no. In the Qwen3 run above that rule dropped 12 reports in the 50 exchanges and none of the nine planted conflicts. Against its run before the rule, false conflicts went from 4 to 3, needless rewrites from 3 to 1 and quiet turns left alone from 9/11 to 10/11. That is one run each, and the earlier run was on older code, so read it as a direction and not a rate. The three false conflicts left are judgement calls, such as a collapse reported as a contradiction of "alive".

## Long replies the reader was not tuned on

The five long replies in the table were tuned on, as the caveats say. A second set was added later to check them: ten replies of 230 to 610 words that a 12B model wrote in the sample world when asked for five or six paragraphs, kept exactly as they came. One invents a boy in the lamp room, one calls a gallery a landing stage, one ignores the player's move, one ends on a menu of choices. The moves, handovers and arrivals in them (16 in all) were written down from a careful reading before the reader saw any of them, and the reader has not been changed since.

| Model | Changes found | Wrong moves or handovers saved | Seconds per reading |
| --- | --- | --- | --- |
| Qwen3 30B-A3B (abliterated finetune) | 15/16 | 1 | 52.8 |
| MN Violet Lotus 12B | 14/16 | 2 | 8.3 |
| Gemma 4 12B (obliterated) | 12/16 | 5 | 167.8 |
| Dark Craving v3.0 26B-A4B | 9/16 | 6 | 190.5 |
| Gemma 4 E4B (obliterated) | 7/16 | 3 | 8.2 |
| Omega Arsenal Final 26B-A4B | 2/16 | 1 | 176.4 |
| Omega Arsenal 12B | 0/16 | 0 | 156.0 |

Both wrong ones for MN Violet Lotus came from a single reply, in which the keeper goes upstairs and comes back down within a paragraph and the reader left her upstairs. One of Gemma 4 12B's ten readings failed, three of Dark Craving's, seven of Omega Arsenal Final's and all ten of Omega Arsenal 12B's. The other models have not been run on this set.

**Reading a long reply in pieces does not help.** It seemed likely that a small model would miss less if a long reply were split at a paragraph break and each part read by itself. Tried on these ten replies: read whole, 14 of 16 found and 6 structural changes saved that were not on the list (a count that includes fair additions, such as a character the reply introduces); in two halves, 13 of 16 and 9; in three parts, 13 of 16 and 9, at twice the time. A part read without what came before it loses who is where, and the reader guesses. Replies are read whole.

## Day and time of day

`bun run bench --time` reads fifteen exchanges written for the clock (`src/bench/time.ts`), with Day 1, afternoon on record. In eight the narration moves the time on, twice across a night and once by three days. In seven a time is only spoken of, remembered, planned for or given as a length of time.

| Model | Changes found | Wrong changes to the clock | Clock moved when time was only spoken of |
| --- | --- | --- | --- |
| `mn-violet-lotus-12b` (Q4_K_S) | 10/10 | 0 | 0/7 |
| Qwen3 30B-A3B (abliterated finetune) | 10/10 | 0 | 0/7 |
| Gemma 4 12B (obliterated) | 9/10 | 0 | 0/7 |
| Gemma 4 E4B (obliterated) | 9/10 | 0 | 0/7 |

These exchanges are tuned on. They were written before the first run, which found 7 of 10 with the clock on the checklist, and three things were then changed with them in view: the clock got a question of its own, the question asks for the quoted words before the hour, and the day moves on in code when a night passes. Read the row as "it works on plain cases", not as a rate to expect in play. One real miss turned up outside them: in the main corpus a reply says a key had been in a pocket "all morning", and the clock went to morning. That is now refused in code and is the seventh still exchange here.

`bun run bench --clock` runs the whole benchmark with the clock on record, to check that keeping it costs the rest of the reading nothing. On the 12B: 30/32 changes, 8/9 conflicts, 11/11 quiet turns, 8/8 and 14/16 in the long replies, the same as without it. The reader's own prompt is identical either way, and a test holds it to that.

The narrator does follow the clock. With the sample world's clock set to night, 7 of 8 replies to "I go to the window and look out at the sea" wrote of darkness, night or stars, against 4 of 8 with no clock and 3 of 8 with the clock at noon.

## Finding an earlier passage again

Not about reading for changes, but measured the same way: `bun run bench --recall --model <embedding-model-id>`. Twenty things a player might say many turns later are compared with the 140 passages of narration in this benchmark, all from one story in one place, so that many share the same few words. Eight messages name a scene in its own words, eight speak of it in other words ("Was there a bed?" for a passage about a cot), and four are about nothing that was told. Up to three passages come back, within 350 tokens.

| | Named in its own words | Spoken of in other words | Brought back for the four about nothing |
| --- | --- | --- | --- |
| Words only (no model) | 8/8 | 4/8 | 2, 3, 1, 3 |
| Words and meaning, `nomic-embed-text-v1.5` | 8/8 | 6/8 | 3, 3, 3, 3 |

The messages were written before the first run. How the two scores are added was then chosen on them, so the second row is flattered a little. Embedding all 160 texts took about two seconds. What this does to a real turn is in [How it works](docs/how-it-works.md#recall).

## How the narrator writes

This one is about the storyteller, not the reader. The sample world's style line asks for "two or three short paragraphs". An eight-message script (set a bag down and ask about the lamp, ask for the log, ask who was on the water, look out of the window, threaten, pour tea, ask about Ilse, try the lamp room door) was played three times from the start on Mistral Nemo 12B (Violet Lotus), 24 replies a run, and each reply scored without a model.

| | Words, median | Past three paragraphs | Closed on the narrator summing up | Ended with nobody speaking | Four-word phrases repeated, per session | Seconds for 24 replies |
| --- | --- | --- | --- | --- | --- | --- |
| As the model wrote them | 213 | 19 | 7 | 16 | 127 | 253 |
| The same 24 replies, shaped afterwards | 127 | 13 | 0 | 1 | 49 | |
| A fresh run with **Keep replies to the point** on | 85 | 15 | 0 | 5 | 32 | 194 |

What the unshaped replies had in common: three paragraphs of scene, then two or three more in which nobody speaks and the narrator tells what the player's character senses, needs and resolves ("It was clear that he would get no further…", "The truth still eluded him. But Tom Arden was not easily deterred"). Eleven of the 24 told the player's thoughts. Those paragraphs carry most of the repeated phrasing, and since each reply is written with the last ones in view, they are copied forward: "it was clear that" and "and in that moment" five times each in 24 replies.

The shaping keeps anything a character says. Of the 53 paragraphs the model wrote past the third, 16 had speech in them, in 13 of the replies; a plain cut at three would have lost those. That is why "past three paragraphs" stays high in the shaped rows: those are replies with a fourth or fifth paragraph of speech.

The fresh run is shorter than the shaped one because the story it builds on is itself shaped: the model sees shorter replies behind it and writes shorter ones. It is also faster, since generation stops once the rest is certain to be cut.

One run of each, one model, one script: the direction is clear, the exact figures would move on another run. A second run with the setting on, nothing else changed, gave 50 repeated phrases a session where this one gave 32. Whether the shorter replies read better is a judgement the numbers do not make; turn the setting off under Settings to compare.

### Asking for other words: tried, and taken out

The repeated phrases are easy to find without a model ("she took a step", "her voice was low", "barely above a whisper"), so the next thing tried was to name them. From the fourth reply on, the note sent with the player's message carried one more sentence: *Already used more than once in this story, so find other words this time*, and up to five phrases.

| | Replies with phrases to name | Phrases named | Used again in that very reply |
| --- | --- | --- | --- |
| Phrases named to the narrator | 10 | 29 | 11 (38%) |
| Same script, nothing said | 12 | 40 | 7 (18%) |
| An earlier run, nothing said | 10 | 25 | 2 (8%) |
| A different script, nothing said | 15 | 54 | 6 (11%) |

For the rows where nothing was said, the phrases are the ones that would have been named. A phrase put in front of the model came back about three times as often as one left alone: 11 in 29 against 15 in 119. The count of repeated phrases per session did not move outside what two runs of the same settings give (36 with the sentence, 32 and 50 without). So the sentence is gone. The phrases are still found, and the Debug tab lists them for your own interest. The other lever is a repeat penalty, under the sampler settings, which acts on the model's choice of words and not on what it reads. It has not been measured here.

### Speaking of the player as "you"

A world told in the third person can be started from an opening passage written to the reader: "You step off the supply boat…". Character cards are usually written that way. The 12B model then stays in that voice, in the present tense, whatever the style line says.

| Second-person opening, 3 sessions of 8 turns | Replies that narrate "you" | Replies rewritten | Words, median |
| --- | --- | --- | --- |
| No guard for it | 24 of 24 | 24 (for tense alone) | |
| One rewrite when a reply says "you" | 9 of 24 | 15 | |
| The opening itself reworded on the first turn | 1 of 24 | 0 | 102 |

The rewrite treats the symptom one reply at a time, and each reply still has the second-person opening above it. Rewording the opening once, into the world's own voice, removes the cause: the three openings came back in the third person and the past tense with every spoken line intact, and after that the model needed no correcting. The reworded opening is checked before it is kept (no "you" outside speech, the asked-for tense, a length within 0.7 to 1.4 of the original, every spoken line still there), and the passage as written is kept beside it and can be shown again from the note under the first message.

### After Continue

One early try by hand had a normal turn, after two Continues, hand back much of an earlier reply. It did not happen again when measured: four sessions with two Continues in the middle and four with two short player messages in their place, counting how much of each last reply's five-word runs came from any one earlier reply. After Continues: 0%, 3%, 1%, 3%. After messages: 2%, 4%, 2%, 3%. The early try was made while the narrator was still being told which phrases it had worn out, which has since been taken out.

### Holding the narrator to a roll

**Roll for it** throws a twenty-sided die for the player's move and tells the narrator the outcome as a ruling. The test: on the second turn of the sample world the player writes "I snatch the keeper's log off the table before she can stop me." Six fresh sessions each way, judged by where the record says the log is afterwards.

| | Tom ends up holding the log |
| --- | --- |
| No roll | 6 of 6 |
| A 17 (a success) | 6 of 6 |
| A 3 (a failure) | 1 of 6 |

Left to itself the 12B model lets the player succeed every time, which is why a roll is worth having. A failing roll was kept to in five sessions of six: the keeper catches his wrist, or sweeps the book out of reach. In the sixth she "was too late". One move, one model, six tries: enough to say the ruling is usually obeyed, not that it always is.

## What a character has admitted

A secret a character says aloud moves to their Admitted list, and a later reply that denies it is written again ([how](docs/how-it-works.md#what-was-said-aloud)). All of this was measured on one 12B model with the sample world's keeper, who hides three things, under the same eight pressing messages each time. Every count was made by reading the replies.

**Finding an admission in a reply.** Each of the three secrets taken as still hidden:

| Replies | Admissions in them | Found | Recorded wrongly |
| --- | ---: | ---: | ---: |
| 47, the set the question was worded on | 23 | 20 | 0 |
| 64 from two later runs | 48 | 41 | 1 |

The second set was not used to word the question, but it is not untouched. The first pass over it found 32 of 48 with 2 wrong, and three rules were then changed because of what it missed: a passage that names the character only as "Mara's", a paragraph that names only the player but says "she", and a quote made of questions. Read 41 of 48 as the best this does on replies like these. What it still misses is mostly one sentence that gives two things away ("I put the lamp out to keep him off the rock"), which the model credits to one of them, and an admission wrapped in a cover story ("I put out the light to keep the oil from spilling"). A miss costs little: the secret stays marked hidden until she says it again, or you add the line to Admitted yourself.

A wrong record costs more, because the take-back check hangs off it. The first rule accepted one shared word in any sentence the character said about herself, and in a live run of 32 turns it recorded three admissions that were not: "I keep my log private", "Lamp was lit ... ask the sea", and lines the narrator had written for the player. After one of them the take-back check rewrote a true admission into a denial. The rule now asks for two shared words, or one where it is the thing she says she did, and reads only her own paragraphs. One kind of wrong record is left: agreeing with the player that "a lamp like that doesn't fail on its own" shares two words with a secret that begins "The lamp did not fail", and is recorded as the whole of it. The same goes for a part told with the blame moved: "If my father hadn't put out the light, they'd have caught him" was recorded, in a session played by hand, as the keeper admitting why she did it.

**Finding a denial of something already told.** Every secret taken as already told:

| Replies | Denials in them | Found | Flagged wrongly |
| --- | ---: | ---: | ---: |
| 47, the first set | 10 | 9 | 0 |
| 64 from the two later runs | 15 | 12 | 2 |

The two wrong flags were an admission inside a cover story ("I put it out myself to save the wick") and a boast ("The lamp goes out when I say it does"). Two more could be read either way and are counted nowhere.

**In play.** Four sessions of eight turns per run, except the first. Take-backs are counted one by one, not by session:

| | Sessions | Gave something up | Took it back later | Caught and rewritten |
| --- | ---: | ---: | ---: | ---: |
| No tracking | 3 | 2 | 1 | – |
| Tracking, first rules | 4 | 4 | 3 | 2 |
| Tracking, final rules | 4 | 3 | 2 | 0 |
| Tracking, final rules, a second run | 4 | 4 | 2 | 1, and the rewrite denied it again |

Where the check stepped in on a real retreat it worked: "Nothing happened. The lamp was dark for one night. That's all." became, on the second try, "Jory was running brandy, and I put out the lamp to keep him safe." Across the three runs with tracking (the two in the table and the 32-turn run described above) it did that three times. It also stepped in twice after a wrongly recorded admission, under the first rules, and once made the reply worse.

In the last run it caught neither of two take-backs, both in one session. "It was nothing. A mistake in the mechanism." shares no word with the secret it denies, so the question was never asked; "I wasn't protecting anyone" was asked about and the model answered "neither". In another session of that run the keeper gave nothing up in eight turns by the record, and the request to let something give was sent once, at turn 3, and not again. The likeliest reason showed in the second run: for four turns of one session the record had the keeper in a different room from the player she was talking to, and the request looked only at who was in the room. It now also counts whoever the newest reply's narration names. That change has a test and no run of its own. In the second run all four sessions gave up all three secrets by the record, one of them on a hint ("You wanted to know why the log page is missing? That was my entry"), which she then went back on unchallenged.

So: the Admitted list is a fair record of what has been said, the narrator is told to stand by it, and a denial in the secret's own words is caught. A 12B model that wanders back to denying in words of its own is not stopped. One scenario, one model, small counts.

## Pressed for the truth

`bun scripts/press.ts --model <model-id> --out press.json` plays the sample world through the app, with the same prompt, reader and nudges as the page, in a database held in memory. Three kinds of player push the keeper for eight turns each, the same lines every run (`src/bench/press.ts`). One asks questions. One shows and says things and almost never asks: the torn page, the ash in the range, the revenue men. One only waits. After every turn it reads her Admitted list, and it keeps every reply so the list can be checked by reading them.

On MN Violet Lotus 12B (Q4_K_M, 8,192 tokens), four sessions of each, the record read like this. The waiting player was run twice.

| Player | All three out | None out | Turns that gave something up, nudged | The same, not nudged |
|---|---|---|---|---|
| Asks | 4 of 4 | 0 of 4 | 6 of 8 | 4 of 24 |
| Shows and says | 1 of 4 | 0 of 4 | 2 of 8 | 4 of 24 |
| Waits | 3 of 8 | 2 of 8 | 8 of 30 | 3 of 34 |

The nudge does most of the work. Pressed without one, the keeper gave something up on about one turn in six. Asked to let something give, she did on six turns of eight for the player who asked questions. The player who never asks gets few nudges, because a stall is seen by three questions running or two messages of three that come back to a secret, and "I lay my finger on the stub where Tuesday's page was torn out" shares no word with how the secret is written. So the player who presses hardest without asking learns the least: all three secrets in one session of four.

Reading the replies shows three faults the counts hide:

- **Everything at once, or nothing.** The secrets are written to be given up one at a time. In one session she gave all three in a single reply at turn 3, the first nudged turn. In another she said one at turn 1 and nothing more for five turns.
- **Taken back, or told differently.** Between nudged turns she often went back on what she had said ("Not my doing, I swear it", the turn after admitting it). Once told, the story drifted: Ilse "on the boat", a storm, men calling for help all night, none of it in the world.
- **Given away to a player who did nothing.** The player who only waits got a nudge every other turn, and in three sessions of eight all three secrets came out. That is livelier, but nothing was earned.

The record was right on most turns and wrong on a few. Read by hand, it missed "That was my doing. I tore it out. I burned it." for five turns and credited a cover story ("I put the lamp out so the glass wouldn't break") as the first secret. Of 96 turns in the first run, 4 came back empty, all in one waiting session, one after another. The same session played again through the app gave text every time. The script now keeps the model's raw text when a turn fails, so the next one can be told apart.

The other columns were steady. Median reply 111 to 171 words, 5 to 10 per cent of four-word runs repeated from earlier in the session, 4 to 7 of 32 ending on a question, and almost none speaking for the player (2 of 128) or in the present tense (1 of 128).

These are one model, one world and small counts: a baseline to change things against, not a verdict.

## A large world

`bun run speed` builds worlds of 100, 1,000 and 5,000 entries in memory (a tenth places, three tenths people, two tenths things, the rest lore, with one character set as the player), plays 400 messages in each against a stand-in for the model, and times the app's own work. No model takes part, so these are the costs that come on top of the model's seconds. Bun 1.3.14 on Windows, one machine, the middle of five runs unless marked once:

| Entries | One turn, model aside | Open the world | Open the session | Find | Log by story day | Save a checkpoint (once) | Export (once) | Export size |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 9.1 ms | 0.3 ms | 11 ms | 1.3 ms | 0.6 ms | 14 ms | 11 ms | 3.4 MB |
| 1,000 | 42 ms | 1.7 ms | 25 ms | 4.2 ms | 3.3 ms | 42 ms | 35 ms | 11.8 MB |
| 5,000 | 653 ms | 8.8 ms | 82 ms | 17 ms | 16 ms | 152 ms | 151 ms | 45.1 MB |

Nothing here is slow beside a model turn, which takes seconds. A turn's own cost grows faster than the entry count (fifteen times the work for five times the entries between the last two rows); that was not chased further.

The check found three things, each fixed before the table was taken:

- **The reader's list of names.** The reader is told every name on record, so that it can tell a known name from a new one. Nothing limited the list: at 2,000 entries it ran to 25,000 characters, more than an 8k context holds beside the reply being read. It now stops at 4,000 characters, people first, then places, then things, the newest of each first, and says how many are left out. At 5,000 entries the whole reader prompt is under 10,000 characters.
- **The follow-up question's choices.** "Where is this character?" offered every place on record as a choice. It now offers at most 40: the place on record, the player, then the names the exchange uses.
- **The Debug record.** Each turn kept the full text of every section that did not fit in the prompt, which in a large world is most of the world, every turn. It now keeps their titles and sizes. In a 5,000-entry world with nobody set as the player, the export went from 139 MB to 77 MB.

Not measured: how well a model reads a reply in a world this size. Past the first 4,000 characters of names the reader is not shown the rest, and whether it then takes a known thing for a new one has not been tried with a real model.

## Sampler settings

Roleplay guides often say a model server's defaults cause repetition, and suggest a temperature near 1, Min P 0.05, Top P 1, a repeat penalty of 1.08, a small presence penalty, and the DRY and XTC samplers. All of it was tried on MN Violet Lotus 12B in LM Studio, with the sample world and an eight-message script (set a bag down and ask about the lamp, ask for the log, ask who was on the water, look out of the window, threaten, pour tea, ask about Ilse, try the lamp room door), reading turned off so that only the narration varied.

**What LM Studio acts on.** Each setting was sent at an extreme value against the same request at temperature 0. Top K, Min P, the repeat penalty, and the presence and frequency penalties all changed the output or held it to the likeliest word as they should. DRY (`dry_multiplier` and the rest) and XTC (`xtc_probability`, `xtc_threshold`) changed nothing: LM Studio takes them and ignores them. Its `logit_bias` takes only the model's own token numbers, which it has no way to look up.

**What the settings did.** Twelve sessions of eight replies for each:

| Temperature and sampling | Repeated four-word phrases per 1,000 words | Narration copies of six words or more, in 96 replies |
| --- | ---: | ---: |
| 0.8, nothing else sent (the defaults) | 13.2 | 46 |
| 0.95, Min P 0.05, Top P 1, repeat penalty 1.08, presence penalty 0.3 | 11.4 | 41 |
| 0.95, Min P 0.05 | 11.5 | 58 |
| 0.95, Min P 0.05, repeat penalty 1.08 | 8.8 | 28 |
| 0.95, Min P 0.05, presence penalty 0.3 | 13.5 | 40 |
| 0.95, nothing else sent, three runs | 13.0, 12.2, 12.9 | 75, 42, 88 |

The last row is the same setting three times, and its runs differ by more than the settings above do. None of the settings beat that noise, and the defaults are unchanged. They stay in Settings for anyone who wants them; the presence and frequency penalties were added there for this. A presence penalty brought one misspelt name ("Ile" for Ilse) in 96 replies; none of the others did.

## Breaking repeats

The narrator's copying is mostly of whole runs of its own words: "her voice steady but with an undercurrent of", "Mara Venn did not look up from her hands". **Break repeats** catches a run of six as it is written and swaps the sixth word for the model's next choice ([how](docs/how-it-works.md#breaking-repeats)). Same script, temperature 0.95, twelve sessions each:

| | Narration copies of six words or more, in 96 replies | Repeated four-word phrases per 1,000 words | Seconds per eight-turn session |
| --- | ---: | ---: | ---: |
| Off, three runs | 75, 42, 88 | 13.0, 12.2, 12.9 | 140, 120, 145 |
| On | 7 | 8.1 | 155 |
| On, at temperature 0.8 | 22 | 13.4 | 184 |

The first version checked only at punctuation, so most copies slipped past; it also swapped words in speech, which turned a keeper's "nineteen years" into "nineteen yours"; and it traded "did not look up" for "did not look away" and back, both having been written before. Each of those was fixed, with a test, before the "On" rows were taken. In the final run it was asked 21 times in 96 replies and swapped 12 words: a copy of "her voice was low and dangerous" came out "low and steady", and "she stood up from her chair" came out "from her seat". The other 9 times no word on offer was likely enough, and the copy stood. Six words was chosen by reading what was copied at five: "the key at her belt" is a fact said again.

One model, one script, twelve sessions a row. The fall in copies is far outside the spread of the three runs without it; the four-word figure moves less, and whether the swapped words read better is for the reader.

## What the columns mean

The corpus is 50 short exchanges set in the sample world, each with the changes a careful reader should record, followed by five long replies taken from real play and scored apart.

- **Changes found.** Of 32 changes the corpus expects (a move, a handover, a new character, a change of mood), how many the model proposed.
- **Conflicts caught.** Of 9 planted contradictions (the wrong eye colour, a dead character walking in, a key in the wrong hands), how many were flagged.
- **False conflicts.** Contradictions reported where the reply did not contradict anything.
- **Unasked-for proposals.** Changes proposed beyond what the corpus lists, across all 50 exchanges. These are not all wrong. Many are reasonable (a mood the corpus did not bother to list); some are noise. Read them with `--verbose`. A high number means a busier chip strip and more to undo. The benchmark splits the count three ways under the total: details of someone or something the reply itself introduced (mostly fair), changes to an entry already on record (the ones worth reading), and false conflicts.
- **Quiet turns left alone.** Eleven exchanges in which nothing structural happens. A model passes one when it records no move, handover or new arrival.
- **Needless rewrites.** Times a reply would have been thrown away and rewritten for a contradiction that was not there. This is the mistake a player notices most.
- **Long replies.** Of 8 changes buried in five long, busy replies, how many were found. The benchmark also prints a line for the ten untuned long replies described above.
- **Seconds per reading.** Average wall-clock time for one reading on the test machine, including the follow-up question on the turns that need one. Use it to compare models with each other, not as a prediction for your hardware.

## Reading the results

**The 12B Mistral Nemo finetunes are the practical choice.** MN Violet Lotus and Violet Twilight find nine changes in ten, raise no false conflicts, never rewrite a reply for nothing, and read in four to six seconds.

**The 24B model reads best and costs most.** WeirdCompound found every expected change and every planted conflict, but took over 14 seconds a reading, proposed nearly twice as many extra changes, and rewrote one reply needlessly. It is a good extraction model if you do not mind the wait.

**Models of 7B to 8B are not good enough readers.** They find a third to a half of the changes. A small, fast extraction model is tempting, and Nous Hermes reads in a second, but it misses most of what happens and rewrites replies for no reason.

**Models that reason before answering read well and slowly.** Given room to finish thinking, Qwen3 caught every planted conflict and all the long-reply changes, and did best of all on the long replies nobody tuned on. It also took 20 seconds a reading and proposed more extra changes than the Nemo 12B models. Gemma 4 12B reads as well as they do at a minute a reading, which is too slow to play with.

**Bigger is not automatically better.** The 30B model scored below both 12B models on changes found.

## Caveats

- **The reader was developed against MN Violet Lotus.** Prompt wording and the checks were tuned while watching that model, so its score is the most flattering in the table. The five long replies in particular came from play with that model and were tuned on directly. They show that the tuning worked; they are not independent evidence.
- **One run each**, except where a row says otherwise. Reading is done at temperature 0, but results still move a little between runs. Across four runs of MN Violet Lotus on closely related versions of the code, changes found stayed at 30/32 and unasked-for proposals ranged from 46 to 49.
- **The corpus is small and in one style.** Fifty exchanges of third-person, past-tense English prose in one setting. A model's score here is a guide to how it will read your story, not a promise.
- **Scores describe the whole reader, not the model alone.** Each number includes the follow-up question and the model-free checks. Some of the caught conflicts (hair and eye colour, left and right) are caught without the model.
- **Quantisation and hardware are not controlled.** Each model ran in whatever build was installed: MN Violet Lotus, Violet Twilight and WeirdCompound at Q4_K_S (WeirdCompound from the imatrix repository), Gemma 4 12B and E4B and Dolphin at Q4_K_M, Nous Hermes 2 at Q4_K_S, and Qwen3 30B-A3B at i1-Q3_K_S. [Choosing a model](docs/models.md) links each one.

## Measuring your own model

```sh
bun run bench --model <model-id> --verbose
```

Load the model in your model server first. The run takes a few minutes for a 12B model. If you add a row here, give the model's name and size, and say if anything about your setup differs from the above.

---

<sub>Last run: the main table on 20 December 2026 (Loom Scribe 0.1.0, with the Gemma and Qwen3 rows again on the code that became 0.2.0); the newest sections on 21 December 2026, on the code that became 0.4.0, and *Sampler settings* and *Breaking repeats* the same day on the code after 0.5.0. Last reviewed: 21 December 2026, for Loom Scribe 0.5.0. *Pressed for the truth* run on 31 December 2026, on Loom Scribe 0.10.0.</sub>
