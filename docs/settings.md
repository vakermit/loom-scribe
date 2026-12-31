# Settings

Settings has a line for how the page looks, and then two halves. **Model server** applies to the whole app. **This world** applies to the world you have open.

## Remote access

**Remote access…** opens the page that lets your phone or another computer play here, signed in by a link or a QR code. See [Remote access](remote.md).

## Adventure builder

**Look things up on Wikipedia and Fandom wikis** lets the [adventure builder](builder.md#looking-it-up) find pages for the names in your sketch and show the ones you tick to the model. Off by default. With it on, only the names you choose to look up leave this computer, and only to en.wikipedia.org and the Fandom wiki you name. Kept in the database, so it holds for every device that plays.

**Model that reads images** is chosen on the builder's screenshot page, for [importing a chat from screenshots](builder.md#from-screenshots-of-a-chat). Empty until you choose one.

## Appearance

**Light or dark** switches the page between its dark look, a light one for daylight, and **Follow this device**, which takes whichever your system is set to and changes with it. Dark is the default. The choice applies at once, is kept in this browser only, and is not part of any world or export.

**Text size** makes all the text bigger or smaller, from 80% to 130% of full size. **Automatic**, the default, is full size on a computer and 90% on a phone-sized screen. Like light or dark, it is kept in this browser only, so your phone and your computer can each have their own. On an iPhone the box you type in stays at least 16px, because a smaller box makes the iPhone zoom the page when you tap it.

On a phone or a narrow window the page is one column: the story, with **Record** in the top bar to switch to the record and **Story** to come back.

## Model server

| Setting | Default | Meaning |
| --- | --- | --- |
| Provider | LM Studio | Which backend module talks to the server: *LM Studio*, *Ollama*, *KoboldCpp*, or *OpenAI-compatible server* for everything else. See *Providers* below. |
| Base URL | `http://localhost:1234/v1` | The server's OpenAI-style address, ending in `/v1`. |
| API key | empty | Only for servers that ask for one. Stored on this machine and never shown again. The `LOOM_SCRIBE_API_KEY` environment variable overrides it. |
| Chat model | none | Writes the story. |
| Recall model | none | An embedding model, such as `nomic-embed-text` (about 80 MB). With one chosen, an earlier scene is brought back when you speak of it in other words, not only when you repeat its words. See [How it works](how-it-works.md#recall). With LM Studio, `loom-scribe start` loads it and `loom-scribe doctor` checks it. Leave it empty and recall matches words only, with no model involved. |
| Extraction model | same as chat model | Reads each reply for changes and writes the running summary. A model that is good at following a JSON schema matters more here than one that writes well. Measure candidates with `bun run bench --model <id>`. |
| Longest reading, in seconds | 120 | How long the reading of one reply may take before it is given up and the story goes on without it. It matters with models that think before they answer, which can spend minutes on a reply and return nothing. A reply that was not read says so underneath, with **Read it again**. 0 means no limit. |
| World for the proxy endpoint | automatic | Which world other frontends get when they use the `/v1` address. Automatic works while there is only one world. See [API and proxy](api.md#the-openai-compatible-endpoint). |

Using a different extraction model means your model server must be able to serve both. In LM Studio that means having both loaded, or letting it load models on demand, which adds a wait when it swaps.

### Which models are listed

The chat and extraction lists show only the **suggested** models: those [the benchmark](../BENCH.md) measured as good at following the story, that are on this computer, and that fit the graphics card with 8K of context. Each says what it is best at and how long a reading takes. Tick **Show every model** for the rest. With nothing measured on this computer that fits, every model is listed, and a starter is suggested in its place: MN Violet Lotus 12B, small, quick and one of the best readers measured, with how to get it. To measure a model of your own, load it and run `loom-scribe bench --model <id>` (see [BENCH.md](../BENCH.md)); then add it to the catalog as [Development](development.md) says.

The graphics memory is read from the card: NVIDIA's own tool (nvidia-smi), or on a Mac the share of its memory the graphics side may use. Anywhere else, or to override it, set it on the Models page.

### The Models page

**The Models page** (linked under the model lists, or at `/models`) lists every model on this computer: its size, whether it fits the card, whether it is loaded and with how much context, its benchmark figures if it was measured, and whether it reads pictures. From there a model can be chosen to write, to read, to read pictures or to recall by meaning. Measured models that would fit and are not on this computer are listed under **Worth downloading**, with their page.

With LM Studio on this computer and its command line (lms) installed, the page also loads and unloads models, with the context length you choose. **Unload the other chat models first** is on by default, as a 16 GB card holds one large model at a time. With any other model server, load models there.

**Measure it** runs [the benchmark](../BENCH.md) on a model, in the background, one model at a time, with its progress and the time left shown at the top of the page and a **Stop** button. With LM Studio on this computer the model is loaded alone at 8,192 tokens first, as the benchmark's figures assume, and what was loaded before is put back afterwards. A run takes about 30 minutes to 2 hours; story replies wait their turn meanwhile. The result is kept on this computer and the lists go by it from then on, ahead of the figures in BENCH.md, as this card's speed is what matters. A run stopped by hand after fewer than half its changes is shown but not judged.

**Measure it gives up after** (8 minutes by default) skips the rest of the run when a model's first 3 readings take longer than that together. Such a model is marked slow: every reply in play would wait on it. 0 never gives up.

Models too large for the card, those most of which would run in main memory, are gathered under **Too large**, closed, at the bottom of the page, and left out of the lists in Settings, even with **Show every model** ticked. A model chosen already is still listed.

### Providers

All four talk to the model through the server's OpenAI-compatible `/v1` address. What differs is how much each can tell you in the model list.

| Provider | Default address | The model list shows |
| --- | --- | --- |
| LM Studio | `http://localhost:1234/v1` | Every model on disk, which are loaded, embedding models apart, and each loaded model's context length. `loom-scribe start` can start its server and load models for you. |
| Ollama | `http://localhost:11434/v1` | Every model on disk, which are in memory, embedding models apart, and the context length each is served with. |
| KoboldCpp | `http://localhost:5001/v1` | The one model it was started with, and the context length it was started with. |
| OpenAI-compatible server | `http://localhost:8080/v1` | Model names only. |

**Ollama and context length.** Ollama decides the context length itself, and a request through its OpenAI-compatible address cannot ask for another. Set the world's **Context length** to the figure the model list shows beside the model. To change what Ollama serves, set `OLLAMA_CONTEXT_LENGTH` before starting it, or make a model with `PARAMETER num_ctx` in a Modelfile. A world set higher than the server's real context loses the start of its prompt without any error, and the start is where the record is.

**KoboldCpp** serves one model, so the reader and the narrator are the same model, and recall by meaning needs KoboldCpp started with an embedding model as well.

The Ollama module has been run against a real Ollama (model list, chat, streaming, and whole turns with narration and reading). The KoboldCpp module was written from KoboldCpp's API reference and tested against a stand-in server; it has not been run against KoboldCpp itself.

## This world

A world keeps its own context length, temperature and sampling (below), and remembers the models it was last played with: each reply records the chat and extraction models on the world, and the model in the reply's details (Debug on). When you open a world and other models are chosen, a bar says so and offers to **Load** the world's model at the world's context length (unloading the one it replaces) or to **Keep** the current ones for this world. It also says when the chosen model is loaded with another context length than the world is set to, and offers to load it again or to set the world to match. A world template file leaves the models out, as they belong to one computer.

| Setting | Default | Meaning |
| --- | --- | --- |
| Context length | 8192 | Tokens the model can hold. Match the context length the model is loaded with. |
| World state budget | 2000 | The most tokens of record sent per turn. The real figure is lower when the context is small. |
| Reply length | 500 | Tokens kept free for each reply, and the limit given to the model. |
| Temperature | 0.8 | Higher is more varied. Applies to narration only; reading is always done at 0. |
| Top P, Top K, Min P, Repeat penalty, Presence penalty, Frequency penalty | empty | More control over how the narrator's model picks each word. An empty box is not sent at all, and the model server's own setting applies (in LM Studio, the model's preset). See *Sampling* below. |
| Auto-apply threshold | 0.6 | Changes the reader is less sure of than this wait for review. 0 applies everything except high-risk changes and the few cases the checks hold back as ambiguous. |
| Extraction | Automatic after each reply | *Off* stops the second model call. You then keep the record by hand. |
| Story summary | Automatic when needed | *Off* leaves older messages out once they no longer fit, with no summary in their place. |
| Bring back earlier passages that bear on your message, once the story has outgrown the context | on | When part of the session is no longer sent, passages of it that bear on your newest message are shown to the narrator again, word for word. They are found by the uncommon words they share with it and, when a recall model is chosen, by meaning as well. No chat-model call either way. See [How it works](how-it-works.md#recall). |
| Rewrite a reply once when it contradicts an established fact | on | Off turns every contradiction into a quiet reminder on the next turn. |
| End a reply where the narrator starts a paragraph with the player character's name | on | Stops the model as it begins to write your character's part: a paragraph that opens with their name, or a quoted line given to them. Turn it off if your story is told from very close to your character and replies end too early. |
| Keep replies to the point | on | Holds a reply to the number of paragraphs the style line names ("two or three short paragraphs" means three). Past that number a paragraph stays only if somebody speaks in it, and at twice the number the reply ends. Closing paragraphs in which nobody speaks and the narrator sums up the mood or tells your character's thoughts are cut as well. Nothing a character says is cut. What came off is shown on the Debug tab under **Cut from the end**. To get longer replies, name a bigger number in the style line; a style line that names no number sets no limit. |
| Break repeats | on | When the narrator starts to copy six words in a row that it has already written, in an earlier reply or earlier in the same one, the sixth word is swapped for the model's next choice and the reply carries on from there. Five words in a row are let through, so a fact said again ("the key at her belt") stands. A run never reaches across a line break or a quotation mark. Each swap costs one short extra request, and there are at most six in a reply. It needs a model server that reports its likeliest next words (LM Studio does) and a model that does not think before it answers; otherwise nothing happens. What was swapped is shown on the Debug tab. See [How it works](how-it-works.md#breaking-repeats). |
| Keep the story moving | on | Two one-off requests ride along with a turn when the scene looks stuck. When each of your last three messages asked a question, or two of the three came back to something a character in the scene is hiding (a word of one of their secrets, names aside), the narrator is asked to let something give: a character lets go of part of what they are hiding, or acts on what they want. It is never sent twice within three replies. When your message holds back (a dozen words or fewer of waiting, watching, nodding or saying nothing, with nothing asked and nothing said aloud), the narrator is asked to have another character make the next move. That one is sent every other turn at most. Both read English only. Turn the setting off for slow scenes you want left alone. |

The premise, narration style and player character are on the **World** tab under **World details**, not here.

### Sampling

At each word the model has a list of candidates with a likelihood for each. Temperature flattens or sharpens that list; the sampling settings cut it down, or tilt it against words already used, before one is drawn.

| Setting | Range | What it does | A usual value |
| --- | --- | --- | --- |
| Top P | above 0, up to 1 | Keeps the likeliest words that together make up this share of the likelihood. | 0.9 to 0.95 |
| Top K | 1 to 1000 | Keeps this many of the likeliest words. 1 always picks the likeliest, which makes replies repeatable. | 40 |
| Min P | 0 to 1 | Drops any word less likely than this fraction of the best one. Many roleplay model cards recommend it with a higher temperature. | 0.05 to 0.1 |
| Repeat penalty | 0.5 to 2 | Makes words already used less likely. 1 is off. High values make prose strange, and names start to change. | 1.05 to 1.15 |
| Presence penalty | -2 to 2 | Makes any word already used less likely, by the same amount however often it was used. 0 is off. | 0 to 0.4 |
| Frequency penalty | -2 to 2 | Makes a word less likely the more often it has been used. 0 is off. | 0 to 0.4 |

They apply to narration only. Reading the reply, summaries and drafts keep their own fixed settings.

A model's card often lists the settings its author tested with; those are the place to start. Leave a box empty unless you have a reason to fill it.

Top P and the presence and frequency penalties are part of the OpenAI API and every server takes them. Top K, Min P and Repeat penalty are extensions that LM Studio, llama.cpp, KoboldCpp and Ollama accept.

The DRY and XTC samplers, which some roleplay guides recommend against repetition, are not settings here: LM Studio ignores them when they are sent (tried, BENCH.md). **Break repeats**, above, does the job DRY does, on words rather than inside the model server. A hosted service that follows OpenAI's API strictly may refuse a request that carries them: the error it sends back is shown in the chat, and emptying the box fixes it.

## How the context is divided

Each turn the context has to hold, in this order of claim:

1. The reply (Reply length).
2. The premise and the running summary, if there is one.
3. The record, up to the World state budget.
4. The narration rules, then as much recent chat as fits in what is left.

Two limits keep one part from starving another:

- The summary may take at most 15% of the context, with a floor of 150 tokens and a ceiling of 500.
- The record gets what is left after the reply, the premise, the summary and a 400-token allowance for chat, up to its budget. When that is not enough for everything, every entry gets its short form before any entry gets its full one, so who holds what is never pushed out by one long character sheet.

Token counts are estimated from text length, on the high side. The Debug tab shows the estimate for each part of each turn.

## Suggested starting points

| Model context | Context length | World state budget | Reply length |
| --- | --- | --- | --- |
| 4096 | 4096 | 1200 | 400 |
| 8192 | 8192 | 2000 | 500 |
| 16384 or more | match the model | 3000 | 500 to 800 |

These are starting points, not measurements. Shorter replies are read more reliably, which is why the default style asks for two or three paragraphs. How much memory each context length takes is in [Choosing a model](models.md).
