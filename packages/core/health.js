// Health checks for the Setup page: what works, what does not, and what to do about it.
// Each check is { id, group, label, status: 'ok' | 'warn' | 'fail', detail, fix? }.
import fs from "node:fs";
import { status as cloudStatus } from "./lib/sites/cloud.js";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "./lib/base/app-shim.js";
import { getDb, dbPath } from "./lib/base/db.js";
import * as settings from "./lib/base/settings.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const EXTENSION_DIR = process.env.SQIRIL_EXTENSION_DIR || path.join(HERE, "..", "..", "apps", "extension");
const DIST = path.join(HERE, "..", "..", "apps", "panel", "dist");
const started = Date.now();
// What the core needs from the loaded extension. A missing one means Chrome still runs an older copy.
const NEEDED = ["cdp", "tabs.list", "tabs.useActive", "debug.release", "ext.info"];
const MIN_CHROME = 116;

const ok = (id, group, label, detail) => ({ id, group, label, status: "ok", detail });
const warn = (id, group, label, detail, fix) => ({ id, group, label, status: "warn", detail, fix });
const fail = (id, group, label, detail, fix) => ({ id, group, label, status: "fail", detail, fix });
const size = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };

export async function runHealth({ extConnected, callExt, detect, port }) {
  const out = [];

  // ---- this computer ----
  const major = Number(process.versions.node.split(".")[0]);
  out.push(ok("core", "Core", "Core is running", `Listening on 127.0.0.1:${port} only · up ${Math.round((Date.now() - started) / 60000)} min · ${os.platform()} ${os.arch()}`));
  out.push(major >= 24 ? ok("node", "Core", "Node.js version", `v${process.versions.node}`) : warn("node", "Core", "Node.js version", `v${process.versions.node}`, "Sqiril Copilot is built for Node 24 or newer (it uses Node's built-in SQLite)."));

  try {
    const db = getDb();
    const v = db.prepare("PRAGMA user_version").get().user_version;
    let sz = 0; try { sz = fs.statSync(dbPath()).size; } catch { /* new */ }
    out.push(ok("db", "Core", "Database", `${dbPath()} · schema v${v} · ${size(sz)}`));
  } catch (e) { out.push(fail("db", "Core", "Database", String(e.message || e), "Check that the data folder is writable and not full.")); }

  try {
    const dir = app.getPath("userData"), probe = path.join(dir, ".health");
    fs.writeFileSync(probe, "ok"); fs.rmSync(probe);
    out.push(ok("data", "Core", "Data folder is writable", dir));
  } catch (e) { out.push(fail("data", "Core", "Data folder is writable", String(e.message || e), "Make the folder writable, or set SQIRIL_DATA to another folder.")); }

  out.push(exists(path.join(DIST, "index.html")) ? ok("panel-built", "Core", "Control panel is built", DIST) : fail("panel-built", "Core", "Control panel is built", "window/dist/index.html is missing", "Run: npm run build"));
  out.push(exists(path.join(EXTENSION_DIR, "panel", "sidepanel.html")) ? ok("sidepanel-built", "Core", "Side panel chat is built", path.join(EXTENSION_DIR, "panel")) : fail("sidepanel-built", "Core", "Side panel chat is built", "apps/extension/panel/sidepanel.html is missing", "Run: npm run build, then reload the extension in Chrome."));

  // ---- the AI agent ----
  const cfg = settings.load();
  let found = {};
  try { found = await detect(); } catch { /* shown below */ }
  const names = { "claude-code": "Claude Code", codex: "Codex", antigravity: "Antigravity", opencode: "OpenCode", gemini: "Gemini CLI", api: "Model API" };
  const any = Object.values(found).some(Boolean);
  out.push(found[cfg.provider]
    ? ok("agent", "AI agent", `${names[cfg.provider] || cfg.provider} is installed`, `Selected agent · ${found[cfg.provider]}`)
    : fail("agent", "AI agent", `${names[cfg.provider] || cfg.provider} is not installed`, any ? "The selected agent was not found, but another one was." : "No agent was found on this computer.", any ? "Open Settings and pick an installed agent, or install this one." : "Install Claude Code, Codex, Antigravity or OpenCode and sign in once in a terminal, then check again."));
  for (const [id, v] of Object.entries(found)) if (id !== cfg.provider) out.push(v ? ok("agent-" + id, "AI agent", `${names[id] || id} is installed`, `Available · ${v}`) : { id: "agent-" + id, group: "AI agent", label: `${names[id] || id} is not installed`, status: "ok", detail: "Optional", muted: true });
  out.push(cfg.learnFromChats !== false ? ok("learn", "AI agent", "Learning from tasks is on", "Flows, shortcuts and memory are saved after a task") : warn("learn", "AI agent", "Learning from tasks is off", "Site knowledge will not grow", "Turn it on in Settings."));

  // ---- the Sqiril site: the lists of apps, guides and MCP servers ----
  try {
    const c = await cloudStatus();
    out.push(c.live ? ok("cloud", "Sqiril site", "Sqiril site is live", `${c.url} · ${c.ms} ms`)
      : warn("cloud", "Sqiril site", "Sqiril site is offline", `${c.url} · ${c.error} ${c.affects.join(" ")}`, "Check your internet connection, or the address in SQIRIL_CLOUD_API, then check again."));
  } catch { /* shown as nothing rather than a false alarm */ }

  // ---- Chrome and the extension ----
  if (!extConnected()) {
    out.push(fail("ext", "Chrome", "Chrome extension is connected", "Not connected", "Follow the install guide: load the extension, open its side panel and pair it."));
    return finish(out);
  }
  out.push(ok("ext", "Chrome", "Chrome extension is connected", "The extension holds a live connection to the core"));
  let info = null;
  const t0 = Date.now();
  try { info = await callExt("ext.info"); } catch { /* an older extension has no ext.info */ }
  if (!info) {
    out.push(warn("ext-version", "Chrome", "Extension is up to date", "It does not answer the newest requests", "Reload the extension in chrome://extensions, then check again."));
    return finish(out);
  }
  out.push(ok("latency", "Chrome", "Round trip to the extension", `${Date.now() - t0} ms`));
  const missing = NEEDED.filter((m) => !info.methods?.includes(m));
  out.push(missing.length ? warn("ext-version", "Chrome", "Extension is up to date", `Missing: ${missing.join(", ")}`, "Reload the extension in chrome://extensions (and reload your open tabs).") : ok("ext-version", "Chrome", "Extension is up to date", `Version ${info.version}`));
  const m = /(Chrome|Chromium|Edg|Brave)\/(\d+)/.exec(info.userAgent || "");
  const brand = /Edg\//.test(info.userAgent || "") ? "Edge" : /Brave/.test(info.userAgent || "") ? "Brave" : /Chromium/.test(info.userAgent || "") ? "Chromium" : "Chrome";
  out.push(m && Number(m[2]) >= MIN_CHROME ? ok("browser", "Chrome", "Browser version", `${brand} ${m[2]}`) : warn("browser", "Chrome", "Browser version", m ? `${brand} ${m[2]}` : info.userAgent, `The extension needs version ${MIN_CHROME} or newer (side panel support).`));
  const need = ["debugger", "scripting", "tabs", "sidePanel", "contextMenus"].filter((p) => !info.permissions?.includes(p));
  out.push(need.length ? fail("perms", "Chrome", "Extension permissions", `Missing: ${need.join(", ")}`, "Reload the extension so Chrome reads its new permissions.") : ok("perms", "Chrome", "Extension permissions", "debugger, scripting, tabs, side panel, right-click menu"));
  try {
    const tabs = await callExt("tabs.list");
    const allowed = tabs.filter((t) => t.allowed).length;
    out.push(ok("tabs", "Chrome", "Tabs", `${tabs.length} open · ${allowed} the copilot may use · ${info.attached} attached to the debugger now`));
  } catch (e) { out.push(warn("tabs", "Chrome", "Tabs", String(e.message || e))); }
  out.push(cfg.selectionBar !== false ? ok("selbar", "Chrome", "Selection bar", "On: select text on a page to ask about it. Reload tabs that were open before you loaded the extension.") : warn("selbar", "Chrome", "Selection bar", "Off", "Turn it on in Settings."));
  out.push(info.silentBar ? ok("bar", "Chrome", "Debugging bar", "Hidden") : { id: "bar", group: "Chrome", label: "Debugging bar", status: "ok", detail: "Chrome shows \"started debugging this browser\" while the copilot works. Start Chrome with --silent-debugger-extension-api to hide it.", muted: true });
  return finish(out);
}

function finish(checks) {
  const n = (s) => checks.filter((c) => c.status === s).length;
  return { checks, ok: n("ok"), warn: n("warn"), fail: n("fail"), extensionDir: path.resolve(EXTENSION_DIR), at: Date.now() };
}
