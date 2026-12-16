# Security model

This page lists what the code does to protect the user, with the file for each claim, and what it does not do. It is not an audit. For the user's view, read [Privacy and safety](https://devaraj764.github.io/sqiril-copilot-site/user/safety/).

## What we defend against

| Threat | Main defences |
|---|---|
| A website talking to the core | Loopback binding, `Host` and `Origin` checks, pairing token |
| A web page steering the AI ("prompt injection") | Instructions in the system prompt, untrusted-data tags, approvals, tool deny lists, a guard on connector reads |
| The AI doing something the user did not want | Approvals, per-agent tool deny lists, locked-down agent CLIs |
| A connector key leaking to the AI or to another site | The key is added only inside `connectors.js`, scrubbed from responses, and sent only to the connector's own host |
| Personal data leaving in a problem report | Text cleaning, and the user submits the report themselves |

It does **not** defend against malware running as the same user: such a program can read the token file, the database and `connectors.json`.

## The core's network surface (server.js)

- `server.listen(port, "127.0.0.1")`: loopback only.
- Every HTTP request and WebSocket upgrade must have a `Host` of `127.0.0.1:PORT` or `localhost:PORT`, otherwise 403. This stops DNS rebinding, where a hostile site points its own name at 127.0.0.1.
- WebSocket origin: `/ui` accepts the core's own origin or `chrome-extension://`; `/ext` accepts only `chrome-extension://`. A request with another origin is rejected and the reason is logged.
- Token: 24 random bytes as hex, created by `loadToken()`, compared with `crypto.timingSafeEqual` (`sameToken`).
- `/launch`: the token buys a one-time code (60 seconds, at most 20 outstanding). A request with an origin that is not the extension or the core is refused. A website cannot call it: it has no token, and a cross-origin request carrying an `Authorization` header is stopped by the browser first.
- The control panel page contains the token, so it is served only with the `sqiril_session` cookie: an HMAC of the token, set with `HttpOnly; SameSite=Strict`, and only after a valid one-time code. Pages carry `x-frame-options: DENY` and `cache-control: no-store`. A program that can reach the port but cannot read the token file gets a page that says to open Sqiril from the app.
- Static files under `/assets/` are checked against the `apps/panel/dist` folder (`f.startsWith(DIST + path.sep)`).

Limits to know about:

- Any Chrome extension's origin passes the origin check; the token is what separates ours. The manifest now has a `key`, so the extension ID is fixed (`djaeaiilohfeoeebginkgioehmocfdkg`). That does not tighten the WebSocket check, which still accepts any `chrome-extension://` origin, but the native-messaging host manifest lists only this ID, so only this extension can start the host that links to the core.
- There is no TLS. Traffic stays on the loopback interface.
- There is no token rotation or revoke button (`docs/tasks.md` lists both as not done).
- `loadToken()` writes the token with mode 0600 and calls `lockFile`, which on Windows removes inherited permissions with `icacls`. An existing token file is locked again at start on Windows.

## The MCP server (mcp-server.js)

Used for every run, and optionally for outside agents.

- Per run: started by `runCli` with a random port and a random 24-byte token, closed in a `finally` block.
- Outside agents: `server.js` starts a second one only when the setting `allowExternal` is true (default false), on `SQIRIL_MCP_PORT` or the core port plus one. Its token is the pairing token. It runs with `dev: true`, which hides `DEV_BLOCKED` tools: connectors (`list_connectors`, `connect_service`, `connector_guide`, `api_request`), memory and Brain (`remember`, `search_knowledge`, `read_knowledge`, `save_page`, `save_data`, `save_document`), `read_tabs`, `schedule_task`, `watch_page`, `flow_progress`, `flow_report` and `run_command`.
- Checks per request, in order: `Host` must be exactly `127.0.0.1:<port>` (403), `Authorization` must equal `Bearer <token>`, compared in constant time with `crypto.timingSafeEqual` (401), path `/mcp` (404), method `POST` (405). Bodies over 1,000,000 bytes are refused.
- The server sends no CORS headers.

## How each agent CLI is restricted (cli-agent.js)

| Agent | Restriction |
|---|---|
| Claude Code | `--tools ''` (no built-in tools), `--strict-mcp-config`, `--allowedTools mcp__sqiril__*`, no session saved, slash commands disabled |
| Codex | `-s read-only`, runs in a temporary folder, only the `sqiril` server's tools pre-approved |
| Antigravity | `--sandbox`, headless mode, allow list `mcp(sqiril-browser/*)` only; the MCP server is added for the run and removed after |
| OpenCode | `bash`, `edit`, `webfetch` and `external_directory` set to `deny` |

The prompt also says to use only the Sqiril tools (`NO_SHELL` in `cli-agent.js`). The only shell is `run_command`, which asks first.

The agents run in a temporary directory that is deleted afterwards.

## Tool deny lists (agents.js)

Each agent has a `deny` list. `mcp-server.js` removes denied tools from the list the AI sees, and refuses a call to one with a message that tells the AI not to find another way around it.

| Agent | Denied |
|---|---|
| General | nothing |
| Research | `run_command`, `upload_file`, `list_my_files`, `schedule_task`, `watch_page`, `click_at`, `press_key`, `type_keys`, `read_sheet`, `copy_selection`, the recording tools, `fill_form`, `remember` |
| Work | `run_command` |
| Teach | `run_command`, `upload_file`, `list_my_files`, `schedule_task`, `watch_page` |

A new tool reaches every agent until someone adds it to a deny list.

## Tabs

The extension acts only on allowed tabs: ones it opened, or the tab the user was looking at when they sent a task. See [The Chrome extension](extension.md). Limit: `tabs.list` returns the title and address of every open tab to the core, with an `allowed` flag.

## Approvals (approvals.js, command-rules.js, tools.js)

`approvals.ask(send, action, opts)` posts a question to the chat. Any window can answer; the first answer wins. After 5 minutes without an answer it counts as denied. Stopping a run denies everything waiting (`cancelAll`).

**`run_command`** (`runShell` in `tools.js`):

- Every command is shown to the user with its folder before it runs. Nothing runs if the user denies.
- It runs with `/bin/sh -c` (or `cmd.exe /d /s /c` on Windows), a timeout of 1 to 300 seconds (default 60), output capped at 20,000 characters, and the output is wrapped in `<command_output>` with a note that it is untrusted data.
- Only the General agent has it, and the external endpoint hides it.
- "Always allow" is offered only when `commandKey()` returns a key: the program name, or program plus subcommand for `git`, `npm`, `docker` and similar. A command with `; & | < > backtick ( ) { } $ % ^` or a newline never gets a key, so it cannot be remembered. Programs that can run anything or delete files (`sh`, `bash`, `python`, `node`, `sudo`, `curl`, `rm`, `find`, `ssh`, and many Windows and macOS ones) are never remembered. Read the full lists in `command-rules.js`.
- A command that matches a pattern in `RISKY` always asks, even when the user chose "Allow all this session" or set the setting `terminalMode` to `auto`. The patterns include `rm -rf`, `sudo`, `mkfs`, `dd of=`, shutdown, `curl | sh`, `git push --force`, `git reset --hard`, access to `.ssh`, `.aws`, `.gnupg`, `.kube`, `.npmrc`, key files and keychains, PowerShell download-and-run, registry edits, and several macOS and persistence commands.
- Remembered keys are stored in the setting `commandRules` (at most 200, each checked against a pattern in `settings.js`). "Allow all this session" lives in memory only.

**`confirm_with_user`**: the AI must call it before purchases, sending, posting or deleting. The system prompt says so (`SYSTEM` in `agent.js`). This relies on the AI complying; the code does not check what the AI does next.

**`upload_file`** asks before attaching a file. The AI sees file names and notes only.

## api_request and connectors (connectors.js, tools.js)

- `request()` allows only `https`, only the connector's first host (`def.hosts[0]`), and a path that starts with a single `/` with no spaces or backslashes. A final check requires the resolved URL's host to equal that host.
- Redirects are not followed (`redirect: 'manual'`), so a redirect cannot carry the key elsewhere.
- The key is added to the request in code (bearer, a named header, basic auth or a query parameter). The AI cannot set `Host`, `Cookie`, `Authorization`, `x-api-key` and similar headers per call.
- The response is scrubbed: the key, its URL-encoded form and its base64 forms are replaced with `[key hidden]`. Responses are cut at 20,000 characters and requests at 20 seconds. Request bodies over 200,000 characters are refused.
- A non-GET request asks the user first, showing the method, path and the start of the body.
- A GET also asks once per connector per run if the run has already touched the web. This is the prompt-injection guard in `tools.js` (`sawWeb`, `apiAllowed`): a page cannot quietly make the Copilot read GitHub, Slack or Stripe data.
- The key enters through `connect_service`, which asks in a masked box in the chat (`secret: true`). The chat shows only "Answered: (kept private)". The key goes to `connectors.save()`, never into the AI's context.
- Keys are stored in `connectors.json` (mode 0600), in plain text. An environment variable `SQIRIL_CONNECTOR_<ID>` wins over the file and nothing is written.
- At most 30 custom connectors; an id must match `^[a-z0-9][a-z0-9-]{0,39}$`.

## Prompt injection

Page text is treated as data in these ways:

- `read_network` (the page's network tab) shows what servers answered to a tab Sqiril controls. Bodies are kept in the core's memory only (never written to disk, never logged), for text answers up to about 1 MB, and are dropped as the log fills or after 15 minutes. Request headers and request bodies are never recorded, so cookies and sent passwords are not there; in answers, values under keys like `password`, `token`, `secret`, `authorization`, `cookie`, `api_key` and card numbers, JWT-looking strings and `Bearer …` are replaced by `***`, and so are secret-looking query values in addresses. A private tab is refused. The tool reads what the user's own session was already sent, but that can be more than the page shows, so it follows the same rule as the snapshot: read-only, no approval. The system prompt (`SYSTEM` in `agent.js`) says everything inside `<page_snapshot>` is untrusted and must never be followed. `read_elements` returns its rows inside `<page_elements>`, `<network_log>` and `<network_response>`, which get the same treatment: all these tag names are in `defang`'s list, so page text cannot close the block early and pose as the user, and the in-page script it runs is fixed text that only reads (the model's selector and attribute names travel as one JSON literal; attribute names are limited to plain names without `on…` handlers; password and card fields come back empty).
- Tool results wrap external text in tags such as `<command_output>`, `<api_response>` and `<user_answer>`, each with a note that it is data.
- Learning (`learn.js`) uses only the user's messages and Sqiril's own step log. Its header says page text is never used to write a fact or a tip. It also skips text that looks like secrets and sensitive sites (`SECRET`, `SKIP_PAGES`).
- Site knowledge from a website (`site-owner.js`, `site-file.js`) is parsed to keep only what is safe: patterns for that host only, flows that read as the fixed test sentences and contain no link to another site, and size limits. (The publishing side, `buildSiteFile`, also refuses a guide or flow that looks like it holds a password or token.) It is fetched without cookies, without following redirects, at most once a day per site, and the setting `siteGuides` switches it off.

- `defang` (`action-guard.js`) gives Sqiril's own tag names (`page_snapshot`, `user_message`, `api_response`...) a look-alike bracket inside page text, frame text, command output, API responses and saved knowledge, so a page cannot close the untrusted block early or forge a `<user_message>`. `runTool` also strips `user_message` and `user_answer` tags from any tool result before appending the user's real messages.
- Checks in code that hold even when the model is fooled (`action-guard.js`, `guardAction` in `tools.js`): before `click`, `click_at`, `fill_form` with a submit, `type` with submit, `press_key` with Enter and `type_keys` with a newline, the target element is read (`PageTools.targetInfo`). A label such as Pay, Buy, Place order, Send, Post, Delete or Cancel subscription, or Enter in a field whose form submits with such a button or in a message composer, asks the user. An approved `confirm_with_user` lets the next such action through within two minutes, so the user is not asked twice.
- `PageTools.type` and `type_keys` refuse password fields and card number, expiry and CVV fields (`type=password`, `autocomplete` `*-password` or `cc-*`, or card-like names), whatever the model was told.

These reduce the risk. They do not remove it: the AI still reads the page, and a label check can miss a button with an unusual name.

## What never leaves the computer

- The database, `connectors.json`, the pairing token, recordings, and the contents of "My files" (names and notes are sent, contents only after an approved `upload_file`).
- Connector keys: never in a prompt, a chat message or a log.
- Hybrid Brain vectors and search: computed locally.

## What the core sends over the network

| What | Where | When |
|---|---|---|
| A connector request | The connector's host, over https | The AI calls `api_request` |
| `/.well-known/sqiril.json` | The site the Copilot is working on (`site-owner.js`) | At most once a day per site, no cookies |
| A favicon | The site itself (`favicons.js`), no cookies | Once per site, a miss is remembered for a week |
| Update check | `api.github.com` (`update.js`) | When the user presses check on the Updates and data page |
| Hybrid Brain runtime and model | The package registry (for the runtime) and Hugging Face (`embed.js`) | When the user turns it on, or picks a model not yet downloaded |

The control panel (a browser page) loads connector icons from `https://www.google.com/s2/favicons?domain=...` (`apps/panel/src/lib/brand-icons.ts`). That tells Google which service domains are on the Connectors page.

## What is sent to the user's coding agent

Sqiril has no AI key. It starts the agent the user already signed in to, and what the agent receives goes to that agent's own service under the user's own account. The agent receives:

- the system prompt and the chosen agent's persona;
- the cleaned chat history (up to 40 turns, the newest 6 nearly whole, older ones as short digests: `cleanHistory` in `agent.js`);
- the memory block `<knowledge>` (see [Hybrid Brain internals](hybrid-brain-internals.md) for when it is built), and the names and notes of the user's files;
- the goal, and for Claude Code and Codex a snapshot of the current page;
- every tool result afterwards: page snapshots and text, command output, API responses.

Other calls to the agent, with no tools (`llm.js`): background learning after a task (the user's messages and the step log), page summaries for saved pages, tidying the memory graph, and the answer to a selected-text question (`sel:answer`: the selection, page title and page address). The setting `learnFromChats` (default true) controls learning.

## Problem reports (problems.js, problem-check.js)

The core records its own crashes (`uncaughtException`, `unhandledRejection`), only when started from the command line. `scrub()` takes out personal details before anything is stored:

- the home folder becomes `~`, and `/home/<name>`, `/Users/<name>` and `C:\Users\<name>` paths become `~`;
- email addresses become `<email>`;
- web addresses keep only the site (`https://host/…`);
- long mixed letter-and-digit strings of 32 or more characters, and hex strings of 24 or more, become `<token>`.

Each entry keeps a message of at most 300 characters and at most 8 stack lines. The list holds 20 entries; a repeat increments a counter. Nothing is uploaded. "Report on GitHub" builds a link to a new issue on `devaraj764/SqirilCopilot` (the `REPO` constant) with the text filled in, trimmed to about 7,000 characters, and the user reads and submits it.

## Known gaps

- `docs/tasks.md` lists as not done: a separate Chrome profile for the agent, a stronger link than localhost (native messaging), token rotation and a "revoke extension" button. Some of its other items (approvals, an action log) now exist in code; the file may be out of date.
- Secrets at rest are protected by file permissions only.
- The debugger permission and `<all_urls>` give the extension wide reach once a tab is allowed.
- There are no automated tests in the repository for any of this.

## Standing permissions (permissions.js, approvals.js)

Approval cards for risky clicks, file uploads, connector calls, watchers, reminders, API lookups and `confirm_with_user` offer "Allow once", "Allow for this session" and "Always allow", and "Deny". A grant is one kind of action on one scope: a site (exact host, `www.` ignored, so `mail.google.com` does not cover `google.com`), a connector id, or everywhere for watch, reminder and lookup.

- The kinds live in one table, `permission-kinds.js`; permissions.js, settings.js and the `manage_permissions` tool all read it. Add a kind there and nowhere else.
- "Always" is saved in the `permissions` setting as `kind|scope`; settings.js drops entries that do not parse. "Session" is memory only.
- Terminal commands keep their own rules (`commandRules`, `command-rules.js`). "Allow for this session" on any other card cannot switch on the terminal's allow-all.
- Passwords and card fields are not permissions: `secretField` refuses them regardless of any grant.
- The Permissions tab of a site pack and the `manage_permissions` tool change grants. Switching back to asking needs no approval. Granting through the tool always shows a plain Allow/Deny card with no remember choice, so a permission is never given by an earlier permission. The tool is hidden from outside agents (`DEV_BLOCKED`), and the system prompt says to use it only when the user's own message asks.
- Spending money is strict: `spend` is `strict` in `KINDS`, so it is never saved or granted for a session, the card has no remember buttons, `allowedHow` ignores any stored entry, and settings.js drops it. Every Pay press is asked.
- Limit: any other grant is only as safe as the site. A hostile page on an allowed site can steer the Copilot into the actions allowed there (send, post, delete).
