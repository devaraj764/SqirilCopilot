# Sqiril Copilot

Sibling of SqirilBrowser. No built-in browser.

```
 Window (full UI)  ──▶  Core (local process)  ◀──▶  Chrome/Chromium + extension
                        agents, tools, brain,        chat side panel + bridge
                        flows, recorder, settings
```

- **core/**: headless Node. No Electron imports. Local WebSocket on 127.0.0.1 with a pairing token and origin check.
- **window/**: the full UI (brain, site knowledge, recorder, flows, settings, chat). Thin shell, swappable.
- **extension/**: chat view in a side panel plus a background bridge that acts on allowed tabs.
- **docs/**: plan and decisions.

Requirements agreed so far
- The chat behaves exactly as in SqirilBrowser (approvals, attachments, tool activity): moved over, not rewritten.
- Chrome only. Google sign-in happens in the user's real Chrome.
- Low memory: the window can close while the core keeps running.

Status: empty scaffold. SqirilBrowser is untouched.
