# Cleanup tasks (December 2026)

Found while reviewing the code after the permissions work. `docs/tasks.md` stays the product roadmap; this file is the cleanup list.
[x] done and checked, [ ] not done, with the reason.

## Done
- [x] Permission kinds defined in one place: `packages/core/lib/safety/permission-kinds.js`. `permissions.js`, `settings.js` and the `manage_permissions` tool text read it, so adding a kind is one edit.
- [x] Tests for the safety code: `npm test` (`test/permissions.test.mjs`, `test/action-guard.test.mjs`), run in a temporary data folder.
- [x] `docs/contributor/modules.md`, `security.md` and `contributing.md` list `permissions.js`, `permission-kinds.js`, `api-discovery.js` and the test command.
- [x] `docs/tasks.md`: sensitive-action approval and the prompt-injection guard marked done; unit tests marked partly done.

- [x] Committed (the permissions work, together with the earlier edits that were mixed into the same files).
- [x] `packages/core/lib/` grouped into `base/`, `agent/`, `safety/`, `browser/`, `brain/`, `sites/`, `testing/`. Every import was rewritten by script and checked (no unresolved import or undefined name in `packages/core/`, `bin/`, `scripts/`, `test/`; every module loads). The three path lookups that depend on depth (`update.js`, `service.js`, connector guides) were fixed by hand. Docs updated.
- [x] `site-packs.js` 1,484 -> 1,330 lines: folder keys, OS and URL-pattern helpers, the flow-choice random draws and the shortcut rules moved to `site-shared.js`, `site-os.js`, `site-bandit.js`, `site-shortcuts.js`. Its exports are unchanged. 7 new tests cover them (19 in all).
- [x] Lazy-loading core modules: measured and dropped (whole core loads in about 0.2 s and 75 MB; embeddings already run in a worker).
- [x] Permission read cache: not needed at this rate; dropped.

## Not done, and why
- [ ] **Rest of `site-packs.js` (1,330 lines).** What is left shares private state (`rows()`, `read()`, the `reads`/`used` lists, the `changed` callback) and depends on each other (flows, tips, learning, file management). Splitting it further needs a shared-state module, and the tests only cover the pure parts so far.
- [ ] **Look at the UI.** The approval buttons, the Permissions tab, the split chat and knowledge panels and the lazy-loaded pages are checked by typecheck and a successful build only. Open each page once.
- [x] **Side-panel bundle size** measured: one 669 KB script (about 100 KB of CSS) in `apps/extension/panel/`. It loads from the extension itself, not over the network, so size only affects parse time. It holds the chat only; if it needs trimming, check which libraries `chat-panel` pulls in first.
- [ ] **Open items in `docs/tasks.md`** that need real hardware or a Google account: the Gmail test, reconnect after restart, Electron shell, installers.

## UI status (apps/panel/)
- [x] `chat-panel.tsx` 886 -> 578 lines; its parts are in `apps/panel/src/components/chat/` (types, rich, approval-card, work, reply, pickers). No behaviour change.
- [x] `knowledge-panel.tsx` 768 -> 307 lines; its parts are in `apps/panel/src/components/knowledge/` (shared, relations, cards, entity-view, tasks).
- [x] Pages are lazy-loaded in `apps/panel/src/App.tsx` (React.lazy + Suspense, one chunk per page; the overview stays in the main bundle). Main JS bundle 879,715 -> 315,640 bytes (measured from the `vite build --watch` output). Typecheck passes.
- [ ] Not looked at in a browser: the split is checked by typecheck and a successful build only. Open each page once to confirm nothing is blank while its chunk loads.
