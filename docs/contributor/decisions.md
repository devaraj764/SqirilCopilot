# Decisions

This page explains why Sqiril Copilot is built the way it is. The first part is a readable version of `docs/decisions.md` in the repository. The second part collects decisions that are not in that file but are explained in code comments; each names its file.

## Foundations (from docs/decisions.md)

| Decision | Why |
|---|---|
| A separate project; Sqiril Browser stays as it is | The Electron browser is kept for work that does not need Google sign-in |
| Chrome only | Chrome's DevTools and extension tooling is mature. Firefox would need a new adapter and gains nothing for Google sign-in |
| Real Chrome plus an extension, no embedded browser | Google refuses sign-in in embedded browsers such as Electron. Real Chrome is not one, so the user's existing sign-ins work |
| The core is a separate local process with no Electron imports | The window can close while automation continues, and the window shell can be swapped later |
| The full UI lives in a Sqiril window; the extension has chat only | The Brain, site knowledge, recorder and flows need real screen space |
| The chat is moved over, not rewritten | Approvals, attachments and tool activity must behave exactly as in Sqiril Browser |
| A local WebSocket on 127.0.0.1 with token, origin and host checks | It is simple, and websites cannot connect. Native messaging is a possible later hardening |
| The extension acts only on tabs it opened or the user allowed | The agent should not see the user's other tabs |

In the code, "the window" is the control panel that the core serves in a browser tab (not an Electron window), and the chat is in Chrome's side panel. See [Architecture](architecture.md) and [The control panel](window.md).

### Known limits recorded there

- Chrome 156 ignores `--load-extension`. The extension has to be installed with Developer mode and Load unpacked.
- Extension APIs cannot drive Chrome's own UI, `chrome://` pages or native file dialogs.
- Chrome must be open for browser actions.
- At the time of writing it was not yet tested with a real Google account. The open check in `docs/tasks.md` is: open Gmail through the extension with a real account and read it.

### Not in this project

Things that depended on Sqiril Browser's own tabs: the tab strip and popovers over pages, health and sign-in bars, private tabs and page-capture overlays. `docs/tasks.md` adds: tabs, bookmarks, history, downloads, passwords, autofill, profiles and zoom are not ported on purpose, because Chrome does these. The database migrations for them remain; see [Data and storage](data.md).

### Open questions

From `docs/tasks.md`:

- Whether Google accepts the session with no extra checks when the agent acts in the user's real Chrome.
- Electron or Tauri for a window shell, after measuring idle memory (today the window is a web page the core serves).
- Which Sqiril Browser features that depend on its own tabs get a Chrome equivalent, and which are dropped.

## Decisions explained in code comments

### Agents

- **No AI keys.** Sqiril runs the coding agent CLIs the user already signed in to (Claude Code, Codex, Antigravity, OpenCode) and uses their login or subscription (`settings.js`, `cli-agent.js`). The result, as the header of `cli-agent.js` puts it: Sqiril never holds an API key.
- **No built-in model loop.** The loop is in the coding agent, and Sqiril supplies tools over MCP (`mcp-server.js`).
- **Tool deny lists are enforced in the tool server.** A tool an agent may not use is not shown to the AI and a call is refused, so a new tool reaches every agent until it is denied in `agents.js`.
- **Reminders do not run tasks.** `schedule.js` says the copilot works in the tab you are looking at, so a due task only notifies and the user starts it with one click.

### Memory and search

- **Recall only when needed.** `memory.js` looks up memory when the task points at the user's own past or names something Sqiril has notes on. Otherwise "open YouTube" gets nothing, and nothing is announced.
- **Facts are a graph, history is an archive.** Migration 19 moved `fact` and `note` rows into relations of an entity called "You". `knowledge.add()` refuses facts.
- **Semantic search is optional and in a child process.** `embed.js` installs the runtime on demand (so the npm package stays small), and the worker exits when idle (so the core's memory stays flat). If anything fails, callers fall back to keyword search.
- **Passages, not whole pages.** `chunk.js` explains that one vector per page blurs everything into one point, and the model only reads the first few hundred words, so an answer deep in a long page was never found.
- **Fusion by score, not by rank.** The comment in `knowledge.js` gives the reason: rank-only fusion let a weak word match that also appeared in the semantic list beat a closer meaning match. The details are in [Hybrid Brain internals](hybrid-brain-internals.md).
- **Learning never reads page text.** `learn.js` writes facts and tips only from the user's messages and Sqiril's own step log.

### Safety and data

- **Connector keys never reach the model.** They are typed into a masked box, stored by `connectors.js`, added to requests in code, and scrubbed from responses.
- **The debugger is released after each task** (`agent-run.js`, `background.js`), because Chrome shows a "started debugging this browser" bar for as long as it is attached.
- **Problem reports are never uploaded.** The core keeps a cleaned list; the user opens a prefilled GitHub issue and submits it (`problems.js`).
- **Update checks only tell.** `update.js`: a running program does not replace itself, so the core shows the command to run.
- **A site speaks only for itself.** `site-owner.js` and `site-file.js` accept a published site file only for its own host, and because the file lives on the site it is the site's own word.

### Reuse from Sqiril Browser

- **Shims instead of a rewrite.** `app-shim.js` and `chrome-wc.js` let the page tools, tests and learning code run unchanged. The channel names in `rpc.js` match the old IPC channels so screens copied from the Browser needed no change. The cost is leftover names and comments; see [Contributing](contributing.md).
