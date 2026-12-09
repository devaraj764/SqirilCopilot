# Sqiril Copilot

## Install (npm)

```sh
npm install -g sqiril-copilot   # or: npx sqiril-copilot
sqiril-copilot
```

Starts the core and opens the control panel on an install guide (first run). The Chrome extension is copied to `~/.sqiril-copilot/extension`; load that folder from `chrome://extensions` (Developer mode → Load unpacked). `sqiril-copilot extension` prints the path. Needs Node 24+.


**Motto: Your AI does the work, in the browser you already use.**

Sibling of SqirilBrowser. No built-in browser: it drives your real Chrome, where your Google sign-ins already work.

```
 Window (full UI)  ──▶  Core (local process)  ◀──▶  Chrome/Chromium + extension
                        agents, tools, brain,        chat side panel + bridge
                        flows, recorder, settings
```

- **core/**: headless Node. No Electron imports. Local WebSocket on 127.0.0.1 with a pairing token and origin check.
- **window/**: the full UI (brain, site packs, recorder, flows, settings, chat). Thin shell, swappable.
- **extension/**: chat view in a side panel plus a background bridge that acts on allowed tabs.
- **docs/**: decisions and tasks (`docs/tasks.md`), and the contributor guide (`docs/contributor/`: architecture, modules, data, security model, releasing).

Requirements agreed so far
- The chat behaves exactly as in SqirilBrowser (approvals, attachments, tool activity): moved over, not rewritten.
- Chrome only. Google sign-in happens in the user's real Chrome.
- Low memory: the window can close while the core keeps running.

Status: working prototype. The core runs SqirilBrowser's agent runner, tool server, approvals and Brain storage (copied into `core/lib/`), and the page tools drive real Chrome through the extension. The window (`window/`, React + shadcn) has the chat screen. SqirilBrowser is untouched.

## Try it locally (prototype)

1. `npm install --legacy-peer-deps`, `npm run build`, then `npm start`. The core listens on `http://127.0.0.1:17871` only.
2. Open `http://127.0.0.1:17871/` in Chrome: this is the control panel. It shows a pairing token.
3. In Chrome open `chrome://extensions`, turn on Developer mode, click **Load unpacked** and choose the `extension/` folder.
4. Click the Sqiril icon, paste the token, press **Pair**. The control panel shows "connected".
5. In the control panel press **Open in Chrome** (default URL is Gmail). The tab opens in your real Chrome with your Google session; **Read** shows the page text and numbered elements.

What works: tabs list/open/navigate, page read, click, type. The extension only acts on tabs it opened or tabs you pressed **Allow** on.
Security: loopback only, random token (`~/.sqiril-copilot/token`), origin and host checks.

Tested: core security and round trip, and a full run against a local page in Chrome 156 (open, read, type, click, blocked tab). Not tested: a real Google account.
Note: Chrome 156 ignores `--load-extension`, so install by hand with Load unpacked.
