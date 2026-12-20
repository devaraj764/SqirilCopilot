// Sqiril core (prototype): one local process.
//  - serves the control panel at http://127.0.0.1:PORT/
//  - /ui  WebSocket: the control panel
//  - /ext WebSocket: the Chrome extension
// Commands from the panel are forwarded to the extension; replies come back.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { createRunner } from "./agent-run.js";
import { createRpc } from "./rpc.js";
import * as watch from "./lib/sites/watch.js";
import * as settings from "./lib/base/settings.js";
import { startMcpServer } from "./lib/agent/mcp-server.js";
import { lockFile } from "./lib/base/private-file.js";
import * as schedule from "./lib/sites/schedule.js";
import { serveExt } from "./lib/base/ext-ipc.js";
import { verdict, bundledVersion } from "./lib/base/ext-version.js";
import { EXTENSION_DIR } from "./health.js";
import { readStoredToken } from "./lib/base/credential-store.js";
import * as mcpServers from "./lib/sites/mcp-servers.js";
import * as appScreens from "./lib/sites/app-screens.js";

export const PORT = Number(process.env.SQIRIL_PORT || 17871);
export const MCP_PORT = Number(process.env.SQIRIL_MCP_PORT || PORT + 1); // for outside agents, when the user turns it on
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(HERE, "..", "..", "apps", "panel", "dist");
const OLD_PANEL = path.join(HERE, "..", "..", "apps", "panel", "panel.html");
const TYPES = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png" };
const DIR = path.join(os.homedir(), ".sqiril-copilot");
const TOKEN_FILE = path.join(DIR, "token");

// The pairing token file is readable by this user only. Modes do nothing on Windows, so lockFile also removes the inherited
// permissions there (icacls). An existing file is locked again at each start, which also fixes one made by an older version.
// The desktop app keeps the token in the operating system's credential store and hands it to the core in SQIRIL_TOKEN;
// then no token file is read or written. A core started on its own (npm run app:dev, the command line) has no SQIRIL_TOKEN, so it
// reads that same entry from the credential store (credential-store.js) and the two agree; only when there is none (no app was ever
// installed, another system, no credential store) is the file used.
export function loadToken() {
  const given = (process.env.SQIRIL_TOKEN || "").trim();
  if (/^[A-Za-z0-9]{32,}$/.test(given)) return given;
  const stored = readStoredToken();
  if (stored) return stored;
  try {
    const t = fs.readFileSync(TOKEN_FILE, "utf8").trim();
    if (t.length >= 32) { if (process.platform === "win32" && !tokenLocked) { lockFile(TOKEN_FILE); tokenLocked = true; } return t; }
  } catch {}
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const t = crypto.randomBytes(24).toString("hex");
  fs.writeFileSync(TOKEN_FILE, t, { mode: 0o600 });
  lockFile(TOKEN_FILE);
  tokenLocked = true;
  return t;
}
let tokenLocked = false;

const sameToken = (a, b) => {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// Who may open the control panel. The page carries the pairing token, so it is only served to a browser that was let in:
// the launcher (or the extension) asks POST /launch for a one-time code with the token, and opening /?code=... sets this cookie.
// A program that can only reach the port (not read the private token file) gets a locked page, not the token.
const SESSION_COOKIE = "sqiril_session";
const sessionOf = (token) => crypto.createHmac("sha256", token).update("sqiril-panel-session-v1").digest("hex");
const cookieOf = (req, name) => { for (const part of String(req.headers.cookie || "").split(";")) { const i = part.indexOf("="); if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim(); } return ""; };
const LOCKED = `<!doctype html><meta charset="utf-8"><title>Sqiril Copilot</title><body style="font:15px system-ui;max-width:34rem;margin:15vh auto;padding:0 1rem;color:#222"><h1 style="font-size:1.2rem">Open Sqiril from the app</h1><p>This page is not opened by typing its address. Start it with <code>sqiril-copilot</code> in a terminal, or press <b>Open control panel</b> in the Sqiril side panel in Chrome. They sign you in for you.</p></body>`;
const CODE_TTL_MS = 60_000;

export function start({ port = PORT, token = loadToken(), log = console.log, ipc = false } = {}) {
  const session = sessionOf(token);
  const codes = new Map(); // one-time launch codes -> expiry
  const newCode = () => { const now = Date.now(); for (const [c, t] of codes) if (t < now) codes.delete(c); if (codes.size >= 20) codes.delete(codes.keys().next().value); const c = crypto.randomBytes(18).toString("hex"); codes.set(c, now + CODE_TTL_MS); return c; };
  // A code is used once, but for 20 seconds after that the same code still works for the same browser: Chrome can ask for the address twice
  // (a restored tab, a double open), and the second answer must not be the "Open Sqiril from the app" page.
  const spent = new Map();
  const useCode = (c) => {
    const k = String(c || ""), now = Date.now(), t = codes.get(k);
    for (const [x, e] of spent) if (e < now) spent.delete(x);
    if (t) { codes.delete(k); if (t > now) { spent.set(k, now + 20000); return true; } return false; }
    return (spent.get(k) || 0) > now;
  };
  const hostOk = (h) => h === `127.0.0.1:${port}` || h === `localhost:${port}`;
  const originOk = (o) => o === `http://127.0.0.1:${port}` || o === `http://localhost:${port}`;

  const server = http.createServer((req, res) => {
    // Reject anything that is not addressed to us (DNS rebinding).
    if (!hostOk(req.headers.host)) {
      res.writeHead(403).end("forbidden");
      return;
    }
    const route = (req.url || "/").split("?")[0];
    // POST /launch: the token (read from the private file by the launcher, or kept by the paired extension) buys a one-time code.
    // A website cannot call this: it has no token, and a cross-origin request with that header is stopped by the browser first.
    // GET /status: for `sqiril-copilot status`. Same token rule as /launch; says only whether things are running.
    if (req.method === "GET" && route === "/status") {
      if (req.headers.origin || !sameToken((req.headers.authorization || "").replace(/^Bearer /, ""), token)) {
        res.writeHead(401, { "cache-control": "no-store" }).end("unauthorized");
        return;
      }
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
        .end(JSON.stringify({ pid: process.pid, port, uptime: Math.round(process.uptime()), chrome: !!ext }));
      return;
    }
    // GET /oauth/callback: where a login page sends the user's browser back after they signed in to an MCP server. There is no token here
    // (the browser carries none); what protects it is the one-time `state` Sqiril made when the user pressed Sign in, checked in completeSignIn.
    if (req.method === "GET" && route === "/oauth/callback") {
      const q = new URL(req.url, `http://127.0.0.1:${port}`).searchParams;
      const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
      const page = (ok, text) => res.writeHead(ok ? 200 : 400, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" })
        .end(`<!doctype html><meta charset="utf-8"><title>Sqiril Copilot</title><body style="font:15px system-ui;max-width:34rem;margin:15vh auto;padding:0 1rem;color:#222"><h1 style="font-size:1.2rem">${ok ? "Signed in" : "Sign-in did not finish"}</h1><p>${esc(text)}</p><p>${ok ? "You can close this tab and go back to Sqiril Copilot." : "Go back to Sqiril Copilot, open MCP servers and press Sign in again."}</p>`);
      mcpServers.completeSignIn({ state: q.get("state"), code: q.get("code"), error: q.get("error") })
        .then((r) => page(true, `Sqiril Copilot is now signed in to ${r.name}.`))
        .catch((e) => page(false, String(e.message || e)));
      return;
    }
    if (req.method === "POST" && route === "/launch") {
      const o = req.headers.origin;
      if ((o && !o.startsWith("chrome-extension://") && !originOk(o)) || !sameToken((req.headers.authorization || "").replace(/^Bearer /, ""), token)) {
        res.writeHead(401, { "cache-control": "no-store" }).end("unauthorized");
        return;
      }
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify({ code: newCode() }));
      return;
    }
    // The web files of an app's screen, for the sandboxed frame in the window. The link carries a random key that only the window was given, so no
    // cookie is needed (a sandboxed frame has none); it can only ever reach that one app's screen folder.
    if (req.method === "GET" && route.startsWith("/app-screen/")) {
      const m = /^\/app-screen\/([a-f0-9]{48})\/(.+)$/.exec(route);
      const r = m && appScreens.serve(m[1], m[2]);
      if (!r) { res.writeHead(404, { "cache-control": "no-store" }).end("not found"); return; }
      res.writeHead(200, r.headers).end(r.body);
      return;
    }
    // Every page of the control panel is a real path (/packs/github.com, /setup); the app reads it.
    if (req.method === "GET" && (route === "/" || route === "/index.html" || !route.startsWith("/assets/"))) {
      const u = new URL(req.url || "/", "http://x");
      if (u.searchParams.has("code")) {
        // Arrived from the launcher: swap the one-time code for a cookie, then drop the code from the address.
        const ok = sameToken(cookieOf(req, SESSION_COOKIE), session) || useCode(u.searchParams.get("code")); // already signed in: just clean the address
        u.searchParams.delete("code");
        const back = u.pathname + (u.search || "");
        res.writeHead(ok ? 302 : 401, { "cache-control": "no-store", ...(ok ? { location: back, "set-cookie": `${SESSION_COOKIE}=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000` } : { "content-type": "text/html; charset=utf-8" }) });
        res.end(ok ? "" : LOCKED);
        return;
      }
      if (!sameToken(cookieOf(req, SESSION_COOKIE), session)) {
        res.writeHead(401, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY" }).end(LOCKED);
        return;
      }
      // The built window if there is one, otherwise the plain prototype panel.
      const file = fs.existsSync(path.join(DIST, "index.html")) ? path.join(DIST, "index.html") : OLD_PANEL;
      const html = fs.readFileSync(file, "utf8").replaceAll("__TOKEN__", token).replaceAll("__PORT__", String(port));
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-frame-options": "DENY",
      });
      res.end(html);
      return;
    }
    if (req.method === "GET" && route.startsWith("/assets/")) {
      const f = path.normalize(path.join(DIST, route));
      if (f.startsWith(DIST + path.sep) && fs.existsSync(f)) {
        res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "cache-control": "no-cache" });
        res.end(fs.readFileSync(f));
        return;
      }
    }
    res.writeHead(404).end("not found");
  });

  const wss = new WebSocketServer({ noServer: true });
  const uis = new Set();
  let ext = null;
  let seq = 0;
  const pending = new Map(); // core id -> { ui, uiId, timer }

  const send = (ws, msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));
  const broadcast = (msg) => uis.forEach((u) => send(u, msg));
  let extVersion = null; // the verdict on the loaded extension's version (ext-version.js), asked once when it connects
  const status = () => ({ type: "status", extension: !!ext, extVersion: ext ? extVersion : null });
  // The extension drops for a moment when the core restarts or Chrome wakes its worker. Calls wait a short while for it to come back instead of failing at once.
  const extWaiters = new Set();
  const EXT_WAIT = Number(process.env.SQIRIL_EXT_WAIT_MS) || 8000; // how long a call waits for the extension to come back (the tests shorten it)
  const waitExtText = `waited ${EXT_WAIT >= 1000 ? Math.round(EXT_WAIT / 1000) + " s" : EXT_WAIT + " ms"} for it to reconnect`;
  const waitForExt = (ms = EXT_WAIT) => ext ? Promise.resolve(true) : new Promise((res) => {
    const w = () => { clearTimeout(t); extWaiters.delete(w); res(true); };
    const t = setTimeout(() => { extWaiters.delete(w); res(false); }, ms);
    extWaiters.add(w);
  });

  // Calls from inside the core (the agent's page tools) to the extension.
  const callExt = async (method, params = {}, ms = 30000) => {
    if (!(await waitForExt())) throw new Error(`Chrome extension is not connected (${waitExtText})`);
    return new Promise((resolve, reject) => {
      if (!ext) return reject(new Error("Chrome extension disconnected"));
      const id = ++seq;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error("timed out")); }, ms);
      pending.set(id, { resolve, reject, timer, via: ext });
      send(ext, { id, method, params });
    });
  };
  const runner = createRunner({ callExt, broadcast });
  const push = (ch, data) => broadcast({ type: "push", ch, data });
  // The MCP endpoint for outside agents (Claude Code, Codex...): off until the user turns it on. Same secret as the pairing token.
  let external = null;
  const connect = {
    info: () => ({ enabled: !!external, url: external?.url ?? "", token: external?.token ?? "" }),
    async set(on) {
      if (on && !external) external = await startMcpServer({ ...runner.mcpContext(), dev: true, port: MCP_PORT, token });
      else if (!on && external) { await external.close(); external = null; }
      await settings.save({ allowExternal: !!on });
      return connect.info();
    },
  };
  if (settings.load().allowExternal) connect.set(true).catch((e) => log("MCP endpoint: " + e.message));
  const rpc = createRpc({ runner, push, callExt, extConnected: () => !!ext, port, connect });
  import("./lib/sites/apps.js").then((a) => a.retireGone()).catch(() => { /* the apps records could not be read; the Apps page says so */ });
  // The feed (notices, site heads-ups, withdrawn versions) from the Sqiril site; each new one switches off any installed app it withdraws.
  Promise.all([import("./lib/sites/feed.js"), import("./lib/sites/apps.js")]).then(([feed, a]) => { feed.onChange((f) => { try { a.enforceWithdrawn(f.withdrawn) } catch { /* the apps records could not be read */ } }); feed.start() }).catch((e) => log("Feed: " + e.message));

  // Page watchers and reminders: checked every half minute while Chrome is connected. A change shows as a Chrome notification.
  watch.setReader(async (url, selector) => (await callExt("page.readBackground", { url, selector }, 60000)).text);
  const notify = (title, message) => { callExt("notify", { title, message }).catch(() => {}); push("notice", { title, message }); };
  const told = new Map(); // reminder id -> the due time already announced
  const tick = async () => {
    if (!ext) return;
    try {
      await watch.runDue(null, (w, msg) => { notify(w.title || "Page watcher", msg); push("watch:changed"); });
      for (const t of schedule.due()) if (told.get(t.id) !== t.next) { told.set(t.id, t.next); notify("Reminder", t.goal); push("schedule:changed"); }
    } catch { /* tried again next time */ }
  };
  const ticker = setInterval(tick, 30000);
  ticker.unref();

  // The Chrome extension, connected over the WebSocket (/ext) or through the native-messaging host (ext-ipc.js): same messages either way.
  const attachExt = (ws) => {
    ext?.close();
    ext = ws;
    log("extension connected");
    extWaiters.forEach((w) => w());
    broadcast(status());
    extVersion = null;
    callExt("ext.info").catch(() => null).then((info) => { if (ext === ws) { extVersion = verdict(info, bundledVersion(EXTENSION_DIR)); broadcast(status()); } });
    ws.on("message", (raw) => {
      let m;
      try { m = JSON.parse(String(raw)); } catch { return; }
      if (m.type === "ping") return send(ws, { type: "pong" });
      if (m.type === "rpc" && m.ch === "ext:panelToken") { // the side panel (inside the extension) connects to the core with the token; this link already proved it
        return send(ws, { type: "rpc-result", id: m.id, result: { token, port } });
      }
      if (m.type === "rpc") { // the extension asks the core for something (selection answers, settings)
        Promise.resolve().then(() => rpc(String(m.ch), m.args)).then((result) => send(ws, { type: "rpc-result", id: m.id, result: result ?? null }), (e) => send(ws, { type: "rpc-result", id: m.id, error: String(e.message || e) }));
        return;
      }
      if (m.type === "dev-event") return runner.devEvent(m);
      if (m.type === "cdp-event") return runner.cdpEvent(m);
      if (m.type === "event") return broadcast({ type: "event", event: m.event, data: m.data });
      const p = pending.get(m.id);
      if (!p) return;
      clearTimeout(p.timer);
      pending.delete(m.id);
      if (p.resolve) return m.error ? p.reject(new Error(m.error)) : p.resolve(m.result);
      send(p.ws, { type: "result", id: p.uiId, result: m.result, error: m.error });
    });
    ws.on("close", () => {
      if (ext === ws) { ext = null; extVersion = null; }
      log("extension disconnected");
      // Calls waiting on the extension fail now instead of timing out.
      // (Both kinds: the agent's own calls, and commands from the control panel or side panel, which used to wait the full 30 s.)
      for (const [id, p] of pending) {
        if (p.via !== ws) continue; // a call sent to a newer connection is not lost with this one
        clearTimeout(p.timer); pending.delete(id);
        if (p.resolve) p.reject(new Error("Chrome extension disconnected"));
        else send(p.ws, { type: "result", id: p.uiId, error: "Chrome extension disconnected" });
      }
      broadcast(status());
    });
  };

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const origin = req.headers.origin || "";
    const kind = url.pathname === "/ui" ? "ui" : url.pathname === "/ext" ? "ext" : "";
    // The control panel is served by us; the side panel lives in the extension. Both still need the token.
    const originGood = kind === "ui" ? originOk(origin) || origin.startsWith("chrome-extension://") : origin.startsWith("chrome-extension://");
    if (!kind || !hostOk(req.headers.host) || !originGood) {
      log(`rejected ${url.pathname}: ${!kind ? "unknown path" : !hostOk(req.headers.host) ? "bad host " + req.headers.host : "bad origin " + (origin || "(none)")}`);
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    // Right origin but wrong token: accept the socket only to say why, then close.
    if (!sameToken(url.searchParams.get("token"), token)) {
      log(`rejected ${kind}: wrong pairing token`);
      wss.handleUpgrade(req, socket, head, (ws) => ws.close(4001, "wrong pairing token"));
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (kind === "ui") {
        uis.add(ws);
        send(ws, status());
        ws.on("message", (raw) => {
          let m;
          try { m = JSON.parse(String(raw)); } catch { return; }
          if (m.type === "rpc") {
            const done = (r) => m.id != null && send(ws, { type: "rpc-result", id: m.id, ...r });
            Promise.resolve().then(() => rpc(String(m.ch), m.args)).then((result) => done({ result: result ?? null }), (e) => done({ error: String(e.message || e) }));
            return;
          }
          if (m.type !== "cmd" || typeof m.method !== "string") return;
          waitForExt().then((ok) => {
            if (!ok || !ext) return send(ws, { type: "result", id: m.id, error: `Chrome extension is not connected (${waitExtText})` });
            const id = ++seq;
            const timer = setTimeout(() => {
              pending.delete(id);
              send(ws, { type: "result", id: m.id, error: "timed out" });
            }, 30000);
            pending.set(id, { ws, uiId: m.id, timer, via: ext });
            log(`> ${m.method} ${JSON.stringify(m.params || {}).slice(0, 120)}`);
            send(ext, { id, method: m.method, params: m.params || {} });
          });
        });
        ws.on("close", () => uis.delete(ws));
      } else {
        attachExt(ws);
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", async () => {
      // The native-messaging socket is only for the real core (the command line and the app), not for tests or a second core.
      const native = ipc ? await serveExt({ dir: typeof ipc === "string" ? ipc : DIR, token, onLink: attachExt, log }) : null;
      resolve({
        port,
        token,
        close: () => {
          native?.close();
          clearInterval(ticker);
          external?.close();
          wss.clients.forEach((c) => c.terminate());
          server.close();
        },
      });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = await start({ ipc: true });
  console.log(`Sqiril core listening on http://127.0.0.1:${s.port}`);
  console.log(`Control panel: http://127.0.0.1:${s.port}/`);
}
