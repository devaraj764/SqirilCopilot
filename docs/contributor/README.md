# Contributor guide

For people who change Sqiril Copilot itself. If you want to test your own web app with it, read the [Developer guide](https://devaraj764.github.io/sqiril-copilot-site/developer/) instead. If you only want to use it, start with the [User guide](https://devaraj764.github.io/sqiril-copilot-site/user/) or [Getting started](https://devaraj764.github.io/sqiril-copilot-site/getting-started/).

This guide describes the code as it is today. Every claim names the file it comes from, so you can check it.

## Pages

| Page | What it covers |
|---|---|
| [Contributing](contributing.md) | Set up a checkout, scripts, conventions, how to add a tool, a connector guide or a migration |
| [Architecture](architecture.md) | The three parts and how they talk |
| [Module reference](modules.md) | Every file in `packages/core/` and `packages/core/lib/` with a one-line purpose |
| [Data and storage](data.md) | The SQLite database, the folders in `~/.sqiril-copilot`, file permissions |
| [Hybrid Brain internals](hybrid-brain-internals.md) | Embedding worker, chunking, vector tables, score fusion, the eval script |
| [The Chrome extension](extension.md) | Manifest, background worker, debugger use, pairing, loading it |
| [The control panel](window.md) | The React app in `apps/panel/`, its RPC client, theme and build |
| [Security model](security.md) | What the code protects, and what it does not |
| [Test runner internals](test-runner.md) | How `sqiril-copilot test` works |
| [Decisions](decisions.md) | Why the project is built this way |
| [Releasing](releasing.md) | What exists today for packaging and updates |

## The stack at a glance

| | |
|---|---|
| Core | Plain Node 24, ES modules, no web framework. HTTP and WebSocket with the `ws` package |
| Storage | SQLite through Node's built-in `node:sqlite` |
| Agent link | `@modelcontextprotocol/sdk` (Streamable HTTP, JSON mode) |
| Extension | Chrome Manifest V3, a service worker plus a side panel |
| UI | React 19, TypeScript, Tailwind CSS 4, shadcn components on Base UI, built with Vite |
| Accessibility checks in tests | `axe-core` |

These come from `package.json`. Releases are published on GitHub (see [Releasing](releasing.md)).

> **Note:** Some files in `packages/core/lib/` were copied from the older Sqiril Browser (an Electron app) and still carry comments or strings that mention it. The [architecture page](architecture.md) explains the shim that lets them run.
