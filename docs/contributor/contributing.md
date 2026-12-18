# Contributing

The project works from a checkout of the repository. This page covers setup, the scripts that exist, the conventions the code follows, and the three most common additions: a tool, a connector guide and a database migration.

## Set up a checkout

You need Node 24 or newer (`engines` in `package.json`; the core uses `node:sqlite`) and Chrome 116 or newer.

```sh
npm install --legacy-peer-deps
npm run build
npm start
```

- The README uses `--legacy-peer-deps` for the install. It does not say why.
- `npm run build` builds both UIs. The CLI refuses to start without `apps/extension/panel/sidepanel.html`, which the build creates.
- `npm start` runs `node packages/cli/bin/sqiril-copilot.js`. It starts the core on `127.0.0.1:17871`, copies `apps/extension/` to `~/.sqiril-copilot/extension`, and opens the control panel. The first run opens the install guide.

CLI options (`packages/cli/bin/sqiril-copilot.js`): `--no-open`, `--port <n>` (or `SQIRIL_PORT`), `extension`, `setup`, `test`, `-v`, `-h`.

### Scripts

All in `package.json`:

| Script | Runs |
|---|---|
| `npm start` | `node packages/cli/bin/sqiril-copilot.js` |
| `npm run dev` | The two watchers and the core together: `npm run dev:window & npm run dev:panel & node packages/cli/bin/sqiril-copilot.js; kill 0`. This is POSIX shell syntax |
| `npm run build` | `build:window` then `build:panel` |
| `npm run build:window` | `vite build` into `apps/panel/dist` |
| `npm run build:panel` | `vite build --config vite.panel.config.ts` into `apps/extension/panel` |
| `npm run dev:window`, `dev:panel` | The same builds with `--watch` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run app:dev` | The desktop app without rebuilding it: the two watchers, the core from source (restarts when `packages/` changes) and `tauri dev`. The shell finds the running core and only opens its window. It first stops a Sqiril Copilot that is already running (the installed app, its core, or an earlier dev run; `scripts/dev-check.mjs`), because the same app id and port would make the new copy hand over and exit. On Windows it only reports the clash. After a panel change press Ctrl R in the window. Rust changes in `apps/desktop/src-tauri` recompile and restart the app on save |
| `npm run app:build` | `tauri build` in `apps/desktop`: stages the app files and a Node.js runtime, then builds the installer for this system. Needs Rust and, on Linux, `libwebkit2gtk-4.1-dev` |

`npm run dev` and `npm run app:dev` start the core with the settings in a `.env` file at the top of the repo, if there is one (it is not committed). For example `SQIRIL_CLOUD_API=http://127.0.0.1:4788` makes Sqiril use the Sqiril site running on this computer (its apps list and downloads) instead of the public one.

`npm run typecheck` checks `apps/panel/src` only (`tsconfig.json` has `"include": ["apps/panel/src"]`). The core and the extension are plain JavaScript with no type checking.

`npm test` runs the Node test runner over `test/*.test.mjs`. It covers permissions, approvals and the action guard only; each test file runs in a temporary `SQIRIL_DATA` folder (`test/helpers.mjs`), so it never touches your real data. Nothing else has tests, and there is no linter or formatter config. Do not describe other changes as "covered by tests".

### A separate data folder

`SQIRIL_DEBUG=1` turns on the `[timing]` and `[flow]` lines the agent run prints (how long each step before the agent took, which saved flow it picked); they are silent otherwise.

`SQIRIL_DATA=/some/folder` moves the database and most data (everything that goes through `app-shim.js`). Not everything moves: `server.js` and `packages/cli/bin/sqiril-copilot.js` use `~/.sqiril-copilot` directly for the pairing token, the extension copy and the `.onboarded` marker, and `packages/cli/bin/sqiril-test.mjs` reads the token from there. So a second core on another port shares the token and extension copy with your normal one. `scripts/eval-search.mjs` uses `SQIRIL_DATA` safely because it never starts the server.

### Load the extension

Build, open `chrome://extensions`, turn on Developer mode, press Load unpacked and pick `apps/extension/` (or run `node packages/cli/bin/sqiril-copilot.js extension` and pick `~/.sqiril-copilot/extension`). Pair it from the side panel with the token on the control panel's Setup page. Details and reload rules are in [The Chrome extension](extension.md).

### Run the checks that exist

- `npm run typecheck` for the React code.
- `SQIRIL_ML_DIR=$HOME/.sqiril-copilot/ml node scripts/eval-search.mjs` for search quality. See [Hybrid Brain internals](hybrid-brain-internals.md).
- The Setup page's health checks (`packages/core/health.js`) for a running install.
- `sqiril-copilot test` runs UI tests of a web app you are developing, not tests of Sqiril. See [Test runner internals](test-runner.md).

`docs/tasks.md` says unit tests for core routing and token checks and an end-to-end test exist as scratch versions outside the repository.

## Code conventions

What the code does today:

- **ES modules everywhere** (`"type": "module"`). Imports use the `.js` suffix. Node built-ins use the `node:` prefix.
- **No framework in the core.** Plain `node:http`, `ws` for WebSockets, `node:sqlite` for storage, `child_process` for the agent CLIs. Add a dependency only when Node has no equivalent; `package.json` has three runtime dependencies (`@modelcontextprotocol/sdk`, `axe-core`, `ws`).
- **A header comment at the top of every file** says what the file is for, in plain sentences. The [module reference](modules.md) is built from them, so keep yours accurate.
- **Comments explain why**, not what. Longer comments tell the story of a decision, for example the one above `hybrid()` in `knowledge.js`. Short `/** */` comments sit above exported functions.
- **Pure logic in its own module with no side effects.** Examples: `command-rules.js`, `watch-check.js`, `problem-check.js`, `test-md.js`, `visual-diff.js`, `png.js`, `site-file.js`. They have no Electron or Chrome imports, which keeps them easy to test.
- **Optional features fail soft.** `embed()` returns `null` and search falls back; logging functions swallow their own errors (`activity.add`, `problems.record`); learning never disturbs the chat.
- **Paths through the shim.** Use `app.getPath('userData')` from `./app-shim.js`, never `os.homedir()`, so `SQIRIL_DATA` works. Files that hold secrets go through `lockFile`.
- **Style.** Two-space indent. `packages/core/lib/` files copied from the Browser use single quotes; newer files (`server.js`, `rpc.js`, `agent-run.js`, `bin/`) use double quotes. Match the file you edit. TSX files in `apps/panel/` have no semicolons and use the `@/` alias.
- **Plain, short user-facing text.** Error messages say what is wrong and what to do, for example in `health.js`.
- **RPC handlers return plain JSON.** Many return `{ ok, error }` through `tryIt` or `fail` in `rpc.js`; others throw and the socket layer sends `{ error }`.

Known leftovers from the Browser, which you may meet: comments that say Electron; the MCP server name `sqiril-browser` in `mcp-server.js` and in the `agy` registration; the `quit_browser` and `show_browser` tools, which are never offered here because no caller passes `onQuit` or `onShow`; `reportBody` in `problem-check.js` printing "Sqiril Browser"; and the `screenshot` tool description in `tools.js` saying the Pictures folder is "Sqiril Browser" while `shotsDir()` uses "Sqiril Copilot".

## Add an agent tool

A tool is a function the coding agent can call over MCP. The list the AI sees is built from `TOOLS` in `packages/core/lib/agent/tools.js` plus `TEST_TOOLS` in `webtest.js`.

1. **Declare it** in the `TOOLS` array in `tools.js`: `{ name, description, input_schema }`. The description is what the AI reads, so say when to use it and when not to.
2. **Implement it** as a `case` in `runToolInner`. It receives the input and `{ page, confirm }`. Return text for the model; throw on failure. For a page action, set `out` and break: the function then appends a fresh page snapshot. For a tool that returns on its own (like `api_request`), `return` the text.
3. **Ask before risky things** with `confirm(question, { command, ... })`. See `run_command` and `api_request` for the pattern, and read [Security model](security.md).
4. **Mark it as not touching the web** by adding its name to `NOT_WEB` in `tools.js` if reading a page is not involved. Otherwise it counts as web activity for the connector guard.
5. **Log it** by adding its name to `ACTIONS` in `activity.js` if the user should see it in the Activity page. Add a `describe()` case for a readable line.
6. **Deny it where it does not belong.** A new tool is available to every agent until it is denied. Edit the lists in `packages/core/lib/agent/agents.js` (`NO_SHELL_FILES`, `NO_REPEATS`, `NO_CANVAS`, `NO_RECORDING`, or a per-agent array). `mcp-server.js` enforces them for you.
7. **Hide it from outside agents** by adding it to `DEV_BLOCKED` in `mcp-server.js` if it reads or writes personal data (memory, Brain, other tabs, terminal, connectors).
8. **Tell the AI about it** in `SYSTEM` in `packages/core/lib/agent/agent.js` if it needs guidance beyond its description.
9. **Document it** in the [MCP tools](https://devaraj764.github.io/sqiril-copilot-site/developer/mcp-tools/) page, and check [Agents](https://devaraj764.github.io/sqiril-copilot-site/developer/agents/) if it changes what an agent can do.

`mcp-server.js` itself needs no edit: it lists whatever `TOOLS` holds and routes calls to `runTool`. A test tool (`test_*`, `flow_*`, `site_publish`) goes in `TEST_TOOLS` and `runTestTool` in `webtest.js` instead.

## Add a connector guide

A connector lets the Copilot call a service's API with a key. `packages/core/lib/sites/connector-guides/README.md` has the rules.

1. **Add the service to `CATALOG`** in `packages/core/lib/sites/connectors.js`. Each entry has:
   - `id`: lowercase letters, digits and dashes, at most 40 characters, starting with a letter or digit;
   - `name`;
   - `hosts`: the only hosts the key may be sent to (only the first is used by `request()`);
   - `auth`: `{ type: 'bearer' }`, or `{ type: 'header', name: '...' }`; custom APIs can also use `basic` and `query`;
   - optional `headers` sent on every call (for example a version header);
   - `keyUrl` (the page where the key is made) and `keyName` (what to call it, such as "a personal access token");
   - `test`: a harmless call, `{ path, method?, body? }`, used to check the key;
   - `about`: one line on what it can do.
2. **Add `<id>.md`** to `packages/core/lib/sites/connector-guides/`. The Copilot reads it when the user presses Connect, or through the `connector_guide` tool. Follow an existing guide such as `github.md`: the key page, what the key looks like, a first step that asks what the user wants to do (so only the needed scopes are ticked), numbered steps, a `Test:` line, and the common failures with what they mean.
3. Keep steps short and say "if the screen differs from this, follow what you see". Dashboards change. Never put a real key in a guide.
4. Nothing else is needed: the Connectors page lists `CATALOG` from the core. It loads the icon from the site of `keyUrl` (`apps/panel/src/lib/brand-icons.ts`); add a color to `BRAND_COLORS` there only if a service's favicon fails.

An id that is not in `CATALOG` uses `custom.md`. Custom ids made by the Copilot start with `c-`.

## Add a migration

See [Data and storage](data.md) for how migrations run.

1. Open `packages/core/lib/base/db.js` and add one string at the **end** of the `MIGRATIONS` array. Put a short comment above it that says what it is for. Never edit or reorder an earlier entry.
2. Write plain SQL. A migration may hold several statements; they run in one transaction together with the `user_version` update, so a failure rolls all of it back.
3. Remember that it runs once on every existing install, so it must work on data that is already there (use `ALTER TABLE ... ADD COLUMN ... DEFAULT`, backfill with `UPDATE`).
4. Use the new table or column from a module through `getDb()`. If the table is part of the Brain, check `transfer.js` (export and import) and the cleanup functions in `knowledge.js` and `memory.js` (`clear()` in `knowledge.js` deletes from `knowledge`, `mentions` and `knowledge_chunk`).
5. Start the core on a copy of a real database (use `SQIRIL_DATA`) and look at the Setup page, which prints the schema version (`health.js`).

## Add an RPC call or a page

- A new thing the window can ask for: add a handler to the table `H` in `packages/core/rpc.js`, and call it with `core.rpc("your:channel", [args], true)` from a component. Typed wrappers on `window.sqiril` come from the generator; see the warning in [The control panel](window.md).
- A new control panel page: see "Adding a page" on the same page.
- A new extension method: add it to `methods` in `apps/extension/background.js`, and to `NEEDED` in `packages/core/health.js` if the core cannot work without it.

## Before you send a change

- Run `npm run typecheck` if you touched `apps/panel/`, and rebuild with `npm run build` to see that it bundles.
- Start the core and walk through the feature in Chrome. There is no automated test to do it for you.
- Update the header comment of any file whose purpose changed, and the page in this guide that describes it.
