# Sqiril Copilot

**Your AI does the work, in the browser you already use.**

Sqiril Copilot is an AI assistant that works inside your own Chrome. You tell it what you want in a chat side panel, and it clicks, types and fills in forms in your signed-in tabs, remembers what matters, and **asks before it sends, buys or deletes anything**. Because it uses your real Chrome, your Google and other sign-ins already work. There is no separate browser and no API key to paste.

> **Beta.** This is `0.2.0-beta`. It works, but expect rough edges. Please report what you find.

## What it does

- **Does tasks on websites.** Opens, reads, clicks, types and fills in forms in the tabs it is allowed to use. You choose which tabs.
- **Remembers (the Brain).** Notes, facts and documents it can search later, optionally by meaning (Hybrid Brain).
- **Learns each site (site packs and flows).** Keeps what it learned about a site, and repeats steps you recorded once.
- **Works with your files.** Reads, edits and makes Word, Excel, PowerPoint, PDF and text files. It asks once whether to edit the original or make a copy, and the first version of an edited original is kept so you can undo. It can also convert PDF, Word, Markdown and text to Word, PDF, Markdown, text or a web page.
- **Uses services through their API** (connectors) instead of clicking through the website, where that is safer and faster.
- **Watches and reminds.** Page watchers and recurring tasks.
- **Keeps you in control.** Approvals before risky actions, a log of what it did, and everything stored on your computer.

It runs on a coding agent you already have signed in (Claude Code, Codex, Gemini CLI, Antigravity or OpenCode) and uses that app's own sign-in.

## Install

You need Chrome or Chromium and one of the coding agents above, signed in. Windows, macOS and Linux (64-bit) are supported. You do not need to install Node.js: the installer adds its own copy if your computer has none.

macOS and Linux:

```sh
curl -fsSL https://devaraj764.github.io/sqiril-copilot-site/install.sh | sh
```

Windows (PowerShell):

```powershell
irm https://devaraj764.github.io/sqiril-copilot-site/install.ps1 | iex
```

It downloads the latest release from GitHub (about 1 MB), sets up the `sqiril-copilot` command and starts it.

The first start opens the control panel on a **Get started** guide and copies the Chrome extension to `~/.sqiril-copilot/extension`.

1. Run `sqiril-copilot extension`. It prints the extension folder.
2. In Chrome open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and choose that folder.
3. Click the Sqiril icon, paste the pairing token shown in the control panel, and press **Pair**.
4. Open the side panel and ask for something, for example "find the cheapest direct flight to Lisbon on the 14th".

## Commands

| Command | What it does |
|---|---|
| `sqiril-copilot start` | Runs it in the background |
| `sqiril-copilot stop` | Stops it |
| `sqiril-copilot status` | Running or not, the port, whether Chrome is connected |
| `sqiril-copilot restart` | Stops and starts it |
| `sqiril-copilot update` | Installs the newest version from GitHub and restarts it (`--force` reinstalls the same one) |
| `sqiril-copilot logs [-f]` | Its recent output, `-f` to follow |
| `sqiril-copilot autostart on\|off` | Start it whenever you log in |
| `sqiril-copilot extension` | Prints the extension folder |
| `sqiril-copilot` | Runs it in this terminal; Ctrl+C stops it |

To update, run `sqiril-copilot update`, then reload the extension in `chrome://extensions`. The control panel and the Chrome side panel also show a bar when a newer version is out. What changed in each version: https://devaraj764.github.io/sqiril-copilot-site/updates/

## Privacy and safety

- The core listens on `127.0.0.1` only, with a random pairing token and origin checks.
- Your data (Brain, files, settings) stays in `~/.sqiril-copilot`. Nothing is sent anywhere except to the coding agent you chose and the sites and services you ask it to use.
- It acts only on tabs it opened or tabs you pressed **Allow** on, and asks before sending, buying or deleting.
- Files it makes or edits live in its own folder, and edits to your originals keep the first version.

## How it is built

```
 Control panel  ──▶  Core (local Node process)  ◀──▶  Chrome + extension
 (React, served      agents, tools, Brain,             chat side panel and
  by the core)       flows, files, settings            the bridge to your tabs
```

- `core/`: the headless Node core (agents, tools, Brain, files, WebSocket bridge).
- `window/`: the control panel UI (React, Vite, Tailwind). The same chat is built into the extension side panel.
- `extension/`: the Chrome extension (Manifest V3).
- `bin/`: the `sqiril-copilot` command.
- `docs/contributor/`: architecture, modules, data, security model, testing and releasing.

## Develop

```sh
git clone https://github.com/devaraj764/SqirilCopilot.git
cd SqirilCopilot
npm install --legacy-peer-deps
npm run build      # control panel and extension panel
npm start          # the core on http://127.0.0.1:17871
npm test           # the test suite
npm run typecheck
```

`npm run dev` runs the two watchers and the core together. Chrome 156 ignores `--load-extension`, so load the `extension/` folder by hand with **Load unpacked**. See `docs/contributor/` for the details.

## Documentation

The user guide, install steps and troubleshooting are on the Sqiril Copilot site.

## Websites that forbid automation

X, LinkedIn, Reddit and many other sites write in their rules that bots and automation are not allowed, and they can limit or close accounts that break them. The Copilot shows a heads-up on those sites, reads the robots.txt and Terms of other sites once and warns you if they forbid bots (switch off in Settings), and keeps to the few actions you ask for. On social networks, use it to read and draft, and press Post yourself. Details: https://devaraj764.github.io/sqiril-copilot-site/user/site-rules/

## Contributing

The source is public so you can read it, run it and fork it under the MIT license. It is not open to outside contributions: pull requests, feature requests and discussions are not accepted, and may be closed without review. The one exception is problem reports: when something goes wrong, the control panel's "Report on GitHub" button opens a ready-made issue with personal details removed.

## Security

Found a security problem? Please use GitHub's private "Report a vulnerability" button on the Security tab instead of posting it in public.

## License

UNLICENSED for now. All rights reserved.
