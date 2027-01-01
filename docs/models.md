# Choosing a model

Loom Scribe uses one model to write the story and, unless you choose another, the same model to read each reply for changes to the record. This page suggests a model for each size of graphics card, and says how much memory each choice takes and which file to download.

In Loom Scribe itself, the model lists in Settings suggest the measured models that fit your card, and the Models page lists every model on the computer with its figures ([Settings](settings.md#which-models-are-listed)).

Each model below was run on [the benchmark](../BENCH.md), at the size of file shown as **measured**. Other sizes of the same model were not measured. These are community finetunes of open models, made for fiction and roleplay with the usual refusals taken out. Read each model's page for its licence and what it is meant for.

## The short version

| Graphics memory | Suggested model | File | Context |
| --- | --- | --- | --- |
| 8 GB | MN Violet Lotus 12B | i1-IQ3_M (5.7 GB), or Q4_K_S with a few layers on the processor | 8K |
| 16 GB | WeirdCompound v1.7 24B | i1-IQ4_XS (12.8 GB) or i1-Q4_K_S (13.5 GB) | 8K, or 16K with the cache at Q8_0 |
| 16 GB, faster | MN Violet Lotus 12B | Q6_K (10.1 GB) | 16K |
| 32 GB or more | WeirdCompound v1.7 24B | Q6_K (19.3 GB) | 32K |
| 32 GB or more, long replies | Qwen3 30B-A3B abliterated | i1-Q4_K_M (18.6 GB) | 32K |

MN Violet Lotus 12B is the installer's suggestion, because it is the best reader that fits most machines: 30 of 32 changes found, no false conflicts, and four seconds a reading. WeirdCompound found all 32 and every conflict, but takes three and a half times as long and needs twice the memory.

## How much memory a model takes

Three things have to fit in the graphics card's memory:

- **The model file.** The sizes below are the download sizes.
- **The context.** Every token of context the model is loaded with takes memory, whether or not the story has filled it yet. Loom Scribe loads the model with the largest context any of your worlds is set to, 8,192 tokens unless you set more.
- **About 1 GB more** for the model server's working space, and on Windows for the desktop itself.

| Model | 8K context | 16K | 32K |
| --- | --- | --- | --- |
| MN Violet Lotus 12B, WeirdCompound 24B (Mistral, 40 layers) | 1.25 GB | 2.5 GB | 5 GB |
| Qwen3 30B-A3B (48 layers, 4 key-value heads) | 0.75 GB | 1.5 GB | 3 GB |

Those are for LM Studio's default cache. With **Flash Attention** on and the **K and V cache** set to **Q8_0** (in the model's load settings), the context takes half as much, at a small cost in quality. It is the cheapest way to fit a larger context.

So MN Violet Lotus 12B at Q4_K_S with 8K context needs 7.1 + 1.25 + 1 = about 9.4 GB, which is why the 8 GB row suggests a smaller file.

## 8 GB

**[MN Violet Lotus 12B](https://huggingface.co/FallenMerick/MN-Violet-Lotus-12B)**, from [mradermacher/MN-Violet-Lotus-12B-i1-GGUF](https://huggingface.co/mradermacher/MN-Violet-Lotus-12B-i1-GGUF). Measured at Q4_K_S.

- **i1-IQ3_M** (5.7 GB) fits whole on the card with 8K context, about 8 GB in all, so set the cache to Q8_0 to leave some room. It is smaller than what was measured, so expect it to read a little worse.
- **Q4_K_S** (7.1 GB), as measured, fits if LM Studio keeps a few layers on the processor (lower **GPU Offload** in the load settings until it loads). It is slower for those layers. You need at least 16 GB of main memory.
- **i1-IQ4_XS** (6.7 GB) with the cache at Q8_0 needs about 8.3 GB: just too large for most 8 GB cards.

**[Gemma 4 E4B, obliterated](https://huggingface.co/OBLITERATUS/gemma-4-E4B-it-OBLITERATED)** at Q4_K_M (5.3 GB, measured) fits easily, but it reads poorly: 17 of 32 changes found. If it also reads, the record will miss things.

## 16 GB

**[WeirdCompound v1.7 24B](https://huggingface.co/FlareRebellion/WeirdCompound-v1.7-24b)**, from [mradermacher/WeirdCompound-v1.7-24b-i1-GGUF](https://huggingface.co/mradermacher/WeirdCompound-v1.7-24b-i1-GGUF). Measured at i1-Q4_K_S: the best reader in the benchmark.

- **i1-Q4_K_S** (13.5 GB), as measured, with 8K context: 15.75 GB, so only just fits. Set the cache to Q8_0 to make room.
- **i1-IQ4_XS** (12.8 GB) leaves room for 16K context with the cache at Q8_0.

**MN Violet Lotus 12B** at **Q6_K** (10.1 GB, from [mradermacher/MN-Violet-Lotus-12B-GGUF](https://huggingface.co/mradermacher/MN-Violet-Lotus-12B-GGUF)) with 16K context is the fast choice: about 13.6 GB, and more than three times quicker than the 24B.

**[Violet Twilight v0.2](https://huggingface.co/Epiculous/Violet_Twilight-v0.2-GGUF)** is another Mistral Nemo 12B finetune, measured at Q4_K_S: 29 of 32, and a different voice if Lotus starts to sound the same.

Three Gemma 4 finetunes were measured on a 16 GB card and read worse. Each thinks before it answers, and many readings ended with no answer:

- **Omega Arsenal Final 26B-A4B** at i1-Q3_K_M (14.2 GB) found 22 of 32 changes, at 86 seconds a reading.
- **Omega Arsenal 12B** at i1-Q4_K_S (7.0 GB) found 15 of 32, at 127 seconds a reading.
- **Dark Craving v3.0 26B-A4B** at i1-IQ3_XS (13.7 GB) found 14 of 32, at 131 seconds a reading.

## 32 GB or more

**WeirdCompound v1.7 24B** at **Q6_K** (19.3 GB) with 32K context is about 25 GB. **Q8_0** (25.1 GB, from [mradermacher/WeirdCompound-v1.7-24b-GGUF](https://huggingface.co/mradermacher/WeirdCompound-v1.7-24b-GGUF)) fits with 8K context, but is unlikely to be better enough to be worth the context it costs.

**[Qwen3 30B-A3B, abliterated](https://huggingface.co/Ewere/Qwen3-30B-A3B-abliterated-erotic)**, from [mradermacher/Qwen3-30B-A3B-abliterated-erotic-i1-GGUF](https://huggingface.co/mradermacher/Qwen3-30B-A3B-abliterated-erotic-i1-GGUF). Measured at i1-Q3_K_S (13.3 GB). It found every conflict and 15 of 16 changes in the long replies, the most of any model, but it thinks before it answers, so a reading takes 20 to 50 seconds. At **i1-Q4_K_M** (18.6 GB) with 32K context it needs about 23 GB. It reads at most 40K tokens of context.

Either can write while MN Violet Lotus 12B reads (**Extraction model** in Settings), if both fit at once: a 24B narrator at Q4_K_S and the 12B reader at Q4_K_S, each with 8K context, need about 25 GB.

Larger models (70B and up, 40 GB or more at Q4) have not been measured.

**Muse Glimmer 1.5 28B** at Q4_K (17.35 GB) needs at least 24 GB to be worth trying. On a 16 GB card, partly in main memory, it took about five minutes a reading and most readings were cut off before it had finished thinking. It has not been measured on a larger card.

## Main memory and the processor

A model that does not fit on the graphics card can run partly from main memory, on the processor. LM Studio's **GPU Offload** setting says how many layers go on the card; the rest run from main memory.

- **It works, but slowly.** Each layer on the processor is several times slower than on the card. A few layers off is fine; half off is painfully slow for a 12B or 24B model.
- **Main memory has to hold what the card does not**, plus your system and browser. 16 GB is enough for a 12B model; 32 GB for a 24B model mostly off the card.
- **Qwen3 30B-A3B suits it best.** It is a mixture of experts: 30B on disk but only 3B worked on for each token, so it stays usable with much of it in main memory. On an 8 GB card with 32 GB of main memory it is a choice worth trying. That has not been measured here.
- **Without a graphics card at all**, a 12B model at Q4 writes a few words a second on a fast processor. It works for trying the app, not for playing.

**Macs with Apple Silicon** share one memory between processor and graphics. macOS lets the graphics side use roughly two thirds to three quarters of it, so a 16 GB Mac is close to the 8 GB row above, a 32 GB Mac to the 16 GB row, and a 64 GB Mac to the 32 GB row.

## Which file to download

A model's page usually lists a dozen files: the same model stored at different precisions. The name says how many bits each weight keeps, roughly.

| File | About | Use it when |
| --- | --- | --- |
| Q8_0 | 8.5 bits | Almost never: a bigger model at Q4 is better than a smaller one at Q8. |
| Q6_K | 6.6 bits | You have room to spare. Practically no loss. |
| Q5_K_M | 5.7 bits | A step up from Q4 when it fits. |
| Q4_K_M, Q4_K_S | 4.5 to 4.8 bits | The default. The best balance of size and quality. |
| IQ4_XS | 4.3 bits | Q4 quality in a little less room. Best from an imatrix ("i1") repository. |
| IQ3_M, Q3_K_M | 3.7 to 3.9 bits | To fit a model one size up, or a 12B on 8 GB. Noticeable loss. |
| Q2_K, IQ2, IQ1 | under 3 bits | Avoid at these sizes. The writing and the reading both fall apart. |

- **Prefer a bigger model at Q4 over a smaller one at Q6 or Q8.** For the same memory, more parameters at a lower precision usually win, down to about Q4. Below that, the loss catches up fast.
- **Small models lose more.** Under about 8B, stay at Q4_K_M or above.
- **"i1" means imatrix.** mradermacher publishes two repositories per model: one plain, one ending in `-i1-GGUF`, whose files were made with a sample of text to decide which weights matter most. At Q4 and below, the i1 file is the better one at the same size. The IQ files are only in the i1 repository.
- **Reading for changes may suffer before writing does.** The reader has to give back exact JSON naming exact things, and a lower-precision model tends to slip there first. That is a guess, not a measurement: `bun run bench --model <id>` will tell you for your own file.

## Getting one into LM Studio

Search for the repository name in LM Studio's **Discover** tab and choose the file, or from a terminal:

```powershell
lms get mradermacher/MN-Violet-Lotus-12B-GGUF
```

Then choose it as the chat model in Loom Scribe's Settings, or run `loom-scribe setup`. Set the world's **Context length** to the context you loaded it with.

For finding earlier passages in other words (**Recall model** in Settings), [nomic-embed-text v1.5](https://huggingface.co/nomic-ai/nomic-embed-text-v1.5-GGUF) at Q4_K_M is about 80 MB and fits beside anything.

---

<sub>Last reviewed: 31 December 2026, for Loom Scribe 0.10.0. Links, file sizes and memory figures checked against Hugging Face on 21 December 2026. Scores are from [BENCH.md](../BENCH.md), last run 31 December 2026. Newer models and files will have appeared since; run `bun run bench` on any you try.</sub>
