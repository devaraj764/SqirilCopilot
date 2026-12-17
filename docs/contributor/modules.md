# Module reference

One line per file, taken from the header comment at the top of each file. The code is the source of truth: if a header and the code disagree, trust the code (for example, `knowledge.js` still says its search uses reciprocal rank fusion, but it now fuses scores; see [Hybrid Brain internals](hybrid-brain-internals.md)).

Every file in `packages/core/lib/` sits in a folder named for what it does: `base/` (data, settings, platform), `agent/`, `safety/` (approvals and permissions), `browser/`, `brain/`, `sites/`, `testing/`. The tables below name files without their folder.

## Top level

| File | Purpose |
|---|---|
| `packages/cli/bin/sqiril-copilot.js` | The command-line program. Starts the core, copies the extension to a stable folder, opens the control panel. Subcommands: `extension`, `setup`, `test` |
| `packages/cli/bin/sqiril-test.mjs` | The UI test runner behind `sqiril-copilot test`. Talks to a running core, writes HTML and JUnit reports, can publish a site file |
| `scripts/eval-search.mjs` | Accuracy test for the Brain's search: keyword only, meaning only and hybrid, on a small hand-written archive |
| `scripts/gen-sqiril-client.mjs` | Builds `apps/panel/src/lib/sqiril.ts` from the old Sqiril Browser's preload file (it reads `../SqirilBrowser/src/preload/index.js`, outside this repository) |
| `apps/extension/background.js` | The extension's service worker: connects to the core and runs commands on allowed tabs |
| `apps/extension/selection.js` | Content script: the floating bar over selected text and the answer card under it |

## packages/core/

| File | Purpose |
|---|---|
| `packages/core/server.js` | The local process: serves the control panel, the `/ui` and `/ext` WebSockets, `POST /launch`, the optional outside-agent MCP endpoint, and the 30 second timer for watchers and reminders |
| `packages/core/rpc.js` | Everything the window can ask the core for, one handler per channel name |
| `packages/core/agent-run.js` | Runs one Copilot task: starts the chosen agent CLI with Sqiril's tool server and forwards chat events and approvals |
| `packages/core/health.js` | Health checks for the Health page: what works, what does not, and what to do about it |

## packages/core/lib/agent/ and packages/core/lib/safety/: agents, tools and approvals

| File | Purpose |
|---|---|
| `cli-agent.js` | Drives the browser with an installed coding agent (Claude Code, Codex, Antigravity, OpenCode) over MCP, using that tool's own login |
| `agent.js` | Shared prompt pieces: the system prompt, chat history shaping, and recalling memories for a goal |
| `agents.js` | The Copilot's agents (General, Research, Work, Teach): a persona and a list of denied tools each |
| `agent-install.js` | Installs a coding agent when the user presses Install, from a fixed table of commands |
| `models.js` | The models the user can pick for each agent; an empty choice passes nothing |
| `mcp-server.js` | A local MCP server that exposes the browser as tools: 127.0.0.1 only, bearer token, Host check |
| `tools.js` | The browser tools shared by every kind of agent, and the code that runs each one |
| `skill.js` | The "sqiril-browser" skill text for coding agents, and its installation into the agent's skills folder |
| `llm.js` | A one-shot text question to the chosen AI (no tools, no browsing), used for background learning |
| `approvals.js` | Approvals for things the agent wants to do, asked inside the chat, with remembered answers |
| `permissions.js` | Standing permissions: "allow for this session" (memory) and "always allow" (saved) per kind of action and site, and revoking them |
| `permission-kinds.js` | The one table of permission kinds and their scope; spending money is marked strict and is never granted |
| `api-discovery.js` | Before clicking through a site, finds a connected API or a public OpenAPI description, `llms.txt` or developer docs for it (cached, never sends a key) |
| `command-rules.js` | Which terminal commands may be remembered and which always ask |
| `bin.js` | Finds an agent CLI so it can be started on any OS, including npm `.cmd` wrappers on Windows |
| `shell-path.js` | Gives the core the same PATH as the user's terminal on macOS and Linux |

## packages/core/lib/browser/: browser control

| File | Purpose |
|---|---|
| `chrome-wc.js` | Stands in for an Electron WebContents but drives a real Chrome tab through the extension and the debugger API |
| `app-shim.js` | Stands in for Electron's `app` in files copied from Sqiril Browser, so they run in plain Node |
| `page-tools.js` | Low-level control of the page: a snapshot of numbered interactive elements, and the actions on them |
| `netcap.js` | The `read_network` tool: the page's network tab. Keeps each controlled tab's requests (300) and the bodies of data requests (4 MB a tab, 12 MB in all) in memory only, and lists them or reads one answer, with `path`, paging and `contains`. Hides secrets (keys such as password and token, JWTs, `?token=` in addresses) before the model sees them |
| `elements.js` | The `read_elements` tool: many elements at once (table rows, list items, links) from a CSS selector, as one compact list, scrolling a virtual list itself when asked. Fixed read-only script; the selector and attribute names are data, never code; password and card fields read empty |
| `input.js` | Real mouse and keyboard input for apps that ignore script events (Google Sheets, canvas editors) |
| `key-names.js` | Turns a key spec such as `Ctrl+Shift+Home` into what the input code expects |
| `grid.js` | Reads a spreadsheet the agent cannot see: CSV text to cells with A1 addresses |
| `upload.js` | Attaches a local file to a page's file input through the debugger |
| `recorder.js` | "Show me": watches the user's real clicks, keys and scrolls once, saves them, and plays them back |
| `recorder-steps.js` | What a recording is made of: events to steps, and steps to text |
| `activity.js` | A log of what the copilot did in the browser, one JSON line each |

## packages/core/lib/brain/, packages/core/lib/base/: the Brain and the stores under it

| File | Purpose |
|---|---|
| `db.js` | The local SQLite database (`sqiril.db`) and its migration list |
| `knowledge.js` | The knowledge archive: episodes, pages, data and documents, with keyword and semantic search |
| `memory.js` | The memory graph: entities, relations, keywords and mentions, plus recall for a task |
| `embed.js` | Local semantic search: the runtime install, the child process, models, vectors |
| `embed-worker.js` | The child process that turns text into vectors (started by `embed.js`) |
| `chunk.js` | Splits a long text into passages for semantic search |
| `learn.js` | Everything Sqiril learns in the background after a task: memory, site tips, flows, shortcuts, page summaries, tidying |
| `repeats.js` | Decides whether a finished task would make a usable flow |
| `myfiles.js` | "My files": files the user keeps so the Copilot can attach the right one to an upload |
| `transfer.js` | Move your data by file: export the Brain to JSON and import it elsewhere |
| `chats.js` | Saved chats, stored in `sqiril.db` |
| `usage.js` | Token and cost tracking, kept per day in `sqiril.db` |
| `settings.js` | Settings, stored in `sqiril.db` |

## packages/core/lib/sites/: sites, flows and connectors

| File | Purpose |
|---|---|
| `site-shared.js`, `site-os.js`, `site-shortcuts.js` | Pieces split out of site-packs.js: folder keys and thresholds, OS and URL-pattern helpers, and learning shortcut templates from visited addresses |
| `site-packs.js` | Site knowledge: one folder per website with a guide (operations), maps, tips and shortcuts |
| `site-owner.js` | Knowledge a website publishes about itself at `/.well-known/sqiril.json`, read when the Copilot works on that site |
| `site-file.js` | The format of that published file, built from a project's `.sqiril` folder after its tests pass |
| `site-guide.js` | The format of a site's GUIDE.md: parser, checks (SG codes), choosing an operation for a request, writing one back |
| `flowrun.js` | The task the copilot is part-way through, saved so it can be resumed |
| `favicons.js` | A site's own favicon for its pack, fetched once and cached |
| `connectors.js` | Services the Copilot can use through their API: the catalog, key storage, and the guarded request function |
| `connector-guides/` | One markdown guide per connector id, plus `custom.md`; read by the Copilot when the user presses Connect |
| `watch.js` | Page watchers: check a page on a schedule and notify when a condition becomes true |
| `watch-check.js` | The part of watchers with no I/O: reading a number out of text and deciding whether to notify |
| `schedule.js` | Recurring tasks the user asked for; Sqiril only reminds, the user starts the task |

## packages/core/lib/testing/: testing

| File | Purpose |
|---|---|
| `webtest.js` | UI tests that run without an AI: steps name targets the way a person would, with the test MCP tools |
| `test-md.js` | Tests written as plain markdown: a strict parser for a fixed set of sentences |
| `visual-diff.js` | Compares two screenshots for "Expect ... to look like" |
| `png.js` | A small PNG reader and writer, so visual checks need no image library |
| `project.js` | The `.sqiril` folder in a developer's project: site file, guide, flows and tests |
| `web-projects.js` | The local web projects Sqiril knows about, and what their `.sqiril` folders hold |

## packages/core/lib/base/: support

| File | Purpose |
|---|---|
| `private-file.js` | Makes a file readable by the current user only (mode 0600, or `icacls` on Windows) |
| `problems.js` | Keeps a short list of the core's own crashes and errors on this computer |
| `problem-check.js` | The part of problem reports with no I/O: cleaning error text and building the GitHub issue link |
| `update.js` | Asks GitHub whether a newer release exists; it only tells, the user runs the command |

## Not in the list above

`packages/core/lib/` has no other `.js` files. The `apps/panel/src` and `apps/extension/panel` folders are covered in [The control panel](window.md) and [The Chrome extension](extension.md).
