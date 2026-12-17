# Data and storage

Everything Sqiril stores is on the user's computer, in one folder. `packages/core/lib/base/app-shim.js` decides where: the environment variable `SQIRIL_DATA` if set, otherwise `~/.sqiril-copilot`. The folder is created with mode 0700. For users, see [Privacy and safety](https://devaraj764.github.io/sqiril-copilot-site/user/privacy/).

## The database

`packages/core/lib/base/db.js` opens one SQLite file, `sqiril.db`, with Node's built-in `node:sqlite` (`DatabaseSync`). `getDb()` creates the folder, opens the file (and locks its permissions with `lockFile` when it is new), runs pending migrations, and returns the shared handle. Other modules call `getDb()` and use prepared statements. There is no ORM.

If an old `navi.db` exists and `sqiril.db` does not, `dbPath()` renames it (with its `-wal` and `-shm` files). A legacy `settings.json` is imported once and renamed to `settings.json.migrated`.

### How migrations work

`MIGRATIONS` in `db.js` is an array of SQL strings. `PRAGMA user_version` records how many have run. On start, each missing migration runs inside a transaction (`BEGIN`, execute, set `user_version`, `COMMIT`); on error it rolls back and throws. Today there are 25.

Rules that follow from this:

- Add a new migration at the **end** of the array. Never edit or reorder one that has shipped.
- A migration must be safe to run once on a database of any older version.
- Tables from migrations that are no longer used are not dropped (except `knowledge_vec`, which migration 24 drops).

See [Contributing](contributing.md) for the steps.

### Tables in use

| Table | What it holds | Written by |
|---|---|---|
| `settings` | `key` and a JSON-encoded `value`. All settings (provider, models, Hybrid Brain choices, command rules, web projects and more) | `settings.js` |
| `chats` | Saved chats: `id`, `title`, `updated`, and `messages` as a JSON array | `chats.js` |
| `knowledge` | The archive. One row per item. `kind` is `episode`, `page`, `data` or `doc`. Also `title`, `url`, `content`, `summary` (a summary and keywords, searched too), `source`, `confidence`, `created`, `updated`, `last_used`, `use_count`, `expires`, `pinned`, `superseded_by`, `attr` | `knowledge.js` |
| `knowledge_fts` | An FTS5 index over `knowledge` (`title`, `content`, `summary`; tokenizer `porter unicode61`), kept in step by triggers `knowledge_ai`, `knowledge_ad` and `knowledge_au` | `db.js` triggers |
| `entities` | The memory graph's nodes: `name`, `type`, `name_key` (unique), `aliases`, usage counts. Row 1 is "You" | `memory.js` |
| `relations` | The graph's edges: `subj`, `pred`, and either `obj` (an entity) or `value` (text), a readable `text` sentence, `confidence`, `pinned`, `expires`, `superseded_by` | `memory.js` |
| `keywords` | `word` to entity id, so a word can point to an entity without naming it | `memory.js` |
| `mentions` | Which archive item (`kid`) is about which entity (`eid`) | `memory.js`, `knowledge.js` |
| `usage` | Tokens and cost per day, provider and model | `usage.js` |
| `knowledge_chunk` | Passage vectors for Hybrid Brain: `kid`, `seq`, `model`, `start`, `len`, `vec` (a float32 blob) | `knowledge.js` |
| `relation_vec` | One vector per relation sentence: `rid`, `model`, `txt` (the text that was embedded), `vec` | `memory.js` |

An archive row is superseded rather than deleted when a newer value replaces it (`superseded_by` is not 0). Queries filter on `superseded_by = 0` and on `expires`.

### Tables left over from Sqiril Browser

Migrations also create `sites`, `history`, `downloads`, `bookmarks`, `permissions`, `session_tabs`, `passwords`, `password_never`, `site_zoom`, `extensions`, `ext_hidden`, `typed`, `tasks`, `addresses` and `cards`. They exist because migrations cannot be removed once shipped. No code in `packages/core/` reads or writes them (a search of `packages/core/` for each name finds nothing). Chrome does those jobs now; `docs/tasks.md` lists tabs, bookmarks, history, downloads, passwords, autofill, profiles and zoom as "not ported on purpose".

`site_packs` is also unused, except that `site-packs.js` reads it once in `migrate()` to move old packs into the folder layout below.

## The data folder

| Path in `~/.sqiril-copilot` | What it holds | Code |
|---|---|---|
| `sqiril.db`, `-wal`, `-shm` | The database | `db.js` |
| `token` | The pairing token: 24 random bytes as hex, mode 0600 | `server.js` `loadToken()` |
| `apps/extension/` | A copy of the Chrome extension that Chrome loads | `packages/cli/bin/sqiril-copilot.js` |
| `.onboarded` | A marker that the install guide has been shown | `packages/cli/bin/sqiril-copilot.js` |
| `ml/` | The Hybrid Brain runtime (`node_modules`), the worker copy `embed-worker.mjs`, and `models/` | `embed.js` |
| `site-packs/<host>/` | Knowledge for one site. See below | `site-packs.js` |
| `site-packs/.published/<host>.json` | What a site published about itself at `/.well-known/sqiril.json`, fetched at most once a day | `site-owner.js` |
| `favicons/<host>.json` | A site's favicon as a data URL. A miss is remembered for a week | `favicons.js` |
| `my-files/` | Files the user keeps for uploads, and `index.json` listing them (label, note, stored name, size) | `myfiles.js` |
| `chat-files/<chat id>/` | Files attached to chat messages with the paperclip, stored as `<id>-<name>`; deleted with the chat. `.original/` keeps the first version of a file edited in the viewer (text through `saveText`/`save`, Word, Excel and PowerPoint through `saveOffice`, which applies `{ changes: [{find, replace}] }` or `{ cells: [{file, ref, value}] }` with `office.apply`) | `chatfiles.js` |
| `doc-tools/venv/` | The private Python environment for the `document_tools` tool: python-docx, openpyxl, python-pptx, pymupdf<2, installed only after the user agrees | `doctools.js` |
| `chat-files/made-files/` | Files the Copilot made (`write_file`, new copies from `edit_file`): always here, never in `/tmp`; not deleted with a chat. A file the Copilot made is changed in place; for a file the user added (My files or a chat attachment) it asks once per task: edit the original (first version kept in `.original/`) or make a copy | `madefiles.js`, `office.js` |
| `recordings/` | Saved "show me" recordings | `recorder.js` |
| `screens/<test>/` | Visual test baselines when no runner supplies them | `webtest.js` |
| `connectors.json` | Connector keys, mode 0600, written through a temporary file and a rename | `connectors.js` |
| `activity.jsonl` | The activity log, one JSON line per action | `activity.js` |
| `schedules.json` | Reminders | `schedule.js` |
| `watches.json` | Page watchers | `watch.js` |
| `flow-run.json` | The flow that is part-way through, for resume | `flowrun.js` |
| `problems.json` | The short list of the core's own crashes, cleaned of personal details | `problems.js` |
| `.health` | A probe file the Setup page uses to check the folder is writable | `health.js` |

The Files page of the control panel (`file-manager.tsx`) lists all three places in one view through `files:all` (`ref`s are `my:<id>` and `chat:<chat>/<id>`; made files are the `made-files` chat). `files:delete` takes a list of refs and removes each file together with its `.original/` first version (`myfiles.remove`, `chatfiles.remove`); `files:reveal` opens the folder. The window always asks before calling it.

Screenshots the agent takes are not in this folder. `shotsDir()` in `tools.js` puts them in `~/Pictures/Sqiril Copilot`.

### Inside a site pack

From the header of `site-packs.js`, one folder per site, named by the host with `www.` removed:

| File | Purpose |
|---|---|
| `site.json` | `id` (the host), `name`, `matches` (URL patterns), `description`, `platforms` |
| `GUIDE.md` | How the site works: layout and pitfalls |
| `TIPS.md` | Short tips learned in the background from tasks that succeeded; managed by Sqiril |
| `maps/*.map.json` | Whole tasks as steps the runner can do by code (see maps). `flows/` of an earlier version is moved to `.old-flows/` once and never read |
| `shortcuts.json` | URL templates learned from addresses a run visited |
| `tests/` | The header names optional `*.yml` checks for the flows. The code (`testsDir()`) also uses this folder for saved UI tests, which the test tools write as JSON |
| `.disabled` | Present when the site's knowledge is switched off |

Site packs exist only for secure public sites. `isPackUrl()` in `site-file.js` requires `https` and rejects `localhost`, `*.local`, `*.test` and bare IP addresses.

## How the Brain fits together

The Brain has two layers in one database. See also [Hybrid Brain internals](hybrid-brain-internals.md) and the user page [Hybrid Brain](https://devaraj764.github.io/sqiril-copilot-site/user/hybrid-brain/).

- The **memory graph** (`memory.js`): `entities`, `relations`, `keywords`, `mentions`. It holds facts about the user and their world. Relations of entity 1 ("You") are the profile.
- The **archive** (`knowledge.js`): `knowledge` rows of kind `episode` (a summary of a finished task), `page`, `data` and `doc`. Facts do not go here. `knowledge.add()` throws for any other kind, and migration 19 moved old `fact` and `note` rows into relations of "You".
- **Keyword search** is the FTS5 table `knowledge_fts`, ranked with `bm25`.
- **Meaning search** is optional. `embed.js` turns text into vectors in a child process. `chunk.js` cuts a long item into passages. `knowledge.js` stores one vector per passage in `knowledge_chunk`, and `memory.js` stores one per relation sentence in `relation_vec`. Without the runtime installed, every search falls back to keywords only.
- **Links between the layers** are `mentions` (an archive item is about an entity) and the graph boost in search.

Site knowledge (how websites work) is not in the database at all. It lives in `site-packs/`. Older tip rows of kind `skill` were moved there once.

## File permissions

`packages/core/lib/base/private-file.js` exports `lockFile(file)`. On Linux and macOS it runs `chmod 0600`. On Windows, where modes are ignored, it runs `icacls <file> /inheritance:r /grant:r <user>:(F)`. If locking fails the file still works with the operating system's default permissions.

Where it is used today:

| File | Where |
|---|---|
| `sqiril.db` | `db.js`, only when the file is first created |
| `connectors.json` | `connectors.js` `writeAll`, on the temporary file before the rename |
| The temporary `mcp.json` given to Claude Code | `cli-agent.js` |

The pairing token file is written by `server.js` with `mode: 0o600` and the folder is created with `0o700`; `server.js` does not call `lockFile` for it, so on Windows the token file keeps the inherited permissions.

Nothing in the database or `connectors.json` is encrypted. Protection is the file mode. The comment in `db.js` says the file may hold an encrypted API key, but no API key is stored today: `settings.js` says Sqiril holds no AI keys, and it deletes a leftover `apiKeyEnc` setting on save.

## Moving data

`transfer.js` exports the Brain (saved items and the memory graph, by name so ids may differ) to JSON and imports it on another computer. The control panel's Updates and data page calls it through the `data:export` and `data:import` channels.
