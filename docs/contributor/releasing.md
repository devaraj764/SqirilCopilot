# Releasing

> **Warning:** The package is not published yet. There is no release script and no CI pipeline in the repository (there is no `.github` folder). This page describes what exists today and marks anything beyond that as a suggestion.

## What a release would contain

Everything comes from `package.json`:

| Field | Value |
|---|---|
| `name` | `sqiril-copilot` |
| `version` | `0.1.0` |
| `bin` | `sqiril-copilot` points to `bin/sqiril-copilot.js` |
| `engines` | `node >=24` |
| `license` | `UNLICENSED` |
| `files` | `bin`, `core`, `window/dist`, `extension`, `README.md` |

`files` is an allow-list: only those paths go into the tarball. `bin/sqiril-test.mjs`, the core, the built control panel, the extension (with its built `panel/` folder) and the README are in. `docs/`, `scripts/` and the React source in `window/src` are not.

`window/dist/` and `extension/panel/` are build output and are in `.gitignore`. A `files` entry is not removed by `.gitignore` under npm's rules, so a build that exists at pack time is shipped. Check what would ship with `npm pack --dry-run` (not run while writing this page).

Runtime dependencies are only `@modelcontextprotocol/sdk`, `axe-core` and `ws`. React, Vite, Tailwind and the other UI packages are `devDependencies`: they are used at build time only.

## The prepack step

`"prepack": "npm run build"`. npm runs it before `npm pack` and `npm publish`, and `npm run build` runs `vite build` (control panel into `window/dist`) and `vite build --config vite.panel.config.ts` (side panel into `extension/panel`). So a pack always builds first, and fails if the build fails. This needs the dev dependencies installed in the checkout.

## Versions

- `package.json` `version` is the product version. `bin/sqiril-copilot.js` prints it (`-v`) and `core/lib/base/update.js` compares it with npm's.
- `extension/manifest.json` has its own `version` (0.0.1 now). It is not tied to the package version. The Setup page shows it (`ext.info`).
- `mcp-server.js` reports a hard-coded server version `0.1.0` to MCP clients. Nothing updates it when the package version changes.

When you bump the version, change `package.json` and decide whether the manifest version should change too (it should when the extension code changes, so you can tell copies apart).

## How the user gets the extension

The plan in `README.md`: `npm install -g @sqiril/copilot@beta` (or `npx @sqiril/copilot@beta`), then `sqiril-copilot`.

On every start, `syncExtension()` in `bin/sqiril-copilot.js` deletes `~/.sqiril-copilot/extension` and copies the package's `extension/` folder there. The reason in the code: the package folder changes on upgrade and under `npx`, so Chrome must load a copy that stays put. `sqiril-copilot extension` does the copy and prints the path. The user loads that folder once (Developer mode, Load unpacked).

After an upgrade the folder contents change but Chrome does not notice. The user has to reload the extension in `chrome://extensions`. The Setup page checks this: it warns when the loaded extension lacks methods the core needs (`NEEDED` in `core/health.js`). `docs/tasks.md` lists an automatic extension update path as not done.

## The update check

`core/lib/base/update.js`:

- `check()` asks `https://registry.npmjs.org/@sqiril%2Fcopilot/<tag>` (the package name from `package.json`) with a 10 second timeout.
- HTTP 404 gives status `none` (not published, or no such package). Any other failure gives status `error`.
- Otherwise it compares versions (`compareVersions`, semver-like, a pre-release sorts below the same number without one). Newer gives `available`.
- It never installs. The state carries the command to show: `npm install -g @sqiril/copilot@beta (a beta build follows the beta tag, a normal build the latest tag)`. "A running program does not replace itself."
- It runs only when the user presses the check button on the control panel's Updates and data page. Nothing calls it on a timer. The setting `autoUpdate` exists in `settings.js`, but no code in `core/` or `window/src` reads it.

Because the package is not published, the check returns `none` today.

## Publishing: what is missing

Not done and not scripted:

- An npm account login on the machine that publishes (`npm login`). The repository has no `publishConfig` and no token handling.
- Confirming the name `sqiril-copilot` is free on npm. This was not checked.
- A decision about licence: `package.json` says `UNLICENSED`.
- Installers per operating system, and a Chrome Web Store listing (or staying with Developer mode): section 4 of `docs/tasks.md` lists both as open decisions.
- Checking Load unpacked on Chrome for macOS and Windows. Only Linux Chrome 156 has been seen.

A suggested manual routine, which is not an existing process:

1. Update `version` in `package.json` (and the manifest if the extension changed).
2. `npm install --legacy-peer-deps`, then `npm run typecheck`.
3. `npm pack --dry-run` and read the file list. Then `npm pack` and try the tarball on a clean machine or folder: `npm install -g ./sqiril-copilot-<version>.tgz`, run `sqiril-copilot`, load the extension, pair, run a task.
4. `npm login`, then `npm publish`.

Tarballs (`*.tgz`) are in `.gitignore`.

## Related pages

- [Contributing](contributing.md) for the build scripts.
- [Data and storage](data.md) for what lives in `~/.sqiril-copilot`.
- [Getting started](https://devaraj764.github.io/sqiril-copilot-site/getting-started/) for the user's install path.
