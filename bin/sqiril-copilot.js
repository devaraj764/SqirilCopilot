#!/usr/bin/env node
// Sqiril Copilot CLI: starts the core, puts the Chrome extension in a stable folder,
// and opens the control panel on the setup guide the first time.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

// node:sqlite prints an "experimental feature" warning on every start; users can't act on it, so hide only that one.
const emitWarning = process.emitWarning;
process.emitWarning = (w, ...rest) => {
  if (String(w?.message ?? w).includes("SQLite is an experimental feature")) return;
  return emitWarning.call(process, w, ...rest);
};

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

  (none)        run the core in this terminal (Ctrl+C stops it) and open the control panel
  start         run the core in the background and give the terminal back (--guide opens the setup guide)
  stop          stop the background core
  restart       stop it and start it again
  update        install the newest version from GitHub and restart it (--force reinstalls the same one)
  status        is it running, on which port, is Chrome connected, does it start at login
  logs [-f]     the background core's recent output (-f keeps following it)
  autostart on|off|status
                start the core in the background whenever you log in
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
  let signedIn = false;
  for (let i = 0; i < 3 && !signedIn; i++) { // the core may still be starting: try a few times
    try {
      const { loadToken } = await import("../core/server.js");
      const r = await fetch(`http://127.0.0.1:${port}/launch`, { method: "POST", headers: { authorization: `Bearer ${loadToken()}` }, signal: AbortSignal.timeout(3000) });
      if (r.ok) { url += (page.includes("?") ? "&" : "?") + "code=" + encodeURIComponent((await r.json()).code); signedIn = true; }
    } catch {}
    if (!signedIn && i < 2) await new Promise((res) => setTimeout(res, 700));
  }
  if (!signedIn) { // a page without the sign-in code only shows "Open Sqiril from the app", so do not open a dead page
    console.log(`Could not sign the control panel in automatically. Run: sqiril-copilot restart   then open it from Chrome's Sqiril side panel (Open control panel).`);
    return;
  }
  openUrl(url);
}

// The extension lives in Chrome, so the control panel (and the setup guide, which pairs Chrome by itself) opens in Chrome when it
// is installed; otherwise in the default browser.
function chromeCommand(url) {
  if (process.platform === "darwin") {
    for (const app of ["Google Chrome", "Chromium"]) {
      if ([path.join("/Applications", app + ".app"), path.join(os.homedir(), "Applications", app + ".app")].some((d) => fs.existsSync(d))) return ["open", ["-a", app, url]];
    }
    return null;
  }
  if (process.platform === "win32") {
    const roots = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean);
    const exe = roots.map((r) => path.join(r, "Google", "Chrome", "Application", "chrome.exe")).find((f) => fs.existsSync(f));
    return exe ? [exe, [url]] : null;
  }
  const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    const bin = dirs.map((d) => path.join(d, name)).find((f) => { try { fs.accessSync(f, fs.constants.X_OK); return true; } catch { return false; } });
    if (bin) return [bin, [url]];
  }
  return null;
}

function openUrl(url) {
  const [cmd, a] = chromeCommand(url) || (process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]]);
  try { spawn(cmd, a, { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch {}
}

const COMMANDS = new Set(["start", "stop", "restart", "status", "logs", "autostart", "extension", "setup", "test", "update"]);
const cmd = args[0] && !args[0].startsWith("-") ? args[0] : "";
if (cmd && !COMMANDS.has(cmd)) {
  console.error(`Unknown command: ${cmd}\nRun sqiril-copilot --help to see the commands.`);
  process.exit(2);
}
const svc = await import("../core/lib/base/service.js");
const portArg = () => Number(process.env.SQIRIL_PORT || 17871);
const tokenNow = async () => { try { return (await import("../core/server.js")).loadToken(); } catch { return ""; } };

if (cmd === "stop") {
  console.log((await svc.stop(portArg())) ? "Sqiril Copilot stopped." : "Sqiril Copilot is not running in the background.");
  if (svc.autostartState().startsWith("on")) console.log("It still starts when you log in (sqiril-copilot autostart off to change that).");
  process.exit(0);
}
// update: is there a newer release? Then run the installer again (it keeps your data and settings) and restart the core if it was running.
if (cmd === "update") {
  const up = await import("../core/lib/base/update.js");
  const st = await up.check();
  if (st.status === "error" && !flag("--force")) { console.error(`Could not check for a newer version: ${st.error}\nCheck your internet connection, or run: sqiril-copilot update --force`); process.exit(1); }
  if (st.status !== "available" && !flag("--force")) { console.log(`You already have the newest version (${pkg.version}).`); process.exit(0); }
  console.log(st.status === "available" ? `Updating ${pkg.version} -> ${st.latest.version}` : `Reinstalling ${pkg.version}`);
  const wasRunning = !!svc.running();
  const env = { ...process.env, SQIRIL_NO_START: "1" };
  const local = process.env.SQIRIL_INSTALLER; // for tests: a local copy of the installer
  const [prog, pargs] = process.platform === "win32"
    ? ["powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", local ? `& '${local}'` : up.installerCommand("win32")]]
    : ["sh", local ? [local] : ["-c", up.installerCommand("linux")]];
  const code = await new Promise((res) => spawn(prog, pargs, { stdio: "inherit", env }).on("error", () => res(1)).on("exit", (c) => res(c ?? 1)));
  if (code !== 0) { console.error("\nThe update did not finish. Nothing is broken; your data is untouched. You can run sqiril-copilot update again."); process.exit(1); }
  if (wasRunning) {
    await new Promise((res) => spawn(process.execPath, [path.join(ROOT, "bin", "sqiril-copilot.js"), "restart", "--no-open"], { stdio: "inherit" }).on("exit", res).on("error", res));
    console.log("\nSqiril Copilot is updated and running again. Reload the extension in chrome://extensions to pick up its new version.");
  } else console.log("\nSqiril Copilot is updated. Start it with: sqiril-copilot start. Reload the extension in chrome://extensions to pick up its new version.");
  process.exit(0);
}
if (cmd === "status") {
  const { cur, s, autostart } = await svc.status(portArg(), await tokenNow());
  if (!s) console.log(cur ? `Starting, or not answering (pid ${cur.pid}). See: sqiril-copilot logs` : "Sqiril Copilot is not running. Start it with: sqiril-copilot start");
  else {
    const up = s.uptime < 120 ? `${s.uptime}s` : s.uptime < 7200 ? `${Math.round(s.uptime / 60)} min` : `${Math.round(s.uptime / 3600)} h`;
    console.log(`Sqiril Copilot ${pkg.version} is running\n  Control panel  http://127.0.0.1:${s.port}/\n  Process        ${s.pid}, up ${up}\n  Chrome         ${s.chrome ? "connected" : "not connected (open Chrome; is the extension loaded and paired?)"}`);
  }
  console.log(`  Start at login ${autostart}`);
  process.exit(0);
}
if (cmd === "logs") {
  if (flag("-f") || flag("--follow")) { svc.followLogs(); await new Promise(() => {}); }
  console.log(svc.logs());
  process.exit(0);
}
if (cmd === "autostart") {
  const sub = args[1] || "status";
  try {
    if (sub === "on") console.log(await svc.autostartOn(portArg()));
    else if (sub === "off") {
      const was = svc.running();
      console.log((await svc.autostartOff()) ? "Start at login is off." : "Start at login was already off.");
      if (was && !svc.running()) { await svc.startBackground(was.port).catch(() => {}); console.log("Sqiril Copilot is still running in the background until you stop it or log out."); }
    } else if (sub === "status") console.log(`Start at login: ${svc.autostartState()}`);
    else { console.error("Use: sqiril-copilot autostart on | off | status"); process.exit(2); }
  } catch (e) { console.error(e.message || String(e)); process.exit(1); }
  process.exit(0);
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

// start / restart: the same core, run detached with its output in ~/.sqiril-copilot/core.log.
if (cmd === "start" || cmd === "restart") {
  const port = portArg();
  const first = !fs.existsSync(SEEN);
  try {
    if (cmd === "restart") {
      if (svc.restartService()) { for (let i = 0; i < 40 && !svc.running(); i++) await new Promise((r) => setTimeout(r, 250)); }
      else { await svc.stop(port); await svc.startBackground(port); }
    }
    const r = cmd === "restart" ? (svc.running() || await svc.startBackground(port)) : await svc.startBackground(port);
    console.log(`Sqiril Copilot ${pkg.version} is ${r.already ? "already running" : cmd === "restart" ? "restarted" : "running"} in the background
  Control panel  http://127.0.0.1:${r.port}/
  Extension      ${dest}
  Log            ${svc.LOG_FILE}

Stop it with: sqiril-copilot stop${svc.autostartState().startsWith("on") ? "" : "\nStart it whenever you log in: sqiril-copilot autostart on"}`);
    if (!flag("--no-open") && cmd === "start") await openPanel(r.port, first || flag("--guide") ? "/setup?tab=guide" : "/");
  } catch (e) { console.error(e.message || String(e)); process.exit(1); }
  process.exit(0);
}

const { start, PORT } = await import("../core/server.js");
(await import("../core/lib/base/problems.js")).install(); // keep a short, private list of the core's own crashes
const port = Number(process.env.SQIRIL_PORT || PORT);
const first = !fs.existsSync(SEEN) || args[0] === "setup";
const page = first ? "/setup?tab=guide" : "/";

let s;
try {
  s = await start({ port });
} catch (e) {
  if (e.code === "EADDRINUSE") {
    const bg = svc.running();
    console.log(`Sqiril Copilot is already running on port ${port}${bg ? ` in the background (process ${bg.pid}; sqiril-copilot stop stops it)` : ""}.`);
    if (!flag("--no-open")) await openPanel(port, page);
    process.exit(0);
  }
  throw e;
}

console.log(`\nSqiril Copilot ${pkg.version} is running`);
console.log(`  Control panel  http://127.0.0.1:${s.port}/`);
console.log(`  Extension      ${dest}`);
if (first && flag("--no-open")) console.log(`\nFirst time? Run sqiril-copilot setup to open the install guide.`);
else if (first) console.log(`\nFirst time? The install guide opens in Chrome. It walks you through loading the extension, and Chrome pairs by itself once it is loaded.`);
svc.writePid(s.port);
if (!process.env.SQIRIL_BACKGROUND) console.log(`\nPress Ctrl+C to stop. To run it in the background instead: sqiril-copilot start\n`);
try { fs.writeFileSync(SEEN, new Date().toISOString()); } catch {}
if (!flag("--no-open")) await openPanel(s.port, page);

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { s.close(); process.exit(0); });
