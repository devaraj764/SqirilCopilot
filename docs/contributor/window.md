# The control panel

The "window" is a React app in `apps/panel/`. It is built into two outputs:

- the **control panel**, a web page the core serves at `http://127.0.0.1:17871/` (Brain, site packs, connectors, settings, setup and more);
- the **side panel chat** inside the extension (see [The Chrome extension](extension.md)).

The control panel has no chat. Chat lives only in Chrome's side panel (`App.tsx` says so in its comments and in the sidebar footer).

## Stack

From `package.json`, `vite.config.ts`, `components.json` and `tsconfig.json`:

- React 19, TypeScript 7, Vite 8 with `@vitejs/plugin-react` and `@tailwindcss/vite`.
- Tailwind CSS 4, with CSS variables for the theme (`cssVariables: true`).
- shadcn components, style `base-mira`, built on `@base-ui/react`, with `lucide-react` icons, `class-variance-authority` and `tw-animate-css`.
- Fonts: Geist and Geist Mono, from `@fontsource-variable`, bundled (no font CDN).
- Chat text is rendered with `react-markdown` and `remark-gfm`.
- Path alias `@/` points to `apps/panel/src/`.

## Layout of `apps/panel/`

| Path | What it is |
|---|---|
| `apps/panel/index.html` | Entry of the control panel. Has `<meta name="sqiril-token" content="__TOKEN__">` and `<meta name="sqiril-port" content="__PORT__">`. The core replaces both when it serves the page |
| `apps/panel/sidepanel.html` | Entry of the side panel build |
| `apps/panel/panel.html` | A plain prototype panel. `server.js` serves it only when `apps/panel/dist/index.html` does not exist |
| `apps/panel/src/main.tsx` | Mounts `App` inside `ThemeProvider` |
| `apps/panel/src/sidepanel.tsx` | Mounts the side panel: `ChatPanel`, or `Pairing` when there is no connection |
| `apps/panel/src/App.tsx` | The control panel shell: sidebar, page list, routing |
| `apps/panel/src/index.css` | Tailwind import, theme tokens, a few global rules |
| `apps/panel/src/env.d.ts` | Types for `window.sqiril` and the data shapes the core returns |
| `apps/panel/src/lib/` | The RPC client and helpers (below) |
| `apps/panel/src/components/` | One file per page or large feature |
| `apps/panel/src/components/ui/` | shadcn primitives: badge, button, card, context-menu, dialog, dropdown-menu, input, label, progress, scroll-area, select, separator, skeleton, switch, tabs, textarea, tooltip |

## Pages and their components

`App.tsx` defines the page list in `GROUPS`. The address is a real path (`/packs/github.com`, `/setup`); `lib/route.ts` reads it (`segs()`, `param()`, `navigate()`, `setTabParam()`), and the core serves the app for any path that is not `/assets/`.

| Page (path) | Component | Notes |
|---|---|---|
| Overview (`/`) | `overview.tsx` | Start page with links to the others |
| Activity (tab of `/health`) | `activity-page.tsx` (`ActivityView`) | What the copilot did |
| Brain (`/brain`) | `knowledge-panel.tsx`, `knowledge/lists.tsx` | Memory graph and archive. Built to stay fast when it is large: the tab numbers come from `brain:counts`, each tab reads its own list a page at a time (`brain` pages are `kb:page`, `kb:sites`, `mem:entitiesPage`, `mem:relationsPage`, `mem:keywordsPage`, at most 200 rows each) through `usePaged` in `lib/paged.tsx`, the next page loads as you scroll, and a tiny `brain:rev` poll every 4 s (paused while the window is hidden) is the only thing that reloads. Sites are grouped in SQL, and a site's items load when its card is opened. It opens on the graph alone, and a view menu in the header reaches the lists (Facts is the detailed one), and next to the search box a Sort menu orders the open list (`SORTS` in `knowledge/lists.tsx`; the core accepts only those names). The choice is kept per tab in `localStorage` (`sqiril-brain-sort`). A Filter box beside it narrows the open list: the text goes to the core (`q` on each page call, matched as plain lower-case text, at most 100 characters), so it searches the whole list and not only the rows loaded; it clears when you change tab. The big search box above still searches everything. |

Three pages are tabs inside another page, so the menu stays short. They keep their own address: Memory (`/memory`) is a tab of Brain, and Usage (`/usage`) and Updates and data (`/updates`) are tabs of Settings. `App.tsx` lists them in `TABS` and `PARENT`; the menu highlights the parent.

| Site packs (`/packs`) | `site-packs-page.tsx` | Site knowledge, with `pack-icon.tsx` |
| Connectors (`/connectors`) | `connectors-page.tsx` | Connect services by API key |
| Web testing (`/webtest`) | `web-testing-page.tsx` | Local web projects and their tests |
| Files (`/files`, `/files/my/<id>`, `/files/chat/<chat>/<id>`) | `file-page.tsx`, `my-files-page.tsx` | the list (`MyFilesSection`, `RecentFiles`) and one file on its own page; the chat opens files with `openApp("files/chat/<chat>/<id>")` |
| Setup (`/setup`, not in the menu) | `onboarding.tsx` (`Onboarding`) | Full-screen first-run wizard: a rail of steps on the left (the five Chrome clicks are sub-steps) and one card on the right with a single Back and Next. Pages: Welcome, Chrome (a one-step-at-a-time click guide with a drawing of each thing to click: `service:openChrome` starts Chrome, `service:showExtension` opens the folder; moves on when `core.extension` turns true), coding agent, Ready (start at login in the desktop app). Shown once: `App.tsx` checks the `onboarded` setting 1.5 s after the core connects, and skips it if Chrome is already connected |
| Health & activity (`/health`) | `setup-page.tsx` (`HealthPage`, with an Activity tab) | Health checks from `packages/core/health.js`, refreshed every 15 s |
| Use Sqiril from your coding agent (`/mcp`) | `AgentsTab` from `setup-page.tsx` | Copy-paste commands so outside coding agents can use Sqiril. No sidebar entry: a button beside "Which coding agent?" on Models & agents opens it. Uses `connect-agents.tsx` |
| MCP servers (`/mcpservers`) | `McpServersPage` from `mcp-servers-section.tsx` | MCP servers Sqiril itself uses: remote or local programs, tool switches, import from Claude Code / Desktop |
| Updates and data (`/updates`) | `maintenance-panel.tsx` | Update check, export and import, `problem-reports.tsx` |
| Usage (`/usage`) | `usage-panel.tsx` | Tokens and estimated cost |
| Models & agents (`/ai`) | `settings-panel.tsx` (`section="ai"`) | Agent choice and models, `install-agent.tsx` |
| Settings (`/settings`) | `settings-panel.tsx` (`section="general"`) | What it does on web pages |
| Memory (`/memory`) | `memory-page.tsx` | What it may learn and save, tidy up, delete all, `hybrid-brain.tsx` |
| Reminders & watchers (`/reminders`) | `reminders-page.tsx` | Scheduled tasks and page watchers (`Scheduled` from `knowledge/tasks.tsx`) |

Other components: `chat/control-bar.tsx` (the controlled-tabs strip with Pause, Take over and Resume, above the chat box), `chat-panel.tsx` (the chat, used by the side panel only), `pairing.tsx`, `page-shell.tsx` (the title, icon and help line each page uses), `logo.tsx`, `theme-provider.tsx`.

## The RPC client

`apps/panel/src/lib/core.ts` is one WebSocket client, exported as `core`.

- `core.rpc(channel, args, wantReply)`: the main call. With a reply it returns a promise matched by `id`; without one it is fire and forget.
- `core.push(channel, callback)`: subscribe to events the core pushes. Returns an unsubscribe function.
- `core.call(method, params)`: send a `cmd` that the core forwards to the extension.
- `core.send(msg)` and `core.on(listener)`: raw messages and every other message, including `status`.
- Messages sent before the socket opens wait in an outbox of at most 200.
- It reconnects 1.5 seconds after a close. Close code 4001 sets `problem` to "The pairing token does not match".

In the control panel the token and port come from the `<meta>` tags. In the extension the token comes from `chrome.storage.local` and the port is fixed at 17871.

`apps/panel/src/lib/sqiril.ts` builds on it and defines `window.sqiril`, the object every screen uses (`window.sqiril.kbPage()`, `window.sqiril.updateCheck()`, ...). Each method is one `invoke('channel', ...)` or `send('channel', ...)`.

> **Warning:** `sqiril.ts` is generated and its first line says not to edit it. `scripts/gen-sqiril-client.mjs` rebuilds it from the old Sqiril Browser's preload file at `../SqirilBrowser/src/preload/index.js`, which is not in this repository. Without that checkout you cannot regenerate it. The hand-written overrides (browser file picker, opening pages, chat questions from the extension) live inside the generator's template, not in `sqiril.ts`. To add an RPC call in practice, add a handler in `packages/core/rpc.js` and a typed entry in `env.d.ts`, and either extend the generator template or, if you cannot regenerate, call `core.rpc("your:channel", [args], true)` from your component.

## Adding a page

1. Write the component in `apps/panel/src/components/`, wrapped in `PageShell`.
2. In `App.tsx`: add the id to the `Page` type, add an item in `GROUPS` (label and icon from `lucide-react`), and render it in `<main>`.
3. Add any handler it needs in `packages/core/rpc.js`. It returns plain JSON.
4. Run `npm run build:window` and open the panel from `sqiril-copilot`.

## Theme tokens

`apps/panel/src/index.css` has the tokens. Colors are in `oklch()`.

- `:root` defines the light theme; `.dark` overrides for dark. The dark variant is `@custom-variant dark (&:is(.dark *))`.
- `@theme inline` maps each CSS variable to a Tailwind color name, so `bg-primary` uses `--primary`.
- Tokens: `--background`, `--foreground`, `--card`, `--popover`, `--primary`, `--secondary`, `--muted`, `--accent`, `--destructive`, `--border`, `--input`, `--ring`, `--chart-1` to `--chart-5`, and `--sidebar-*` for the sidebar, each with a `-foreground` pair where it makes sense.
- The brand color is the orange `--primary`: `oklch(0.66 0.2 42)` in light and `oklch(0.7 0.19 45)` in dark. `--ring` is also orange.
- `--radius` is `0.875rem`; the `--radius-sm` to `--radius-4xl` scale is derived from it.
- Fonts: `--font-sans` is Geist Variable, `--font-mono` is Geist Mono Variable.
- Helpers further down: the `.aurora` class (a soft background used on `<main>`) and a base rule that shows a pointer cursor on clickable elements, because Tailwind 4 resets it.

`theme-provider.tsx` keeps the choice (`dark`, `light` or `system`) in `localStorage` under the key `theme`, applies the class to the root element, follows the operating system in `system` mode, and syncs between tabs with the `storage` event.

To change a color, edit it in both `:root` and `.dark`. Do not hard-code colors in components; use the Tailwind names.

## Building and running

Scripts in `package.json`:

| Script | What it runs |
|---|---|
| `npm run build:window` | `vite build`: `apps/panel/` to `apps/panel/dist` |
| `npm run build:panel` | `vite build --config vite.panel.config.ts`: the side panel to `apps/extension/panel` |
| `npm run build` | both of the above |
| `npm run dev:window` | `vite build --watch` (rebuilds on change; not a dev server with hot reload) |
| `npm run dev:panel` | the same for the side panel |
| `npm run dev` | runs both watchers and `node packages/cli/bin/sqiril-copilot.js` together; `kill 0` on exit |
| `npm run typecheck` | `tsc --noEmit`. `tsconfig.json` includes only `apps/panel/src` |

Because the core serves `apps/panel/dist`, you reload the browser tab after a rebuild; the core does not need a restart for UI changes. A rebuilt side panel needs the extension to be reloaded in Chrome.

`apps/panel/dist/` and `apps/extension/panel/` are in `.gitignore`.
