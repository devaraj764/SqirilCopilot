# Decisions so far

| Decision | Why |
|---|---|
| Separate project, SqirilBrowser untouched | The Electron browser stays as it is for work that does not need Google sign-in |
| Chrome only | The DevTools and extension tooling is mature; Firefox would need a new adapter and gains nothing for Google sign-in |
| Real Chrome plus an extension, no embedded browser | Google refuses sign-in in embedded browsers (Electron). Real Chrome is not one |
| Core is a separate local process, no Electron imports | The window can close while automation continues; the window shell can be swapped later |
| Full UI in a Sqiril window, extension has chat only | Brain, site knowledge, recorder and flows need real screen space |
| Chat is moved over, not rewritten | Approvals, attachments and tool activity must behave exactly as in SqirilBrowser |
| Local WebSocket on 127.0.0.1 with token, origin and host checks | Simple; websites cannot connect. Native messaging is a possible later hardening |
| Extension acts only on tabs it opened or you allowed | The agent should not see your other tabs |

## Known limits

- Chrome 156 ignores `--load-extension`; install with Developer mode and Load unpacked.
- Extension APIs cannot drive Chrome's own UI, `chrome://` pages or native file dialogs.
- Chrome must be open for browser actions.
- Not yet tested with a real Google account.

## Not in this project (depends on SqirilBrowser's own tabs)

Tab strip and popovers over pages, health and sign-in bars, private tabs, page-capture overlays.

## Next

1. Confirm Gmail opens signed in through the extension.
2. Move the chat (approvals, attachments, tool activity) into the window and the side panel.
3. Move the agent runner, MCP tools, brain, flows and recorder into the core.
