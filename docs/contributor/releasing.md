# Releasing

Releases are published on GitHub. There is no package registry account, login or token involved: a workflow builds the release file and attaches it to a GitHub Release, and both the installers and the app's update check read that.

## How to release

1. Set `version` in `package.json` (for example `0.1.0-beta.2`) and commit.
2. Push a tag that matches it, with a leading `v`:
   ```sh
   git tag v0.1.0-beta.2
   git push origin main v0.1.0-beta.2
   ```
3. The `release` workflow (`.github/workflows/release.yml`) runs. It checks the tag equals `package.json`'s version, runs the typecheck and the tests, builds both UIs, packs `sqiril-copilot.tgz` (about 1 MB) and creates the Release with that file attached.

The release file always has the same name, so `https://github.com/devaraj764/SqirilCopilot/releases/latest/download/sqiril-copilot.tgz` always points at the newest release. Publish it as a normal release, not a pre-release: GitHub's "latest" link skips pre-releases.

## What is in the release file

`package.json` `files` is an allow-list: `bin`, `core`, `window/dist`, `extension` and `README.md`. The control panel and the extension's side panel are build output, made by the `prepack` step (`npm run build`) when the file is packed. Check what would ship with `npm pack --dry-run`.

Runtime dependencies are only `@modelcontextprotocol/sdk`, `axe-core`, `pdfjs-dist` and `ws`. They are downloaded at install time. React, Vite and Tailwind are build-time only.

## How people get it

- **Installers.** `scripts/install.sh` (macOS and Linux) and `scripts/install.ps1` (Windows) are served from the site as `install.sh` and `install.ps1`. They find Node.js 24 or newer, or download the official build into `~/.sqiril-copilot/node` (`%LOCALAPPDATA%\Sqiril\node` on Windows), install the release file, put `sqiril-copilot` on the PATH and start it. Setting `SQIRIL_SOURCE` installs from another address or a local `.tgz`; the installer tests use that.
- **Updates.** Running the installer again updates. The control panel's **Updates and data** page shows a **New** badge when a newer release exists.
- **The site.** After a release, set `content/version.json` in the site repository to the new version and push it, so the install page names it.

The installers are checked on Linux, macOS and Windows by `.github/workflows/installers.yml`.

## Versions

- `package.json` `version` is the product version. `bin/sqiril-copilot.js` prints it (`-v`).
- `extension/manifest.json` has its own `version`. It is not tied to the package version. Change it when the extension code changes, so copies can be told apart.
- `mcp-server.js` reports a hard-coded server version to MCP clients. Nothing updates it when the package version changes.

## How the user gets the extension

On every start, `syncExtension()` in `bin/sqiril-copilot.js` deletes `~/.sqiril-copilot/extension` and copies the installed `extension/` folder there, so Chrome loads a copy that does not move when the app is updated.

After an update the folder contents change but Chrome does not notice. The user has to reload the extension in `chrome://extensions`. The Setup page checks this: it warns when the loaded extension lacks methods the core needs (`NEEDED` in `core/health.js`).

## The update check

`core/lib/base/update.js`:

- `check()` asks `https://api.github.com/repos/devaraj764/SqirilCopilot/releases/latest` with a 10 second timeout, and reads the release's tag.
- HTTP 404 means no release yet: status `none`. Any other failure gives status `error`.
- Otherwise it compares versions (`compareVersions`, semver-like, a pre-release sorts below the same number without one). Newer gives `available`.
- It never installs. The state carries the command to show: the installer one-liner for the user's system. "A running program does not replace itself."
- It runs when the control panel's Updates and data page is open and when the user presses **Check now**.

## Still open

- A Chrome Web Store listing, or staying with Developer mode (see `docs/tasks.md`).
- Checking Load unpacked on Chrome for macOS and Windows.

## Related pages

- [Contributing](contributing.md) for the build scripts.
- [Data and storage](data.md) for what lives in `~/.sqiril-copilot`.
- [Getting started](https://devaraj764.github.io/sqiril-copilot-site/getting-started/) for the user's install path.
