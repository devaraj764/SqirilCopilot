#!/usr/bin/env node
// Sqiril Copilot CLI: starts the core, puts the Chrome extension in a stable folder,
// and opens the control panel on the setup guide the first time.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOME = path.join(os.homedir(), ".sqiril-copilot");
const EXT_DEST = path.join(HOME, "extension");
const SEEN = path.join(HOME, ".onboarded");
const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

if (flag("-h") || flag("--help")) {
  console.log(`sqiril-copilot ${pkg.version}

Usage: sqiril-copilot [command] [options]

  (none)        start the core and open the control panel
  extension     copy the Chrome extension to a stable folder and print its path
  setup         start and open the install guide
  test [paths]  run UI tests (.sqiril/tests, subfolders included) in your Chrome; --grep=text --failed --report=f.html --junit=f.xml --publish

Options:
  --no-open     do not open a browser
  --port <n>    port (default 17871, or $SQIRIL_PORT)
  -v, --version`);
  process.exit(0);
}
if (flag("-v") || flag("--version")) { console.log(pkg.version); process.exit(0); }

const pi = args.indexOf("--port");
if (pi >= 0 && args[pi + 1]) process.env.SQIRIL_PORT = args[pi + 1];

if (Number(process.versions.node.split(".")[0]) < 24) {
  console.error(`Sqiril Copilot needs Node 24 or newer (you have ${process.versions.node}). Get it at https://nodejs.org`);
  process.exit(1);
}

// The package folder changes on upgrade and under npx, so Chrome loads a copy that stays put.
function syncExtension() {
  const src = path.join(ROOT, "extension");
  if (!fs.existsSync(path.join(src, "panel", "sidepanel.html"))) throw new Error("extension/panel is not built (run: npm run build)");
  fs.rmSync(EXT_DEST, { recursive: true, force: true });
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  fs.cpSync(src, EXT_DEST, { recursive: true });
  process.env.SQIRIL_EXTENSION_DIR = EXT_DEST;
  return EXT_DEST;
}

// The control panel only opens for a browser we signed in: ask the running core for a one-time code (it needs the token, which only
// this user can read) and put it on the address. If that fails, the plain address still shows a page saying how to open it.
async function openPanel(port, page) {
  let url = `http://127.0.0.1:${port}${page}`;
  try {
    const { loadToken } = await import("../core/server.js");
    const r = await fetch(`http://127.0.0.1:${port}/launch`, { method: "POST", headers: { authorization: `Bearer ${loadToken()}` }, signal: AbortSignal.timeout(3000) });
    if (r.ok) url += (page.includes("?") ? "&" : "?") + "code=" + encodeURIComponent((await r.json()).code);
  } catch {}
  openUrl(url);
}

function openUrl(url) {
  const [cmd, a] = process.platform === "darwin" ? ["open", []] : process.platform === "win32" ? ["cmd", ["/c", "start", ""]] : ["xdg-open", []];
  try { spawn(cmd, [...a, url], { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch {}
}

// `sqiril-copilot test ...`: the test runner talks to a core that is already running; it starts nothing.
if (args[0] === "test") {
  process.argv = [process.argv[0], path.join(ROOT, "bin", "sqiril-test.mjs"), ...args.slice(1)];
  await import("./sqiril-test.mjs");
  await new Promise(() => {});
}

const dest = syncExtension();
if (args[0] === "extension") {
  console.log(`Chrome extension is ready at:\n  ${dest}\n\nchrome://extensions → turn on Developer mode → Load unpacked → pick that folder.`);
  process.exit(0);
}

const { start, PORT } = await import("../core/server.js");
(await import("../core/lib/problems.js")).install(); // keep a short, private list of the core's own crashes
const port = Number(process.env.SQIRIL_PORT || PORT);
const first = !fs.existsSync(SEEN) || args[0] === "setup";
const page = first ? "/setup?tab=guide" : "/";

let s;
try {
  s = await start({ port });
} catch (e) {
  if (e.code === "EADDRINUSE") {
    console.log(`Sqiril Copilot is already running on port ${port}.`);
    if (!flag("--no-open")) await openPanel(port, page);
    process.exit(0);
  }
  throw e;
}

console.log(`\nSqiril Copilot ${pkg.version} is running`);
console.log(`  Control panel  http://127.0.0.1:${s.port}/`);
console.log(`  Extension      ${dest}`);
if (first) console.log(`\nFirst time? The install guide opens in your browser. It walks you through loading the extension and pairing it.`);
console.log(`\nPress Ctrl+C to stop.\n`);
try { fs.writeFileSync(SEEN, new Date().toISOString()); } catch {}
if (!flag("--no-open")) await openPanel(s.port, page);

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { s.close(); process.exit(0); });
