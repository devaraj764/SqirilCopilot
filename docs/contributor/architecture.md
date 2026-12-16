# Architecture

Sqiril Copilot has three parts that run on one computer: a local **core** (a Node process), a **Chrome extension**, and a **control panel** (a web page the core serves). The AI is not part of Sqiril. The core starts the user's own coding agent (Claude Code, Codex, Antigravity or OpenCode) and gives it browser tools.

It is not an Electron app. Some files were copied from the older Sqiril Browser, which was Electron. They run in plain Node through two small adapters, described under [Reused Browser code](#reused-browser-code).

## The parts

```
  Control panel (a tab)             Chrome
  apps/panel/dist, React                extension (Manifest V3)
  Side panel chat (same React)      background.js + selection.js
         |                                   |
         | WebSocket /ui                     | WebSocket /ext
         | rpc, cmd, push                    | commands, cdp events, rpc
         v                                   v
  +----------------------------------------------------------+
  | core  (Node 24, listens on 127.0.0.1:17871 only)         |
  |  server.js  rpc.js  agent-run.js  health.js  lib/*.js    |
  |  SQLite database, site packs, Hybrid Brain worker        |
  +----------------------------------------------------------+
         |
         | spawn the CLI, MCP over HTTP on 127.0.0.1
         | (random port, bearer token, one server per run)
         v
  claude / codex / agy / opencode   (the user's own login)
```

The side panel chat is the same React code as the control panel, built separately (see [The control panel](window.md)). It runs inside the extension and connects to the core on `/ui` like the control panel does.

## Extension and core

`packages/core/server.js` is the only network entry point of the core. It listens on `127.0.0.1` with `PORT = SQIRIL_PORT || 17871`.

| Route | Who uses it | Notes |
|---|---|---|
| `POST /launch` | The CLI launcher and the extension | A bearer token buys a one-time code, valid 60 seconds, at most 20 outstanding |
| `GET /` and other non-`/assets/` paths | A browser that was let in | Needs the `sqiril_session` cookie. Serves `apps/panel/dist/index.html` with the token and port filled in. Otherwise a short "open Sqiril from the app" page |
| `GET /assets/*` | The control panel | Static files from `apps/panel/dist`, with a path check |
| WebSocket `/ui` | Control panel, and the side panel | Origin must be the core itself or `chrome-extension://`, and the pairing token must match |
| WebSocket `/ext` | The extension | Origin must start with `chrome-extension://`, and the token must match |

Every request must carry a `Host` of `127.0.0.1:PORT` or `localhost:PORT`, or it gets 403. A wrong token on an allowed origin is accepted only to send close code 4001 ("wrong pairing token"), so the extension can show why it failed.

Only one extension socket is kept. A new `/ext` connection closes the previous one.

### Messages on `/ext`

Core to extension: `{ id, method, params }`. The extension answers `{ id, result }` or `{ id, error }`. The core wraps this in `callExt(method, params, ms = 30000)`; it rejects at once if the extension is not connected or disconnects mid-call.

Extension to core:

| `type` | Meaning |
|---|---|
| `ping` | Keep-alive. The core answers `pong` |
| `rpc` | The extension asks the core for something (selection answers, settings). Handled by `packages/core/rpc.js`, answered with `rpc-result` |
| `dev-event` | Console and network events from an allowed tab, fed to `webtest.js` (`feed`, for the test tools) and to `netcap.js` (`feed`, for `read_network`). For a data request (XHR or fetch answered with text, up to about 1 MB) the extension also sends the response body (`k: "body"`), fetched the moment the request finishes |
| `cdp-event` | A few Chrome debugger events (file chooser, frame sessions), handed to that tab's page object |
| `event` | Re-broadcast to every control panel as `{ type: "event" }` |

The list of methods the extension implements is in [The Chrome extension](extension.md).

## Control panel and core

The window opens `/ui?token=...` and sends three kinds of message. `apps/panel/src/lib/core.ts` is the client.

| Message | Direction | Meaning |
|---|---|---|
| `{ type: "rpc", id, ch, args }` | window to core | Ask a handler in `packages/core/rpc.js` by channel name, such as `kb:page`. Reply: `{ type: "rpc-result", id, result }` or `{ ..., error }`. Without an `id` it is fire and forget |
| `{ type: "cmd", id, method, params }` | window to core | Forward a command to the extension (30 second timeout). Reply: `{ type: "result", id, ... }` |
| `{ type: "push", ch, data }` | core to every window | Events such as `agent:event` (chat text, approvals), `packs:changed`, `watch:changed`, `notice` |

On connect the core sends `{ type: "status", extension: boolean }`, and again whenever the extension connects or disconnects.

`packages/core/rpc.js` exports `createRpc(...)`, which returns one function that looks a channel up in a table `H`. To give a screen new data, add a handler there. The channel names are the same as the old Electron app's IPC channels, so screens copied from it needed no change.

## Core and coding agents

`packages/core/lib/agent/cli-agent.js` runs one task. In order:

1. `startMcpServer(...)` from `packages/core/lib/agent/mcp-server.js` starts an HTTP server for this run only, on `127.0.0.1` with a random port and a random bearer token.
2. It writes the agent's MCP config, with the token placed where it is not on the command line:
   - Claude Code: a temporary `mcp.json` (mode 0600 and locked with `lockFile`), plus flags `--tools ''` (no built-in tools), `--strict-mcp-config` and `--allowedTools mcp__sqiril__*`.
   - Codex: the token in the environment variable `SQIRIL_MCP_TOKEN`, flags `-s read-only` and `default_tools_approval_mode="approve"` for the `sqiril` server only.
   - Antigravity: `agy mcp add --header ... sqiril-browser <url>` for this run, `agy mcp remove` afterwards, and `--sandbox`.
   - OpenCode: config in the environment variable `OPENCODE_CONFIG_CONTENT`, with `bash`, `edit`, `webfetch` and `external_directory` set to `deny`.
3. It builds the prompt: the system text and the chosen agent's persona, the cleaned chat history, a memory block from the Brain, and the goal. Claude Code and Codex also get the current page as a snapshot on stdin. Antigravity and OpenCode take the prompt as a command-line argument, which has a size limit, so `fitArg` in `bin.js` shortens the history for them.
4. It spawns the CLI (`bin.js` resolves the command on every OS, including npm `.cmd` wrappers on Windows) and reads its JSON output line by line. Each agent has its own parser inside `runCli`. Text becomes chat events: `thinking`, `usage`, `final`, `error`.
5. In a `finally` block it closes the MCP server and deletes the temporary folder.

The MCP server handles `POST /mcp` only. The AI's tool calls arrive there and go to `runTool` in `packages/core/lib/agent/tools.js` (or `runTestTool` in `webtest.js` for test tools). Those call the page tools, which call the extension.

A second MCP server, for outside agents the user connects themselves, is started by `server.js` when the setting `allowExternal` is on. It uses port `SQIRIL_MCP_PORT || PORT + 1` (17872 by default, a random port if that one is taken) and the pairing token as its secret, and it runs in development mode, which hides tools that touch personal data. See [Security model](security.md) and [MCP tools](https://devaraj764.github.io/sqiril-copilot-site/developer/mcp-tools/).

## The agent loop

Sqiril does not run its own model loop. The loop is inside the coding agent: it reads the snapshot, calls a tool through MCP, gets a fresh snapshot, and repeats until it answers. What Sqiril owns is everything around it.

- `packages/core/agent-run.js`: `createRunner({ callExt, broadcast })`. Its `run(goal, history, agentId)` is what the chat calls (RPC channel `agent:run`). It checks that no task is already running, finds the tab the user is looking at (`tabs.useActive`), calls `runCli`, forwards events to every window as `agent:event`, releases the debugger when done (`debug.release`), and then starts background learning (`afterRun` in `learn.js`). `runTask` is a variant for site tests, with no learning.
- `packages/core/lib/agent/agent.js`: the system prompt (`SYSTEM`), `cleanHistory` and `historyBlock` for earlier turns, and `recallFor`, which asks the Brain for what is relevant and tells the chat which memories were used.
- `packages/core/lib/agent/agents.js`: the four agents (General, Research, Work, Teach). Each has a persona text added to the system prompt and a `deny` list of tools it cannot use. The deny list is enforced in `mcp-server.js`: the tool is not listed to the AI, and a call to it is refused.
- `packages/core/lib/safety/approvals.js`: questions the agent asks the user, answered from any window or the side panel. The first answer wins.

## chrome-wc.js

The page tools (`page-tools.js`, `input.js`, `upload.js`) were written against Electron's `WebContents`. `packages/core/lib/browser/chrome-wc.js` provides the small part of that interface they use, but every call goes to a real Chrome tab:

- `ChromeWc` is one tab. Its `cmd(method, params)` sends a Chrome DevTools Protocol command through the extension (`cdp` method). On top of that: `executeJavaScript` (`Runtime.evaluate`), `loadURL` (`Page.navigate`), `capturePage` (`Page.captureScreenshot`), `sendInputEvent` (mapped to `Input.dispatchMouseEvent` and `Input.dispatchKeyEvent`, queued so events stay in order), frames (`Page.getFrameTree`, `Target.setAutoAttach` for frames from other sites) and an isolated script world for accessibility checks.
- `ChromeBrowser` is the tab list. `sync()` asks the extension for tabs and keeps only those with `allowed: true`; one of them is the current tab. `newTab`, `closeTab`, `focusTab` and `readTabs` call the extension.

`agent-run.js` builds `new ChromeBrowser({ call: callExt })` and a `CopilotPage` (a subclass of `PageTools`) on it. `isPrivate()` always returns false, so the private-tab code paths inherited from Sqiril Browser exist but never trigger.

## Reused Browser code

`packages/core/lib/base/app-shim.js` stands in for Electron's `app`. Only two paths are served: `getPath('userData')` is `SQIRIL_DATA` or `~/.sqiril-copilot`, and `getPath('pictures')` is `~/Pictures`. Any other name returns the parent of the data folder.

Files that came from the Browser, such as `learn.js`, `site-packs.js`, `webtest.js` and `tools.js`, import this shim instead of Electron. If you add a module that needs a path, import `app` from `./app-shim.js` and call `app.getPath('userData')`.

## Background work in the core

`server.js` runs a timer every 30 seconds. While the extension is connected it runs due page watchers (`watch.js`, which asks the extension to read the page in a hidden tab with `page.readBackground`) and announces due reminders (`schedule.js`) as Chrome notifications. Nothing runs by itself except these checks.

## What starts the core

`packages/cli/bin/sqiril-copilot.js` is the command-line entry point. It copies `apps/extension/` to `~/.sqiril-copilot/extension` (so the folder Chrome loads does not move when npm upgrades the package), installs the crash recorder (`problems.js`), starts the server and opens the control panel with a one-time code. `sqiril-copilot test` hands over to `packages/cli/bin/sqiril-test.mjs`; see [Test runner internals](test-runner.md).
