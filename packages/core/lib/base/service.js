// Running the core in the background, and starting it at login.
//   start / stop / restart / status / logs, and autostart on | off | status.
// The running core writes ~/.sqiril-copilot/core.pid ({ pid, port }); background output goes to core.log.
// Start at login uses each system's own mechanism, per user and without admin rights:
//   Linux: a systemd user service (or an XDG autostart entry when there is no systemd user session),
//   macOS: a LaunchAgent, Windows: a hidden launcher in the Startup folder.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const HOME = path.join(os.homedir(), ".sqiril-copilot");
export const PID_FILE = path.join(HOME, "core.pid");
export const LOG_FILE = path.join(HOME, "core.log");
const BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "packages", "cli", "bin", "sqiril-copilot.js");
const NODE = process.execPath;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };

/** { pid, port } of the running core, or null (a stale file is removed). */
export function running() {
  try {
    const p = JSON.parse(fs.readFileSync(PID_FILE, "utf8"));
    if (p.pid && alive(p.pid)) return p;
  } catch { return null; }
  try { fs.rmSync(PID_FILE); } catch {}
  return null;
}

/** Called by the core once it listens; the file goes away when it exits. */
export function writePid(port) {
  try {
    fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
    fs.writeFileSync(PID_FILE, JSON.stringify({ pid: process.pid, port }), { mode: 0o600 });
    process.on("exit", () => { try { if (JSON.parse(fs.readFileSync(PID_FILE, "utf8")).pid === process.pid) fs.rmSync(PID_FILE); } catch {} });
  } catch {}
}

async function ask(port, token) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/status`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(2000) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

const portFree = async (port) => !(await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1000) }).then(() => true, () => false));

/** A Sqiril Copilot of this user that holds the port without our pid file knowing (started in a terminal, by an older version, or the file was lost):
 *  it proves who it is by answering /status for our token. Returns its pid, or 0 when the port is free or held by some other program. */
export async function strayPid(port) {
  try {
    const { loadToken } = await import("../../server.js");
    const s = await ask(port, loadToken());
    return s && Number.isInteger(s.pid) && s.pid > 0 && s.pid !== process.pid ? s.pid : 0;
  } catch { return 0; }
}
async function killPid(pid) {
  try { process.kill(pid, "SIGTERM"); } catch { return; }
  for (let i = 0; i < 40 && alive(pid); i++) await sleep(150);
  if (alive(pid)) { try { process.kill(pid, "SIGKILL"); } catch {} await sleep(200); }
}

/** Starts the core detached, with its output in core.log. Resolves the port once it answers, or throws. */
export async function startBackground(port, extraArgs = []) {
  const cur = running();
  if (cur) return { already: true, ...cur };
  if (!(await portFree(port))) {
    // Never move to another port: if the one in the way is our own Sqiril Copilot, stop it and take its place. A different program is left alone.
    const stray = await strayPid(port);
    if (stray) { await killPid(stray); for (let i = 0; i < 20 && !(await portFree(port)); i++) await sleep(150); }
    if (!(await portFree(port))) throw new Error(`Port ${port} is in use by another program, not by Sqiril Copilot. Close that program, or start on a different port with --port.`);
  }
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  trimLog();
  const out = fs.openSync(LOG_FILE, "a");
  fs.writeSync(out, `\n--- started ${new Date().toISOString()} ---\n`);
  const child = spawn(NODE, [BIN, "--no-open", "--port", String(port), ...extraArgs], {
    detached: true, stdio: ["ignore", out, out], windowsHide: true, env: { ...process.env, SQIRIL_BACKGROUND: "1" },
  });
  child.unref();
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    const r = running();
    if (r) return { already: false, ...r };
    if (child.exitCode != null) break;
  }
  throw new Error(`It did not start. The last lines of ${LOG_FILE}:\n${tail(15)}`);
}

/** Stops the running core (and, when it runs as the login service, the service, so it is not started again). */
export async function stop(stopPort = 0) {
  if (process.platform === "linux" && systemd() && unitActive()) {
    try { execFileSync("systemctl", ["--user", "stop", UNIT], { stdio: "ignore" }); } catch {}
  }
  if (process.platform === "darwin" && fs.existsSync(PLIST)) {
    try { execFileSync("launchctl", ["bootout", `gui/${process.getuid()}/${LABEL}`], { stdio: "ignore" }); } catch {}
  }
  const cur = running();
  if (!cur) { const stray = stopPort ? await strayPid(stopPort) : 0; if (!stray) return false; await killPid(stray); return true; }
  try { process.kill(cur.pid, "SIGTERM"); } catch {}
  for (let i = 0; i < 40 && alive(cur.pid); i++) await sleep(150);
  if (alive(cur.pid)) { try { process.kill(cur.pid, "SIGKILL"); } catch {} await sleep(200); }
  try { fs.rmSync(PID_FILE); } catch {}
  return true;
}

export async function status(port, token) {
  const cur = running();
  const s = cur ? await ask(cur.port, token) : await ask(port, token);
  return { cur, s, autostart: autostartState() };
}

const tail = (n) => { try { return fs.readFileSync(LOG_FILE, "utf8").split("\n").slice(-n - 1).join("\n"); } catch { return "(no log yet)"; } };
export const logs = (n = 60) => tail(n);
export function followLogs() {
  let pos = 0; try { pos = fs.statSync(LOG_FILE).size; } catch {}
  process.stdout.write(tail(30) + "\n");
  setInterval(() => {
    let size = 0; try { size = fs.statSync(LOG_FILE).size; } catch { return; }
    if (size < pos) pos = 0;
    if (size > pos) { const fd = fs.openSync(LOG_FILE, "r"); const b = Buffer.alloc(size - pos); fs.readSync(fd, b, 0, b.length, pos); fs.closeSync(fd); pos = size; process.stdout.write(b); }
  }, 500);
}
// Keeps the log from growing for ever: past 2 MB, only the last 500 KB is kept.
function trimLog() {
  try { const st = fs.statSync(LOG_FILE); if (st.size > 2e6) { const b = fs.readFileSync(LOG_FILE); fs.writeFileSync(LOG_FILE, b.subarray(b.length - 5e5)); } } catch {}
}

// ---- start at login ----
const UNIT = "sqiril-copilot.service";
const UNIT_FILE = path.join(os.homedir(), ".config", "systemd", "user", UNIT);
const DESKTOP_FILE = path.join(os.homedir(), ".config", "autostart", "sqiril-copilot.desktop");
const LABEL = "com.sqiril.copilot";
const PLIST = path.join(os.homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const STARTUP = path.join(process.env.APPDATA || "", "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "sqiril-copilot.vbs");

const systemd = () => { try { execFileSync("systemctl", ["--user", "show-environment"], { stdio: "ignore" }); return true; } catch { return false; } };
const unitActive = () => { try { execFileSync("systemctl", ["--user", "is-active", "--quiet", UNIT]); return true; } catch { return false; } };

/** Installed through npx, the package folder is a cache that can vanish, so a login entry would point at nothing. */
export const fromNpx = () => /[\\/]_npx[\\/]/.test(BIN);

/** The systemd user unit (exported so it can be checked with systemd-analyze verify). */
export const systemdUnit = (portArgs = []) => `[Unit]
Description=Sqiril Copilot (local core for the Chrome extension)
After=graphical-session.target

[Service]
ExecStart=${[NODE, BIN, "--no-open", ...portArgs].map(q).join(" ")}
Restart=on-failure
RestartSec=5
Environment=SQIRIL_BACKGROUND=1
StandardOutput=append:${LOG_FILE}
StandardError=append:${LOG_FILE}

[Install]
WantedBy=default.target
`;

export function autostartState() {
  if (process.platform === "linux") return fs.existsSync(UNIT_FILE) ? "on (systemd user service)" : fs.existsSync(DESKTOP_FILE) ? "on (desktop autostart)" : "off";
  if (process.platform === "darwin") return fs.existsSync(PLIST) ? "on (LaunchAgent)" : "off";
  if (process.platform === "win32") return fs.existsSync(STARTUP) ? "on (Startup folder)" : "off";
  return "not supported here";
}

const q = (s) => `"${String(s).replace(/(["\\$`])/g, "\\$1")}"`;
const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** Turns start-at-login on, and leaves the core running under it. Returns a sentence saying what was set up. */
export async function autostartOn(port, { fromCore = false } = {}) {
  if (fromNpx()) throw new Error("Start at login needs an installed copy. Install it with the one-line installer on the install page, then try again (a temporary copy can disappear).");
  const portArgs = port === 17871 ? [] : ["--port", String(port)];
  if (process.platform === "linux") {
    if (systemd()) {
      if (!fromCore) await stop(); // the service takes over from a copy started by hand
      fs.mkdirSync(path.dirname(UNIT_FILE), { recursive: true });
      fs.writeFileSync(UNIT_FILE, systemdUnit(portArgs));
      execFileSync("systemctl", ["--user", "daemon-reload"]);
      execFileSync("systemctl", ["--user", "enable", ...(fromCore ? [] : ["--now"]), UNIT], { stdio: "ignore" });
      return fromCore ? "It will start when you log in." : `Added a systemd user service (${UNIT_FILE}). It is running now and starts when you log in.`;
    }
    fs.mkdirSync(path.dirname(DESKTOP_FILE), { recursive: true });
    fs.writeFileSync(DESKTOP_FILE, `[Desktop Entry]
Type=Application
Name=Sqiril Copilot
Comment=Local core for the Sqiril Copilot Chrome extension
Exec=${[NODE, BIN, "start", "--no-open", ...portArgs].map(q).join(" ")}
NoDisplay=true
X-GNOME-Autostart-enabled=true
`);
    if (!fromCore) await startBackground(port).catch(() => {});
    return `Added ${DESKTOP_FILE}. It starts when you log in to your desktop.`;
  }
  if (process.platform === "darwin") {
    if (!fromCore) await stop();
    fs.mkdirSync(path.dirname(PLIST), { recursive: true });
    fs.writeFileSync(PLIST, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array>${[NODE, BIN, "--no-open", ...portArgs].map((a) => `<string>${xml(a)}</string>`).join("")}</array>
  <key>EnvironmentVariables</key><dict><key>SQIRIL_BACKGROUND</key><string>1</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>StandardOutPath</key><string>${xml(LOG_FILE)}</string>
  <key>StandardErrorPath</key><string>${xml(LOG_FILE)}</string>
</dict></plist>
`);
    if (!fromCore) try { execFileSync("launchctl", ["bootstrap", `gui/${process.getuid()}`, PLIST], { stdio: "ignore" }); } catch {}
    return `Added a LaunchAgent (${PLIST}). It is running now and starts when you log in.`;
  }
  if (process.platform === "win32") {
    const cmd = [NODE, BIN, "start", "--no-open", ...portArgs].map((a) => `""${a}""`).join(" ");
    fs.mkdirSync(path.dirname(STARTUP), { recursive: true });
    fs.writeFileSync(STARTUP, `' Starts Sqiril Copilot in the background when you sign in.\r\nCreateObject("WScript.Shell").Run "${cmd}", 0, False\r\n`);
    if (!fromCore) await startBackground(port).catch(() => {});
    return `Added ${STARTUP}. It starts when you sign in to Windows.`;
  }
  throw new Error("Start at login is not supported on this system.");
}

/** Under the login service, restart goes through it, so it stays in charge. */
export function restartService() {
  if (process.platform === "linux" && fs.existsSync(UNIT_FILE) && systemd()) { execFileSync("systemctl", ["--user", "restart", UNIT], { stdio: "ignore" }); return true; }
  if (process.platform === "darwin" && fs.existsSync(PLIST)) { try { execFileSync("launchctl", ["kickstart", "-k", `gui/${process.getuid()}/${LABEL}`], { stdio: "ignore" }); return true; } catch { try { execFileSync("launchctl", ["bootstrap", `gui/${process.getuid()}`, PLIST], { stdio: "ignore" }); return true; } catch { return false; } } }
  return false;
}

export async function autostartOff({ fromCore = false } = {}) {
  let removed = false;
  if (process.platform === "linux") {
    if (fs.existsSync(UNIT_FILE)) {
      try { execFileSync("systemctl", ["--user", "disable", ...(fromCore ? [] : ["--now"]), UNIT], { stdio: "ignore" }); } catch {}
      fs.rmSync(UNIT_FILE); removed = true;
      try { execFileSync("systemctl", ["--user", "daemon-reload"]); } catch {}
    }
    if (fs.existsSync(DESKTOP_FILE)) { fs.rmSync(DESKTOP_FILE); removed = true; }
  } else if (process.platform === "darwin") {
    if (fs.existsSync(PLIST)) {
      if (!fromCore) try { execFileSync("launchctl", ["bootout", `gui/${process.getuid()}/${LABEL}`], { stdio: "ignore" }); } catch {}
      fs.rmSync(PLIST); removed = true;
    }
  } else if (process.platform === "win32" && fs.existsSync(STARTUP)) { fs.rmSync(STARTUP); removed = true; }
  return removed;
}

/** Shows a folder in the system's file manager (the extension folder, for Chrome's Load unpacked). */
// Chrome refuses chrome:// links from web pages and from xdg-open, but opens one given as an argument when it is started.
// The list is tried in order; the first browser that starts wins. A running Chrome opens the address in a new tab of its own window.
// With more than one Chrome profile, a browser started from the command line shows the profile picker and drops the address.
// Naming the profile Chrome used last (from its "Local State" file) skips the picker.
function profileStateFile(platform, browser, env, home) {
  const dir = browser === "chromium"
    ? { linux: [".config", "chromium"], darwin: ["Library", "Application Support", "Chromium"] }[platform]
    : { linux: [".config", "google-chrome"], darwin: ["Library", "Application Support", "Google", "Chrome"] }[platform];
  if (platform === "win32") return path.join(env.LOCALAPPDATA || path.join(home, "AppData", "Local"), browser === "chromium" ? "Chromium" : "Google\\Chrome", "User Data", "Local State");
  return dir ? path.join(home, ...dir, "Local State") : "";
}
export function lastUsedProfile(platform = process.platform, browser = "chrome", env = process.env, home = os.homedir()) {
  try {
    const f = profileStateFile(platform, browser, env, home);
    const name = JSON.parse(fs.readFileSync(f, "utf8"))?.profile?.last_used;
    return typeof name === "string" && /^[\w .-]{1,64}$/.test(name) ? name : "";
  } catch { return ""; }
}
// Chrome 156 ignores a chrome:// address given on the command line (it opens a New tab), so no address is passed by default;
// the setup types the address in the browser itself by the person, with clicks (onboarding.tsx).
export function chromeCommands(platform = process.platform, url = "", env = process.env, home = os.homedir()) {
  const args = (browser) => { const p = lastUsedProfile(platform, browser, env, home); return [...(p ? [`--profile-directory=${p}`] : []), ...(url ? [url] : [])]; };
  if (platform === "darwin") return [["open", ["-a", "Google Chrome", "--args", ...args("chrome")]], ["open", ["-a", "Chromium", "--args", ...args("chromium")]]];
  if (platform === "win32") return [["cmd", ["/c", "start", "", "chrome", ...args("chrome")]]];
  return [["google-chrome-stable", args("chrome")], ["google-chrome", args("chrome")], ["chromium", args("chromium")], ["chromium-browser", args("chromium")]];
}
export async function openChrome(commands = chromeCommands()) {
  for (const [cmd, args] of commands) {
    const started = await new Promise((resolve) => {
      try {
        const c = spawn(cmd, args, { stdio: "ignore", detached: true, windowsHide: true });
        c.once("error", () => resolve(false));
        c.once("spawn", () => { c.unref(); resolve(true); });
      } catch { resolve(false); }
    });
    if (started) return { ok: true, browser: cmd };
  }
  return { ok: false };
}

export function showFolder(dir) {
  const [cmd, a] = process.platform === "darwin" ? ["open", [dir]] : process.platform === "win32" ? ["explorer", [dir]] : ["xdg-open", [dir]];
  try { spawn(cmd, a, { stdio: "ignore", detached: true }).on("error", () => {}).unref(); return true; } catch { return false; }
}
