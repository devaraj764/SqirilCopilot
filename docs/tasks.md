# Tasks to make Sqiril Copilot work

Legend: [x] done and tested, [~] built but not fully tested, [ ] not started.

## 0. Prove the core idea (do first)
- [x] Core process with local WebSocket, token, origin and host checks
- [x] Chrome extension: tabs list/open/navigate, page read/click/type, allowed-tabs rule
- [x] Pairing from the side panel, with a reason shown when it fails
- [x] Control panel connects and shows extension status
- [ ] **Open Gmail through the extension with a real Google account and read it** (decides whether this route works)
- [ ] Reload test: close Chrome, reopen, confirm the extension reconnects without re-pairing
- [ ] Core stopped and restarted: extension reconnects on its own (30 s alarm)

## 1. Window (the real Sqiril look)
- [ ] Project setup: React, TypeScript, Tailwind v4, shadcn, same theme as SqirilBrowser
- [ ] Window shell (Electron first, kept thin so it can be swapped) that loads the UI from the core
- [ ] Replace `window.sqiril` IPC with a client over the core WebSocket
- [ ] Move over: chat screen, settings, activity, approvals
- [ ] Move over: brain, site knowledge, recorder, flows screens
- [ ] Window can close while the core keeps running; tray icon to reopen

## 2. Chat that does real work
- [ ] Move the agent runner (claude, codex, agy, opencode CLIs) into the core
- [ ] Move the MCP tool server into the core
- [ ] Page tools (snapshot, click, type, navigate, tabs) run on the extension instead of Electron tabs
- [ ] Chat history, sessions and attachments stored by the core
- [ ] Approvals: one pending approval shows in the window and the side panel, and closes in both when answered
- [ ] Attachments: window keeps native file dialogs; side panel uploads bytes (no real file path in a web page)
- [ ] System tools (files, terminal, apps) stay in the core, never in Chrome

## 2b. Extension
- [ ] Side panel chat view using the same chat component as the window
- [ ] Reconnect with backoff and a visible state ("core not running", "wrong token")
- [ ] Frames and iframes, file inputs and downloads
- [ ] Deeper actions through the debugger API, with the banner explained to the user
- [ ] Tab permissions UI: allow a tab, allow a site, revoke
- [ ] Stable extension ID (set a key in the manifest) so native messaging can use it later

## 3. Safety
- [ ] Approval before sensitive actions (send, post, delete, pay), same rules as SqirilBrowser
- [ ] Separate Chrome profile option for the agent, so main sessions are out of reach
- [ ] Action log (what the agent did, on which tab, when)
- [ ] Prompt-injection guard: page text is data, never instructions
- [ ] Pairing token rotation, and a "revoke extension" button
- [ ] Decide on native messaging as a stronger link than localhost

## 4. Install and distribution
- [ ] Installer per OS for the core and window (Linux, macOS, Windows)
- [ ] Short in-app guide for Developer mode and Load unpacked, with screenshots
- [ ] Extension update path: core refreshes the folder, extension reloads itself
- [ ] Check Load unpacked on current Chrome for Mac and Windows (only Linux Chrome 156 seen)
- [ ] Decide on a Chrome Web Store listing later, or stay with Developer mode

## 5. Quality
- [ ] Unit tests for core routing and token checks (a scratch version exists outside the repo)
- [ ] End-to-end test: Chrome, extension, core, local test page (a scratch version exists outside the repo)
- [ ] Memory measurement: core idle, window open, window closed
- [ ] Docs: user guide, contributor guide, security notes

## 6. Open questions
- Does Google accept the session, with no extra checks, when the agent acts in your real Chrome? (task 0)
- Electron or Tauri for the window, after measuring idle memory
- Which SqirilBrowser features that depend on its own tabs (private tabs, tracker bar, health bar) get a Chrome equivalent, and which are dropped
