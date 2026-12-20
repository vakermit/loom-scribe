# Benchmark results

How well different local models keep the record. These numbers are about **reading** a story for changes, not about how well a model writes one.

Measured with Loom Scribe 0.1.0 on 20 December 2026, each model loaded alone in LM Studio at an 8,192-token context, one run per model:

```sh
bun run bench --model <model-id> --verbose
```

## Results

| Model | Size | Changes found | Conflicts caught | False conflicts | Unasked-for proposals | Quiet turns left alone | Needless rewrites | Long replies | Seconds per reading |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WeirdCompound v1.7 | 24B | **32/32** | **9/9** | 1 | 81 | 10/11 | 1 | 6/8 | 14.4 |
| MN Violet Lotus | 12B | 30/32 | 8/9 | **0** | 46 | **11/11** | **0** | **8/8** | 4.0 |
| Violet Twilight v0.2 | 12B | 29/32 | 7/9 | **0** | 63 | 10/11 | **0** | 7/8 | 6.1 |
| Qwen3 30B-A3B (abliterated finetune) | 30B | 27/32 | **9/9** | 4 | 65 | 9/11 | 3 | **8/8** | 19.1 |
| Gemma 4 12B (obliterated) | 12B | 19/32 | 4/9 | 1 | 26 | 10/11 | **0** | 0/8 | 28.9 |
| Gemma 4 E4B (obliterated) | 7.5B | 17/32 | 4/9 | 5 | 33 | **11/11** | **0** | 5/8 | 4.0 |
| Dolphin 2.9 Llama 3 | 8B | 11/32 | 7/9 | 2 | 100 | 8/11 | 1 | 2/8 | 4.6 |
| Nous Hermes 2 Mistral DPO | 7B | 10/32 | 7/9 | 6 | 22 | **11/11** | 5 | 3/8 | 1.2 |

Two models had readings that failed outright because the answer was not usable JSON: Gemma 4 12B on 22 of 55 exchanges and Gemma 4 E4B on 2. A failed reading counts as a miss, so their scores above include those failures. Both reason before they answer.

The cause was confirmed on the third model that reasons, Qwen3 30B-A3B: the thinking used up the room allowed for the answer. It first scored 25/32 and 8/9 with 4 failed readings. Loom Scribe now notes how much a model spends thinking and allows that much more, and asks once more when an answer was cut off by it. Measured again, twice, no reading failed, and it found 27/32 and 28/32 with 9/9 conflicts both times. The row above is the second of those two runs, the one whose full output was kept. The two Gemma models have not been measured again since, so their rows still show the old behaviour and are a floor.

## Long replies the reader was not tuned on

The five long replies in the table were tuned on, as the caveats say. A second set was added later to check them: ten replies of 230 to 610 words that a 12B model wrote in the sample world when asked for five or six paragraphs, kept exactly as they came. One invents a boy in the lamp room, one calls a gallery a landing stage, one ignores the player's move, one ends on a menu of choices. The moves, handovers and arrivals in them (16 in all) were written down from a careful reading before the reader saw any of them, and the reader has not been changed since.

| Model | Changes found | Wrong moves or handovers saved | Seconds per reading |
| --- | --- | --- | --- |
| MN Violet Lotus 12B | 14/16 | 2 | 8.3 |

Both wrong ones came from a single reply, in which the keeper goes upstairs and comes back down within a paragraph and the reader left her upstairs. The other models have not been run on this set.

**Reading a long reply in pieces does not help.** It seemed likely that a small model would miss less if a long reply were split at a paragraph break and each part read by itself. Tried on these ten replies: read whole, 14 of 16 found and 6 structural changes saved that were not on the list (a count that includes fair additions, such as a character the reply introduces); in two halves, 13 of 16 and 9; in three parts, 13 of 16 and 9, at twice the time. A part read without what came before it loses who is where, and the reader guesses. Replies are read whole.

## Day and time of day

`bun run bench --time` reads fifteen exchanges written for the clock (`src/bench/time.ts`), with Day 1, afternoon on record. In eight the narration moves the time on, twice across a night and once by three days. In seven a time is only spoken of, remembered, planned for or given as a length of time.

| Model | Changes found | Wrong changes to the clock | Clock moved when time was only spoken of |
| --- | --- | --- | --- |
| `mn-violet-lotus-12b` (Q4_K_M) | 10/10 | 0 | 0/7 |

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

## What the columns mean

The corpus is 50 short exchanges set in the sample world, each with the changes a careful reader should record, followed by five long replies taken from real play and scored apart.

- **Changes found.** Of 32 changes the corpus expects (a move, a handover, a new character, a change of mood), how many the model proposed.
- **Conflicts caught.** Of 9 planted contradictions (the wrong eye colour, a dead character walking in, a key in the wrong hands), how many were flagged.
- **False conflicts.** Contradictions reported where the reply did not contradict anything.
- **Unasked-for proposals.** Changes proposed beyond what the corpus lists, across all 50 exchanges. These are not all wrong. Many are reasonable (a mood the corpus did not bother to list); some are noise. Read them with `--verbose`. A high number means a busier chip strip and more to undo.
- **Quiet turns left alone.** Eleven exchanges in which nothing structural happens. A model passes one when it records no move, handover or new arrival.
- **Needless rewrites.** Times a reply would have been thrown away and rewritten for a contradiction that was not there. This is the mistake a player notices most.
- **Long replies.** Of 8 changes buried in five long, busy replies, how many were found. The benchmark also prints a line for the ten untuned long replies described above.
- **Seconds per reading.** Average wall-clock time for one reading on the test machine, including the follow-up question on the turns that need one. Use it to compare models with each other, not as a prediction for your hardware.

## Reading the results

**The 12B Mistral Nemo finetunes are the practical choice.** MN Violet Lotus and Violet Twilight find nine changes in ten, raise no false conflicts, never rewrite a reply for nothing, and read in four to six seconds.

**The 24B model reads best and costs most.** WeirdCompound found every expected change and every planted conflict, but took over 14 seconds a reading, proposed nearly twice as many extra changes, and rewrote one reply needlessly. It is a good extraction model if you do not mind the wait.

**Models of 7B to 8B are not good enough readers.** They find about a third of the changes. A small, fast extraction model is tempting, and Nous Hermes reads in a second, but it misses most of what happens and rewrites replies for no reason.

**Models that reason before answering read well and slowly.** Given room to finish thinking, Qwen3 caught every planted conflict and all the long-reply changes, with no failed readings. It also took 19 seconds a reading, proposed more extra changes than the 12B models, raised 4 false conflicts and rewrote 3 replies for nothing. The two Gemma rows predate the fix and are a floor.

**Bigger is not automatically better.** The 30B model scored below both 12B models on changes found.

## Caveats

- **The reader was developed against MN Violet Lotus.** Prompt wording and the checks were tuned while watching that model, so its score is the most flattering in the table. The five long replies in particular came from play with that model and were tuned on directly. They show that the tuning worked; they are not independent evidence.
- **One run each**, except where a row says otherwise. Reading is done at temperature 0, but results still move a little between runs. Across four runs of MN Violet Lotus on closely related versions of the code, changes found stayed at 30/32 and unasked-for proposals ranged from 46 to 49.
- **The corpus is small and in one style.** Fifty exchanges of third-person, past-tense English prose in one setting. A model's score here is a guide to how it will read your story, not a promise.
- **Scores describe the whole reader, not the model alone.** Each number includes the follow-up question and the model-free checks. Some of the caught conflicts (hair and eye colour, left and right) are caught without the model.
- **Quantisation and hardware are not controlled.** Each model ran in whatever build was installed.

## Measuring your own model

```sh
bun run bench --model <model-id> --verbose
```

Load the model in your model server first. The run takes a few minutes for a 12B model. If you add a row here, give the model's name and size, and say if anything about your setup differs from the above.
