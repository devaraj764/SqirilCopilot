# Releasing

Releases are published on GitHub by one workflow, `.github/workflows/desktop.yml`. There is no package registry account involved. The desktop app, its signed update files and the app's own update check all read the same GitHub Release.

## How to release

1. Set the same version in three places and commit: `package.json`, `apps/desktop/src-tauri/tauri.conf.json` and `apps/desktop/src-tauri/Cargo.toml` (for example `0.1.0-beta.5`).
2. If anything in `apps/extension/` changed, raise `apps/extension/manifest.json` `version` too (see Versions below).
2b. Add `docs/releases/<version>.json` with the release's notes (see `docs/releases/README.md`), in the same commit as the version bump. When the release is public, the workflow lists it on the site's Updates page with them.
3. Push a tag that matches, with a leading `v`:
   ```sh
   git tag v0.1.0-beta.4
   git push origin main v0.1.0-beta.4
   ```
4. The workflow checks the tag against the three versions, runs the typecheck and the tests, then builds on Linux, macOS (Apple silicon and Intel) and Windows. It attaches the installers and `latest.json` (the update manifest) to a Release.

Publish it as a normal release, never a pre-release, even for a `-beta` version. GitHub's "latest" release skips pre-releases, and both the updater (`.../releases/latest/download/latest.json`) and `packages/core/lib/base/update.js` read "latest". The workflow sets `prerelease: false`.

## One-time setup

The updater only accepts files signed with the key whose public half is in `tauri.conf.json` (`plugins.updater.pubkey`). The private key is a repository secret named `TAURI_SIGNING_PRIVATE_KEY`. Losing it means installed apps can no longer update; they would need a fresh install. Installers are not code-signed yet, so macOS and Windows show a warning on first open.

## What is in the app

`apps/desktop/scripts/stage.mjs` (run by `npm run app:stage`, before `tauri build`) builds both UIs and copies `packages/cli`, `packages/core`, `apps/extension`, `apps/panel/dist` and a production-only `node_modules` into `apps/desktop/src-tauri/stage/`, with the same layout as the repository. It builds the native-messaging host and downloads the Node.js 24 runtime for the build machine into `src-tauri/binaries/sqiril-node-<target>`, which Tauri bundles as a sidecar (installed as `sqiril-node`, never `node`, so it cannot collide with the system's nodejs package). Nothing needs to be installed on the user's computer.

Runtime dependencies are only `@modelcontextprotocol/sdk`, `axe-core` and `ws`. React, Vite and Tailwind are build-time only.

## How people get it and update it

- **Install:** download the installer for their system from the GitHub Release.
- **Update:** the app checks at start and from the tray menu (**Check for updates**), asks, then downloads, verifies the signature, stops the core, installs and restarts. This is Rust (`apps/desktop/src-tauri/src/main.rs`).
- **Developers:** `npm start` runs the same core without the desktop shell (`packages/cli`).

## Versions

- `package.json` `version` is the product version. `packages/cli/bin/sqiril-copilot.js` prints it (`-v`).
- `apps/extension/manifest.json` has its own `version`, not tied to the product version. **Raise it whenever anything in `apps/extension/` changes.** The core compares it with the version Chrome has loaded (`packages/core/lib/base/ext-version.js`) and the control panel then asks the user to reload the extension. `PROTOCOL` in `background.js` and `MIN_PROTOCOL` / `MAX_PROTOCOL` in `ext-version.js` say what a core and an extension need from each other.
- `mcp-server.js` reports a hard-coded server version to MCP clients. Nothing updates it when the package version changes.

## How the user gets the extension

On every start, `syncExtension()` in `packages/cli/bin/sqiril-copilot.js` deletes `~/.sqiril-copilot/extension` and copies the app's `apps/extension/` folder there, so Chrome loads a copy that does not move when the app is updated. Chrome does not notice a changed folder: the user reloads the extension in `chrome://extensions`, and the control panel tells them when to.

## The update check

`packages/core/lib/base/update.js`:

- `check()` asks `https://api.github.com/repos/devaraj764/SqirilCopilot/releases/latest` with a 10 second timeout, and reads the release's tag. 404 means no release yet (`none`); any other failure is `error`.
- It compares versions (`compareVersions`; a pre-release sorts below the same number without one). Newer gives `available`.
- It never installs. In the desktop app the control panel hides its own update bar and points at the tray item; in a browser it links to the release page.

## Still open

- A Chrome Web Store listing, or staying with Developer mode (see `docs/tasks.md`).
- Code-signing certificates for macOS and Windows.
- Checking Load unpacked on Chrome for macOS and Windows.

## Related pages

- [Contributing](contributing.md) for the build scripts.
- [Data and storage](data.md) for what lives in `~/.sqiril-copilot`.
