# The Chrome extension

The extension is how the core reaches the user's real Chrome. It is a Manifest V3 extension in `apps/extension/`: a service worker (`background.js`), a content script (`selection.js`), and a side panel built from the React code in `apps/panel/`. It does not decide what to do. It runs commands from the core, and it hands the user's questions from the browser to the core.

## The native-messaging link

The desktop app installs a small Rust program, the host (`apps/desktop/host`), and tells Chrome about it. When the extension calls `chrome.runtime.connectNative("dev.sqiril.copilot")`, Chrome starts the host, and only for this extension: the host manifest lists `chrome-extension://djaeaiilohfeoeebginkgioehmocfdkg/`, an ID fixed by the `key` in `manifest.json`. **Do not remove or change that `key`**: it pins the ID, the host manifest and the native-messaging permission all depend on it, and the private half was not kept.

- **Path:** extension ⇄ host (stdin/stdout, 4-byte length + JSON) ⇄ core (a local socket: `~/.sqiril-copilot/ext.sock` mode 0600 on macOS and Linux, the named pipe `\\.\pipe\sqiril-copilot-ext-<user>` on Windows; one JSON message per line). The core side is `packages/core/lib/base/ext-ipc.js`; once linked, the core treats it exactly like the WebSocket (`attachExt` in `server.js`).
- **Token:** the host reads the pairing token from the OS credential store (the token file is the fallback) and proves it to the core with a first line `{"hello":"sqiril-host","token":...}`. The link itself needs no token and no pairing. The side panel, which runs inside the extension, still connects with one, so once the link is up the extension asks the core for it (`ext:panelToken`, answered only on an authenticated link) and keeps it in `chrome.storage.local`, the same place pairing used to put it. That is why the panel opens with nothing pasted.
- **Chrome's 1 MiB limit:** Chrome refuses a message from a host over 1 MiB, so the host cuts a bigger one into `{"sqirilChunk":{id,i,n,d}}` pieces and `apps/extension/native-link.js` joins them. Messages to the host may be far larger.
- **Registration:** at each start the app copies the host to `~/.sqiril-copilot/bin/` (a stable path; an AppImage mounts somewhere new every run) and writes the manifest for each browser that exists (Chrome, Chrome beta, Chromium, Brave, Edge; a registry key per browser on Windows). Code: `apps/desktop/native/src/register.rs`.
- **Fallback:** with no host (a core run from a terminal, an unsupported browser) the extension uses the token WebSocket as before, and the old pairing steps below still apply.
- **The side panel and control panel** still use the WebSocket with the token (`/ui`), so the port stays open. What this removes is the token from the extension's storage and the pairing step.

## Files

| Path | What it is |
|---|---|
| `apps/extension/manifest.json` | Name "Sqiril Copilot", manifest version 3, extension version 0.0.1, `minimum_chrome_version` 116 |
| `apps/extension/background.js` | The service worker. About 360 lines |
| `apps/extension/selection.js` | Content script for the selection bar. About 250 lines |
| `apps/extension/overlay.js` | Content script for what shows on the page itself: the glowing theme-coloured window border and bar while the Copilot works in the tab (Pause, Take over, Resume). It has four states: working, paused, waiting (the Copilot needs an answer, so the animation stops and the bar says what it needs) and done ("this tab is yours", then it goes away). Driven by `overlay.run` and `overlay.state` |
| `apps/extension/panel/` | The built side panel (`sidepanel.html` and `assets/`). Not in git; produced by `npm run build:panel` |
| `apps/extension/icons/` | 16, 32, 48 and 128 pixel icons |

The manifest has no `key`, so the extension ID depends on the folder Chrome loads it from. `docs/tasks.md` lists a stable ID as not done.

## Permissions and why

From `manifest.json`:

| Permission | Used for |
|---|---|
| `tabs` | Listing tabs with their address and title, opening, navigating, focusing and closing tabs |
| `scripting` | `chrome.scripting.executeScript` for `page.read`, `page.click`, `page.type` and background reads |
| `nativeMessaging` | Lets the extension start the native-messaging host (`chrome.runtime.connectNative`). Chrome starts it only if the host manifest names this extension |
| `storage` | `chrome.storage.local` holds the pairing `token` and an optional `port`. `chrome.storage.session` holds the allowed tabs, the connection state and a pending question for the side panel |
| `sidePanel` | The chat side panel, opened from the toolbar icon (`setPanelBehavior({ openPanelOnActionClick: true })`) |
| `tabGroups` | Puts a tab into an orange "Sqiril" tab group only while a task is working in it, and back where it was when the task ends |
| `alarms` | A `reconnect` alarm every 0.5 minutes, because Chrome puts a service worker to sleep |
| `debugger` | The Chrome DevTools Protocol, for scripts, real mouse and keys, screenshots, file uploads, console and network logs |
| `contextMenus` | The right-click menu (Ask, Explain, Summarize, Translate, Fact-check, Save to Brain, link and image items) |
| `notifications` | Reminders and watcher results |
| host permission `<all_urls>` | So scripts can run on whatever site an allowed tab is on |

The content script `selection.js` matches `http://*/*` and `https://*/*`, runs at `document_idle`, in the top frame only (`all_frames: false`), and exits early when it is not the top window.

## What background.js does

1. **Connects to the core.** `connect()` first tries the native-messaging host (see "The native-messaging link" below); if that is not available it falls back to the WebSocket. The WebSocket path reads `token` and `port` from `chrome.storage.local`, then opens `ws://127.0.0.1:PORT/ext?token=...`. The default port is 17871; a stored `port` is used if it is an integer above 1023. With no token it does nothing. It sends a `ping` every 20 seconds. It reconnects on the 30 second alarm, on browser start, on install, and when the stored token changes. On close it writes a readable reason to `chrome.storage.session` (`lastError`): close code 4001 means the token is wrong, anything else says the core could not be reached.
2. **Runs commands.** The `methods` table below. Each is called as `{ id, method, params }` and answered with `{ id, result }` or `{ id, error }`.
3. **Forwards debugger events.** A set of events goes to the core as `cdp-event` (`Page.fileChooserOpened`, `Target.attachedToTarget`, `Target.detachedFromTarget`, `Fetch.requestPaused`). Console, exception, log, network and navigation events go as `dev-event`, so the test runner and the `console_log` and `network_log` tools can read them.
4. **Asks the core.** `coreRpc(channel, ...args)` sends an `rpc` message over the same socket and waits up to two minutes. It is used for the selection bar and the menu: `settings:get`, `settings:set`, `sel:answer`, `sel:brain`, `sel:searchUrl`.
5. **Builds questions for the chat.** Selection actions and menu items create a task text (`TASKS` in `background.js`), store it in `chrome.storage.session` as `ask`, and open the side panel. Opening a side panel needs a recent user click; if Chrome refuses, the toolbar badge shows `1` instead.
6. **Shows notifications.** `notify` creates a Chrome notification. Clicking it opens the side panel.

### Methods the core can call

| Method | Needs an allowed tab | What it does |
|---|---|---|
| `ext.info` | no | Version, permissions, user agent, method names, how many tabs are attached. Used by the Setup page |
| `tabs.list` | no | Every tab with `id`, `title`, `url`, `active` and `allowed` |
| `tabs.allow` | no | Adds a tab id to the allowed set |
| `tabs.useActive` | no | Allows the tab the user is looking at, if its address starts with `http://` or `https://` |
| `tabs.open` | creates one | Opens `about:blank` inactive, allows it, attaches the debugger, then goes to the address |
| `tabs.get`, `tabs.close`, `tabs.focus`, `tabs.navigate` | yes | As named. `navigate` waits for the page to load |
| `page.read`, `page.click`, `page.type` | yes | Simple script-based read, click and type (a numbered element list). The agent's normal tools go through `cdp` instead |
| `cdp` | yes | Sends any DevTools Protocol command to the tab or one of its frame sessions |
| `debug.release` | no | Detaches the debugger from one tab or all |
| `page.readBackground` | no | Opens a hidden tab for a watcher, reads text, closes it. Web pages only, and not attached to the debugger |
| `chat.ask` | no | Stores a question for the side panel and tries to open it |
| `notify` | no | Shows a notification |

## The debugger API

`cdp(tabId, method, params, sessionId)` is the single path for deep control. It calls `requireAllowed` first, then attaches with protocol version `1.3` if needed and enables `Runtime`, `Network`, `Log` and `Page`.

Chrome shows a "started debugging this browser" bar on any tab with the debugger attached. To keep that bar short:

- The core sends `debug.release` when a task ends (`agent-run.js`).
- A tab that has not been used for 14 seconds is detached by a timer started on each call.
- The bar cannot be hidden by the extension. `ext.info` returns `silentBar: false`, and the Setup page suggests starting Chrome with a flag.

Frames from other sites run in their own process and get their own debugger session. The extension forwards `Target.attachedToTarget`, and `chrome-wc.js` in the core keeps the session ids (see [Architecture](architecture.md)).

## The tab allow-list

The agent should not see the user's other tabs. `background.js` keeps a set of tab ids in `chrome.storage.session` under `allowedTabs`. Session storage is cleared when the browser session ends. A tab is added when:

- the agent opens it (`tabs.open`);
- the user sends a task and the tab they are looking at is a normal web page (`tabs.useActive`, called from `agent-run.js`);
- something calls `tabs.allow`.

Every method that reads or controls a tab, including `cdp`, throws `tab N is not allowed` if the id is not in the set. `tabs.list` is the exception: it returns every tab with its title and address and an `allowed` flag. The core filters on that flag (`ChromeBrowser.sync`), but the core itself does receive the list.

## Pairing

1. The core makes a random token the first time it starts (`~/.sqiril-copilot/token`).
2. The control panel page carries the token in a `<meta name="sqiril-token">` tag (and the port in `sqiril-port`), filled in by the core. The page is served only to a browser the core let in (see the security model).
3. **Automatic:** the content script `apps/extension/pair.js` runs on `http://127.0.0.1/*`. On a page whose `sqiril-port` matches its own port and whose token looks real, it sets `data-sqiril-extension="ready"` on `<html>`. If the extension has no token yet and the port is the default 17871, it saves `{ token, port }` to `chrome.storage.local` and sets `data-sqiril-paired="1"`. Otherwise it waits for the page's **Pair this Chrome** button (a `postMessage` of `{ type: "sqiril-pair" }` from the page itself), and on any other port it asks with `confirm()` first. The token is always read from the page's meta tag, never from the message. `background.js` also injects `pair.js` into open control panel tabs on install, because the setup guide is normally open before the extension is loaded.
4. **By hand:** in the side panel, `apps/panel/src/components/pairing.tsx` shows a field. Pressing Pair runs `chrome.storage.local.set({ token })`.
5. `background.js` sees the storage change (`token` or `port`) and reconnects. The side panel's own socket (`apps/panel/src/lib/core.ts`) does the same, using the stored port (default 17871).
6. The core checks the token and that the origin starts with `chrome-extension://`. Any extension origin passes the origin check, so the token is what identifies this one.

Limit of automatic pairing: a program that holds port 17871 before Sqiril starts could serve a look-alike page to an extension that was never paired. Sqiril itself could not start then (the port is taken), and the setup guide would not turn green.

## The side panel build

`vite.panel.config.ts` builds a second entry of the same React project:

- `root: "window"`, `base: "./"` (relative paths, because it loads from `chrome-extension://`)
- input `apps/panel/sidepanel.html`, which loads `src/sidepanel.tsx`
- output `apps/extension/panel/`, emptied on each build

`sidepanel.tsx` renders the chat (`ChatPanel`) or the pairing form. It reads the active tab address with `chrome.tabs`, asks the core for site knowledge about it (`nav:pack`), and shows a notice when the Chrome bridge is reconnecting.

The manifest points at it with `side_panel.default_path: "panel/sidepanel.html"`.

## Load it unpacked

You need Chrome 116 or newer with Developer mode on.

1. Build the UI: `npm run build` (or just `npm run build:panel`). The CLI refuses to continue if `apps/extension/panel/sidepanel.html` is missing.
2. Either:
   - Run `node packages/cli/bin/sqiril-copilot.js extension`. It deletes and recreates `~/.sqiril-copilot/extension` as a copy of `apps/extension/` and prints the path; or
   - choose the repository's `apps/extension/` folder directly. This is the easier route while developing.
3. In `chrome://extensions`, turn on Developer mode, press Load unpacked, and pick the folder.
4. Open the side panel from the toolbar icon, paste the pairing token, press Pair.

After changing `background.js`, `selection.js`, the manifest or a rebuilt panel, press the reload icon for the extension and reload open tabs (the Setup page says so too). Every normal start of the CLI recopies `apps/extension/` over `~/.sqiril-copilot/extension`.

> **Note:** `docs/decisions.md` records that Chrome 156 ignores the `--load-extension` flag, so loading by hand is the only route. Edge, Brave and other Chromium browsers are not covered by any test in this repository; the Setup page only recognises their names in the user agent.

## Health checks on the extension side

`packages/core/health.js` calls `ext.info` and warns if the loaded extension lacks any of `cdp`, `tabs.list`, `tabs.useActive`, `debug.release`, `ext.info`, or if Chrome is older than 116, or if `debugger`, `scripting`, `tabs`, `sidePanel` or `contextMenus` are missing. If you add a method the core depends on, add it to `NEEDED` in `health.js` so users with an old copy are told to reload.
