# Cleanup tasks (December 2026)

Found while reviewing the code after the permissions work. `docs/tasks.md` stays the product roadmap; this file is the cleanup list.
[x] done and checked, [ ] not done, with the reason.

## Done
- [x] Permission kinds defined in one place: `core/lib/permission-kinds.js`. `permissions.js`, `settings.js` and the `manage_permissions` tool text read it, so adding a kind is one edit.
- [x] Tests for the safety code: `npm test` (`test/permissions.test.mjs`, `test/action-guard.test.mjs`), 12 tests, run in a temporary data folder.
- [x] `docs/contributor/modules.md`, `security.md` and `contributing.md` list `permissions.js`, `permission-kinds.js`, `api-discovery.js` and the test command.
- [x] `docs/tasks.md`: sensitive-action approval and the prompt-injection guard marked done; unit tests marked partly done.

## Not done, and why
- [ ] **Commit.** Nothing is committed. Your earlier edits and the permissions work are mixed inside the same files (`tools.js`, `action-guard.js`, `agent.js`, `cli-agent.js`, `mcp-server.js`, `page-tools.js`), and I can't split a file by hunk here, so one commit is the honest option.
- [ ] **Split `core/lib/site-packs.js` (1,484 lines).** Its parts share private state (`rows()`, `read()`, the `reads`/`used` lists and the `changed` callback), so a split needs a shared-state module first, and the file has no tests to catch a slip. Do it after tests exist for it. The seams: shortcuts, flow choice (the bandit), file management.
- [ ] **Split `chat-panel.tsx` (886 lines) and `knowledge-panel.tsx` (768).** UI work I can't see: the build lock is held by your `vite build --watch`.
- [ ] **Group `core/lib/` (55 files) into folders.** It rewrites every import in the core and the docs for no change in behaviour. Worth doing as its own commit.
- [ ] **Lazy-load heavy core modules.** Measured: importing the whole core costs about 0.2 s and 75 MB, and embeddings already run in a worker, so there is little to gain.
- [ ] **Split the UI bundle by page.** Not measured; the build is locked. Measure first with `vite build` after the watcher is stopped.
- [ ] **Cache the permission read.** Not needed yet; settings are read from SQLite per check, which is cheap at the current rate.
- [ ] **Look at the new UI.** Approval buttons and the Permissions tab are only checked by typecheck and the logic tests.
- [ ] **Open items in `docs/tasks.md`** that need real hardware or a Google account: the Gmail test, reconnect after restart, Electron shell, installers.
