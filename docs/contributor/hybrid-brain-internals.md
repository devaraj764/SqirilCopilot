# Hybrid Brain internals

Hybrid Brain is optional search by meaning, added to the Brain's keyword search. This page describes the code. For what it means to users, see [Hybrid Brain](https://devaraj764.github.io/sqiril-copilot-site/user/brain/#hybrid-brain). Files: `packages/core/lib/brain/embed.js`, `embed-worker.js`, `chunk.js`, `knowledge.js`, `memory.js`.

## Overview

1. A small open model turns text into a vector (a list of numbers where similar meanings are close together).
2. Each archive item is cut into passages, and each passage gets a vector (`knowledge_chunk`). Each relation sentence in the memory graph gets one too (`relation_vec`).
3. A question is turned into a vector and compared with all of them. The score is a dot product; vectors are normalised, so it equals cosine similarity.
4. That meaning score is mixed with the keyword score (SQLite FTS5, `bm25`) and a small boost for items the memory graph links to the question.

If the runtime is not installed, the setting is off, or the worker fails, `embed()` returns `null` and every caller falls back to keyword search. Nothing throws to the user.

## The embedding worker

`embed.js` runs the model in a **child process**, started with `child_process.fork`, so the core's memory stays flat and the model can leave memory when idle.

- The runtime (`@huggingface/transformers`, version `^4`) is installed on demand into `<data folder>/ml` with `npm install`. This keeps the download small. `install()` then calls `prune()` to delete `onnxruntime-node` binaries for other systems and architectures, CUDA and TensorRT libraries, and `onnxruntime-web`. The header comment says the runtime is about 40 MB after pruning.
- `embed-worker.js` is copied to `ml/embed-worker.mjs`, next to `node_modules`, so its bare import of `@huggingface/transformers` resolves.
- The worker receives `{ id, texts, prefix, pooling }` and replies `{ id, vecs }` or `{ id, error }`. It loads the model with `pipeline('feature-extraction', model, { dtype: 'q8' })` (8-bit weights) and embeds in batches of 8 texts. Output is normalised.
- Environment given to the worker: `SQIRIL_MODEL_DIR` (the model cache, `ml/models`) and `SQIRIL_EMBED_MODEL`. The worker sets `env.allowLocalModels = false`, so the model comes from the cache or from a one-time download.
- `embed(texts, kind)` returns `Float32Array`s, or `null`. `kind` is `'query'` or `'passage'`; each model has its own prefix for each. Timeouts: 300 s when the worker is not running yet (the first call may download the model), 60 s afterwards. After a failure, `embed()` returns `null` for 60 seconds.
- Idle unload: the worker is stopped after `embedUnloadMin` minutes without a call. The default is 5. The setting accepts 0 (keep loaded), 1, 5, 15, 30 or 60.

### Models

Defined in `MODELS` in `embed.js`; `settings.js` only accepts these three ids.

| Id | Name | Download | RAM | Languages | Pooling |
|---|---|---|---|---|---|
| `Xenova/bge-small-en-v1.5` (default) | BGE small | 34 MB | 200 MB | English | cls |
| `Xenova/bge-base-en-v1.5` | BGE base | 110 MB | 350 MB | English | cls |
| `Xenova/multilingual-e5-small` | E5 small multilingual | 120 MB | 620 MB | about 100 | mean |

The sizes are the values written in the code, not measured by this page. Vectors have 384 dimensions (small models) or 768 (BGE base). Because every vector row stores its `model`, switching model re-embeds everything in the background.

### Install and switching

`rpc.js` handler `brain:semanticSet` does the work, and `brain:semantic` returns the state the Settings card polls (installed, installing, phase, percent, log lines, vector counts).

- Turning it on saves `semanticSearch: true`. If the runtime is missing it calls `emb.install()` (npm install, prune, then download the model by embedding the text "warm up"), then `kb.scheduleEmbed()`. A failure sets `semanticSearch` back to false and keeps the message.
- Choosing another model saves it, calls `emb.setModel` (which stops the worker), and downloads the model if it is not on disk.
- `brain:semanticRemove` turns the setting off, deletes the whole `ml` folder (`uninstall()`), and clears both vector tables (`clearVectors()`).
- At start, `createRpc` applies the saved model, idle time and enabled flag, warms the model if the idle time is 0, and schedules a backfill if everything is installed.

Environment variables for the ML folder: `SQIRIL_ML_DIR` replaces `<data folder>/ml`.

## Chunking

`chunk.js` exports `chunkText(text)`, which returns `[{ start, len, heading }]`. A passage is a slice `[start, start + len)` of the original text, so text is never stored twice.

| Constant | Value | Meaning |
|---|---|---|
| `TARGET` | 800 | Preferred passage size in characters (about 200 tokens) |
| `MAX` | 1100 | A paragraph longer than this is split at sentence ends |
| `OVERLAP` | 150 | How far a passage reaches back into the previous one, to a word start |
| `MAX_CHUNKS` | 120 | Per item. A longer text gets larger passages instead: the target becomes `ceil(length / 120)`, at most 1800 |
| `GIST` | 700 | The first vector of an item covers its title, keywords and this much of its start |

Passages follow the text's structure: markdown headings start a new passage when the current one has at least 300 characters, then paragraphs, then sentences. A last scrap under 200 characters joins the passage before it. Passages shorter than 40 characters are dropped unless the text has only one. `heading` is the trail of headings above the passage (for example `Visa › Documents`).

`passagesOf(row)` in `knowledge.js` builds what is embedded for an item:

- `seq` 0 is the **gist**: title, the summary (or the first 700 characters), and `Keywords: ...`.
- If the content is longer than 900 characters (`GIST + 200`), more passages follow, each prefixed with the title and heading. Passages that lie entirely inside the first 700 characters are skipped because the gist covers them.

## The vector tables

Created by migrations 24 and 25 in `db.js` (see [Data and storage](data.md)).

| Table | Key | Columns |
|---|---|---|
| `knowledge_chunk` | `(kid, seq)` | `model`, `start`, `len`, `vec` (float32 blob) |
| `relation_vec` | `rid` | `model`, `txt` (the sentence that was embedded, to detect edits), `vec` |

`backfill()` in `knowledge.js` fills them. It runs 1.5 seconds after any add, edit or summary change (`scheduleEmbed()` debounces), takes 8 items at a time, newest first, that have no gist vector or one made with another model, and writes all of an item's passages in one transaction. After the archive it calls `embedRelations()` from `memory.js`, which embeds relation sentences in groups of 32, re-embeds a relation whose text changed, and deletes vectors of relations that no longer exist. Editing or deleting an item drops its vectors (`dropVec`).

All passage vectors for the current model are held in memory (`vecCache`), dropped whenever a vector changes. The header comment estimates a few MB for thousands of items.

## Score fusion

Constants at the top of the search section of `knowledge.js`. Each can be overridden with an environment variable, which is read once when the module loads. The pattern is `Number(process.env.X) || default`, so setting a variable to `0` has no effect.

| Name | Env var | Default | Meaning |
|---|---|---|---|
| `MIN_SCORE` | `SQIRIL_MIN_SCORE` | 0.2 | A fused score below this is dropped from `search()` (unless the item is linked by the graph) |
| `REL_KEEP` | `SQIRIL_REL_KEEP` | 0.3 | An item must also score at least this fraction of the best item's score |
| `VEC_MIN` | `SQIRIL_VEC_MIN` | 0.55 | Cosine similarity below this is ignored. It maps to 0 |
| `VEC_TOP` | `SQIRIL_VEC_TOP` | 0.8 | Similarity at or above this maps to 1 |
| `VEC_SHARE` | `SQIRIL_VEC_SHARE` | 0.8 | Share of the score from meaning; keywords get the rest |
| `VEC_STRONG` | none | 0.72 | Used by `recallItems`: a similarity this high counts as clearly the same thing |
| `GRAPH_BOOST` | `SQIRIL_GRAPH_BOOST` | 0.15 | Added score for an item linked to an entity the question names |
| `REL_MIN` (in `memory.js`) | `SQIRIL_REL_MIN` | 0.56 | Minimum similarity for a relation sentence to match |

The code comment on `VEC_MIN` says unrelated text scores around 0.4 to 0.5 with the bge models. The comment on `REL_MIN` says true relation matches score about 0.58 to 0.75 and unrelated ones at most 0.52, because a relation sentence is short.

`hybrid(text, limit)` in `knowledge.js`:

1. Keyword rows from FTS5, `bm25(knowledge_fts, 4.0, 1.0, 3.0)`: title weight 4, content 1, summary 3. In SQLite `bm25` is lower-is-better and negative, so the keyword part `bn` is `min(1, rank / bestRank)`: the best hit gets 1.
2. `vectorHits()`: embed the question (cut to 500 characters), compare with every passage vector, ignore anything under `VEC_MIN`, keep each item's best passage, then drop expired or superseded rows. Meaning part `vn = clamp((cos - VEC_MIN) / (VEC_TOP - VEC_MIN))`.
3. The score of an item is `VEC_SHARE * vn + (1 - VEC_SHARE) * bn + GRAPH_BOOST * graphWeight`. If semantic search is unavailable the score is `bn` alone.
4. For a long item matched deep inside, the snippet shown is the matching passage, not the start of the page.

The header comment of `hybrid()` explains why scores are used rather than reciprocal rank fusion: rank-only fusion let a weak word match that also appeared in the semantic list beat a closer meaning match (the example in the comment is "tips to rest better at night" ranking a hotel page above the sleep page).

`search(text, limit)` then filters. With semantic search on, it keeps items whose score is at least `max(MIN_SCORE, REL_KEEP * topScore)`, plus any linked item. With keyword-only search it keeps everything found. Results found by meaning only (no keyword rank) carry `byMeaning: true`.

## The graph boost

`linkedTo(text)` in `knowledge.js` calls `entitiesIn(text)` from `memory.js`. That returns entities the text names (weight 1, by name or alias) or points to by keyword (weight 0.7). Only weights of 0.7 or more are used. It reads the `mentions` table for archive items about those entities (newest 40) and gives each the best weight. Up to 5 linked items that matched neither search are added with only the boost as score.

## Relation vectors

`relationHits(text, min = REL_MIN, limit = 8)` embeds the text as a query, takes relations at or above `min`, and keeps only those within 0.1 of the best. This lets "who does my taxes" find "Ravi is your accountant" with no shared words. It is used in two places in `memory.js`:

- `recall()`, only when memory is needed (below). The entities on matched relations are added to the set of hit entities with weight 0.6.
- `search()`, the function behind the search box and the `search_knowledge` tool.

## Recall gating

`recall(goal, host)` in `memory.js` builds the `<knowledge>` block put at the start of a task. It first asks `needsMemory(goal)`:

```
needsMemory = PERSONAL.test(goal) || entitiesIn(goal).size > 0
```

`PERSONAL` is a regular expression for wording that points at the user's own past or preferences: my, mine, our, I'm, I've, remember, last time, earlier, before, again, usual, same as, favorite, prefer, default, saved, noted, and similar words (read the exact list in `memory.js`).

- If it is true: the profile (relations of "You", pinned first, up to about 1500 characters, `PROFILE_CHARS`), related relations (up to 8), relation matches by meaning, and archive items linked to the entities found are used.
- If it is false: only pinned relations of "You" are included, and archive items are searched in `strict` mode. `recallItems` then keeps an item only if it is a strong meaning match (similarity at least `VEC_STRONG`) or shares at least three words with the goal, and returns at most two.

Archive ranking in `recallItems`: relevance mixed with recency (half-lives: episodes 45 days, pages, data and documents 120 days), a small bonus for items used before (`use_count`), a budget of 3 episodes and 3 other items, and a floor of 0.45. If nothing qualifies, the block is empty and no "Using your knowledge" line is shown in the chat.

## Run the eval

`scripts/eval-search.mjs` measures retrieval quality on a small hand-written archive: 38 short items plus 6 long documents whose answers sit deep inside them, with paraphrase, keyword and deep queries.

Requirements: the Hybrid Brain runtime must already be installed (turn it on once in the control panel), and the model downloaded. The script sets `SQIRIL_DATA` to a fresh temporary folder, so your real Brain is untouched, but that also moves the default `ml` folder. Point it back:

```sh
SQIRIL_ML_DIR=$HOME/.sqiril-copilot/ml node scripts/eval-search.mjs
```

Optional variables: `EVAL_MODEL` (a model id from the table above) and `EVAL_VERBOSE=1` (prints each miss, and the result count for each unanswerable query). The fusion variables above also apply, so you can try `SQIRIL_VEC_SHARE=0.7 ...`.

Reading the output:

- First line: the model, and how many items were embedded and how long that took.
- Four blocks, `PARAPHRASE`, `KEYWORD`, `DEEP` and `ALL`, each with three rows: `BM25 only` (keywords), `Semantic only` and `Hybrid` (the real `kb.search`). Columns: `top-1` is the share of queries where the right item came first; `top-3` is the share where it was in the first three; `MRR` (mean reciprocal rank) averages 1 divided by the position of the right item, counting only the first 10 positions. Higher is better for all three.
- `unanswerable queries`: questions the archive has no answer to. It shows how many returned anything and the average count. Lower is better, because extra results are noise.
- `hybrid search latency` in ms per query, and the embedder process memory (read with `ps`, so only where `ps` exists).

Limits of the eval: it adds items with `kb.add` only, so it does not exercise the memory graph, the graph boost or relation vectors. It leaves its temporary data folder on disk. A change to the constants is only meaningful if the hybrid rows improve without the unanswerable line getting worse.
