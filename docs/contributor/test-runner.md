# Test runner internals

`sqiril-copilot test` runs UI tests with no AI, in the user's real Chrome. This page is about how it works. To write tests, read the [Developer guide](https://devaraj764.github.io/sqiril-copilot-site/developer/) and [Site file](https://devaraj764.github.io/sqiril-copilot-site/developer/site-file/).

## The pieces

| File | Role |
|---|---|
| `packages/cli/bin/sqiril-copilot.js` | When the first argument is `test`, rewrites `process.argv` and imports `packages/cli/bin/sqiril-test.mjs`. It starts no core |
| `packages/cli/bin/sqiril-test.mjs` | The command-line runner. Reads test files, calls the core, prints results, writes reports, publishes |
| `packages/core/lib/testing/test-md.js` | The markdown parser (`parseTestMd`), the sentence list (`GRAMMAR`), `expandFlows`, devices |
| `packages/core/lib/testing/webtest.js` | The step engine (`runTest`), the test tools for MCP (`TEST_TOOLS`, `runTestTool`) |
| `packages/core/lib/browser/visual-diff.js` | `compareBitmaps`, tolerance parsing, screenshot names |
| `packages/core/lib/browser/png.js` | PNG decode and encode, and resize, with no image library |
| `packages/core/lib/sites/site-file.js` | `buildSiteFile`, used by `--publish` |
| `packages/core/lib/sites/project.js` | Finds and reads the `.sqiril` folder |

## What happens on a run

1. The runner finds its target: the path given, or the nearest `.sqiril/tests` folder from the current folder upwards (`findUp`).
2. It reads the pairing token from `~/.sqiril-copilot/token` and port from `SQIRIL_PORT` (default 17871). Without a token it exits with code 2.
3. It opens a WebSocket to `/ui` with an `Origin` header of the core itself, like a control panel would. It waits 300 ms for the `status` message. If the extension is not connected, it exits with code 2.
4. It asks `connect:get` whether the outside-agent MCP endpoint is on. If not, it calls `connect:set` with true, and remembers to turn it off at the end (`startedHere`).
5. For each test file it sends a JSON-RPC `tools/call` for `test_run` to that endpoint over HTTP, with the bearer token and, when it found a project, an `x-sqiril-project` header holding the project folder. The header lets the core's MCP server set the current project (`project.setCurrent`).
6. The reply is JSON (`format: 'json'`). The runner prints its text, saves screenshots, and collects it for reports.
7. It writes `--report` and `--junit` files, runs `--publish` if asked, restores the endpoint, and exits 1 if any test failed.

Exit codes: 0 all passed, 1 a test failed (or publishing failed), 2 Sqiril could not be reached.

## Arguments

From the header of `sqiril-test.mjs`:

| Argument | Effect |
|---|---|
| `[folder or file]` | A folder of `.md` and `.json` tests, or one file. Default: the project's `.sqiril/tests` |
| `--lenient` | Allow healing (see below). Without it the runner sends `strict: true` |
| `--slow[=ms]` | Pause before each step, to watch. `--slow` alone is 500 ms. The tool caps it at 5000 |
| `--report=file.html` | One HTML page with every test and step; for a failure, the screenshot, last requests and console messages |
| `--junit=file.xml` | JUnit XML for CI systems |
| `--update-screens` | Accept changed pictures as new baselines |
| `--publish[=folder]` | When all tests passed, write `<folder>/.well-known/sqiril.json` (default folder `public`) |
| `--keep` | Listed in the usage text; the code in this file does not read it |
| `key=value` | Fills `{key}` placeholders in a test's `start` and step addresses |

## The markdown parser (test-md.js)

`parseTestMd(md)` is a strict parser, not an AI. A line that matches no pattern is an error that names the line and prints the allowed sentences. It returns the same spec object that JSON tests use, so both forms run alike.

What it reads:

- an optional front matter block between `---` lines (its keys are used for flows);
- `# Title` for the test name (or a title passed in);
- `start: <url>` and `device: phone | tablet | desktop`, optionally with a size such as `phone 360x740` or `1280x720` (`DEVICES` and `parseDevice`);
- numbered or bulleted steps, matched against `GRAMMAR`: Go to, Click, Hover over, Type, Press, Wait for, Screenshot, Do flow, When (to fake a request), and Expect (text, URL, title, visible, hidden, value, looks like, requests, storage, cookies, console, failed requests, accessibility);
- notes starting with `>`, `//` or `<!--`, which are skipped.

A target is `[role] "Name" [in "Container"] [number N]`, or a CSS selector in backticks. Roles are listed in `ROLES`. A trailing `(if shown)` makes a step optional.

`expandFlows(spec, flowText)` replaces each `Do flow "name" with key "value"` step by the steps of `.sqiril/flows/name.md`, filling `{key}` placeholders (values are escaped inside quotes). A missing input, an unknown input or an unknown flow is an error. Flows may use flows up to 3 deep, never themselves. A flow's `start:` becomes a Go to step. The runner sends the project's flows with each test, so the core does not need to read the folder.

## The step engine (webtest.js)

`runTest(page, spec, { strict, shots, slow, baselines, updateScreens })` runs a test in a tab, then returns a result with a step list.

- **Finding a target.** The `RESOLVE` script runs in the page. It looks at visible interactive elements, filters by role, and matches the name (aria-label, label, text, value, placeholder, title, alt, name) in order: exact, starts with, contains. If nothing matches, it accepts a clearly similar name (word overlap of 0.5 or more with one best match) and reports the step as **healed**. If several elements tie it fails and lists the candidates, asking for `in "..."` or `number N`. An element covered by another one is reported.
- **Healing, strict and lenient.** In strict mode (the runner's default) a healed step throws "... (strict mode)" and the test fails. With `--lenient` it passes with a note and a suggested fix, and the result counts `healed`.
- **Waiting.** Each step waits up to 5000 ms (`STEP_TIMEOUT`); an `(if shown)` step waits 1500 ms. There are no fixed sleeps. A test may have at most 60 steps (`MAX_STEPS`).
- **Input.** Clicks are real mouse events (move, press, release) sent through the debugger (`input.js`, `chrome-wc.js`). If the page never saw the event, for example in a tab that does not receive input, the step falls back to a script click or key. Typing sets the value and fires `input` and `change`, or types key by key if asked.
- **Devices.** A test with `device:` is loaded again with device emulation (size, pixel ratio, touch and mobile user agent for phone and tablet). A test with a visual check and no device runs at 1280 by 800.
- **Faking requests.** `When GET /api/x returns 500` steps use the debugger's `Fetch` domain (`mocker`). They are cleared at the end of the test.
- **Checks.** `check()` handles text, URL, title, visible, hidden, value, console errors and warnings, failed requests, request counts, local and session storage and cookies. Console and network events come from the extension's `dev-event` messages (`feed()`), kept per tab. Addresses with secrets in the query are masked before they are logged (`safeUrl`), except on a developer's own machine (`isDevHost`).
- **Accessibility.** `no accessibility errors` injects `axe-core` in an isolated world (`executeIsolated`) so the page's scripts never see it.
- **Reset.** `Start as a new visitor` (`reset_site`) clears all stored data for the page's origin (`Storage.clearDataForOrigin`) and reloads, so a cookie banner shows again.
- **Failure.** The result has the failing step, the console errors and failed requests, and a screenshot written to `~/Pictures/Sqiril Copilot/FAIL-<test>-step<N>-<time>.png`.

## Visual checks

`Expect the page to look like "home"` (or a named element) compares a screenshot with a stored one.

- `png.js` decodes the screenshot (8-bit, not interlaced: what Chrome produces). The decoder supports colour types 0, 2, 3, 4 and 6.
- `compareBitmaps(a, b, width, height, threshold = 40)` counts pixels where any channel differs by more than the threshold (0 to 255) and returns the changed count, the ratio, and a diff bitmap: the new picture, faded, with changed pixels in red.
- The allowed share of changed pixels is `DEFAULT_TOLERANCE = 0.001` (0.1 percent), or the test's `within 2%`. `parseTolerance` reads it.
- Names are normalised by `shotName`.
- Baselines: the runner reads them from `__screens__/<test file name>/` next to the tests and sends them as base64 (`baselines`). A missing one is created (`new baseline`, commit it). A changed one is written beside it as `<name>.actual.png` and `<name>.diff.png`; `--update-screens` replaces the baseline instead. Without a runner, baselines live in `~/.sqiril-copilot/screens/<test>/`.
- Because a picture may still be animating, a look check retries every 300 ms until the step times out.

## Reports

`htmlReport()` in `sqiril-test.mjs` builds one self-contained page, in light or dark colors by the reader's setting. Each test is a collapsible block with a PASS or FAIL badge, a table of steps with healed notes, the end address, visual results with images, the failure screenshot, the last requests and the console. `junit()` writes `<testsuites>` with one `<testcase>` per file; a failure gets a `<failure>` with the failing step as its message.

## Publishing (site-file.js)

`--publish` runs only when every test passed (otherwise "Not published"). The runner reads `.sqiril/site.json`, `GUIDE.md`, `flows/*.md` and `tests/*.md`, and calls the `site_publish` tool with the parts and with `passed` and `total`. The core runs `buildSiteFile(parts, stats)`:

- `site.json` needs a `name` and at least one live pattern in `matches`. `liveMatches` drops development addresses (`isDevHost`: `localhost`, `127.0.0.1`, `[::1]`, `0.0.0.0`, and hosts ending in `.localhost`, `.local` or `.test`), and one live pattern must name one site (`originOfGlob`).
- Each flow needs a `description:` in its front matter. Flow addresses that belong to the site but to another of its addresses (for example `localhost`) are moved to the live origin (`localize`). A flow that links to a development address not in `matches` is refused, as is a flow or guide that looks like it has a password or token. A flow may be at most 12,000 characters, a guide 8,000, and there are at most 40 flows.
- Each flow gets `checks`: the `Expect` lines right after each `Do flow "name"` step in the tests, with the values the test gave put back as `{inputs}` (`flowChecks`, at most 6). Users' Copilots see them as "Done when".
- When all tests passed, the file gets `checked` (a timestamp) and `tests: { passed, total }`.

The runner writes the result to `<folder>/.well-known/sqiril.json`. The folder must already exist inside the project. The format is `{ "sqiril": 1, "id", "name", "description", "matches", "guide", "flows": [...] }`. The reading side (`parseSiteFile` in `site-file.js`, `site-owner.js`) keeps only what is safe; see [Security model](security.md).

## Testing the runner itself

There are no automated tests for any of this in the repository. `packages/core/lib/testing/test-md.js` and `site-file.js` are written as plain modules with no Electron or Chrome imports so that they can be tested on their own; `docs/tasks.md` notes that scratch tests exist outside the repository.
