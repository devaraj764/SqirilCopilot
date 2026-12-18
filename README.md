# Sqiril Copilot

**Your AI does the work, in the browser you already use.**

Sqiril Copilot is an AI assistant that works inside your own Chrome. You tell it what you want in a chat side panel, and it clicks, types and fills in forms in your signed-in tabs, remembers what matters, and **asks before it sends, buys or deletes anything**. Because it uses your real Chrome, your Google and other sign-ins already work. There is no separate browser and no API key to paste.

> **Beta.** This is `0.1.0-beta`. It works, but expect rough edges. Please report what you find.

## What it does

- **Does tasks on websites.** Opens, reads, clicks, types and fills in forms in the tabs it is allowed to use. You choose which tabs.
- **Remembers (the Brain).** Notes, facts and documents it can search later, optionally by meaning (Hybrid Brain).
- **Learns each site (site packs and flows).** Keeps what it learned about a site, and repeats steps you recorded once.
- **Works with your files.** Reads, edits and makes Word, Excel, PowerPoint, PDF and text files. It asks once whether to edit the original or make a copy, and the first version of an edited original is kept so you can undo. It can also convert Word, Markdown and text to Word, PDF, Markdown, text or a web page. With the [File tools](https://github.com/devaraj764/sqiril-file-tools) app it also manages files in the folders you choose and works with PDF pages, pictures, zip files, old `.doc` and any spreadsheet.
- **Uses services through their API** (connectors) instead of clicking through the website, where that is safer and faster.
- **Watches and reminds.** Page watchers and recurring tasks.
- **Keeps you in control.** Approvals before risky actions, a log of what it did, and everything stored on your computer.

It runs on a coding agent you already have signed in (Claude Code, Codex, Gemini CLI, Antigravity or OpenCode) and uses that app's own sign-in.

## Install

You need Chrome or Chromium and one of the coding agents above, signed in. Windows, macOS and Linux (64-bit) are supported. You do not need to install Node.js: the app carries its own.

Download the installer for your system from the [latest release](https://github.com/devaraj764/SqirilCopilot/releases/latest) and open it. The app starts in your system tray and opens the control panel on a short setup: Welcome, add the extension to Chrome (a button opens Chrome's extensions page, and the step turns green by itself when Chrome connects), choose the coding agent, done. It copies the Chrome extension to `~/.sqiril-copilot/extension`.

1. In the guide, press **Show the folder** to see the extension folder.
2. In Chrome open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and choose that folder.
3. Chrome connects by itself once the extension is loaded (the app registers a small native-messaging host, so no pairing is needed). If it does not, paste the pairing token shown in the control panel into the Sqiril icon's popup and press **Pair**.
4. Open the side panel and ask for something, for example "find the cheapest direct flight to Lisbon on the 14th".

Closing the window keeps Sqiril running in the tray, so reminders and watchers continue. Press **Ctrl+Shift+Space** from anywhere to bring the window up with the cursor in the message box. Use the tray icon to open the window, check for updates or quit. If the core ever crashes the app restarts it (its log is `~/.sqiril-copilot/core.log`). The pairing token is kept in your system keychain (macOS Keychain, Windows Credential Manager, or the Linux secret service); on a Linux session without one the app falls back to the token file. The app updates itself: it asks when a new version is out, installs it and restarts. If the extension changed, the control panel tells you to reload it in `chrome://extensions`.

> The installers are not code-signed yet, so macOS and Windows warn the first time you open them.

## Building and running from source

```sh
npm ci
npm run build        # the control panel and the extension's side panel
npm start            # the core and control panel, without the desktop shell (developer command line)
npm test
npm run app:build    # the desktop installer for this system (needs Rust and the Tauri system libraries)
```

`npm start` runs the same core as the desktop app. It also offers `sqiril-copilot start | stop | status | logs | autostart | extension | test`; run `node packages/cli/bin/sqiril-copilot.js --help`.

## Privacy and safety

- The core listens on `127.0.0.1` only, with a random pairing token and origin checks.
- Your data (Brain, files, settings) stays in `~/.sqiril-copilot`. Nothing is sent anywhere except to the coding agent you chose and the sites and services you ask it to use.
- It acts only on tabs it opened or tabs you pressed **Allow** on, and asks before sending, buying or deleting.
- Files it makes or edits live in its own folder, and edits to your originals keep the first version.

## How it is built

```
 Desktop app (Tauri, Rust)       window, tray, hotkey, keychain, notifications, updates, starts and restarts the core
        |
 Control panel  <--->  Core (local Node process)  <--->  Chrome + extension
 (React, served        agents, tools, Brain,              chat side panel and
  by the core)         flows, files, settings             the bridge to your tabs
```

- `apps/desktop/`: the Tauri shell (Rust) and the script that stages what the installer bundles, including a Node.js runtime.
- `apps/panel/`: the control panel UI (React, Vite, Tailwind). The same chat is built into the extension side panel.
- `apps/extension/`: the Chrome extension (Manifest V3).
- `packages/core/`: the headless Node core (agents, tools, Brain, files, WebSocket bridge).
- `packages/cli/`: the developer command line, which runs the core without the desktop shell.
- `docs/`: contributor documentation. `test/`: tests. `scripts/`: one-off maintenance scripts.
