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
import * as watch from "./lib/watch.js";
import * as settings from "./lib/settings.js";
import { startMcpServer } from "./lib/mcp-server.js";
import * as schedule from "./lib/schedule.js";

export const PORT = Number(process.env.SQIRIL_PORT || 17871);
export const MCP_PORT = Number(process.env.SQIRIL_MCP_PORT || PORT + 1); // for outside agents, when the user turns it on
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(HERE, "..", "window", "dist");
const OLD_PANEL = path.join(HERE, "..", "window", "panel.html");
const TYPES = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png" };
const DIR = path.join(os.homedir(), ".sqiril-copilot");
const TOKEN_FILE = path.join(DIR, "token");

export function loadToken() {
  try {
    const t = fs.readFileSync(TOKEN_FILE, "utf8").trim();
    if (t.length >= 32) return t;
  } catch {}
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const t = crypto.randomBytes(24).toString("hex");
  fs.writeFileSync(TOKEN_FILE, t, { mode: 0o600 });
  return t;
}

const sameToken = (a, b) => {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

export function start({ port = PORT, token = loadToken(), log = console.log } = {}) {
  const hostOk = (h) => h === `127.0.0.1:${port}` || h === `localhost:${port}`;
  const originOk = (o) => o === `http://127.0.0.1:${port}` || o === `http://localhost:${port}`;

  const server = http.createServer((req, res) => {
    // Reject anything that is not addressed to us (DNS rebinding).
    if (!hostOk(req.headers.host)) {
      res.writeHead(403).end("forbidden");
      return;
    }
    const route = (req.url || "/").split("?")[0];
    if (req.method === "GET" && (route === "/" || route === "/index.html")) {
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
  const status = () => ({ type: "status", extension: !!ext });

  // Calls from inside the core (the agent's page tools) to the extension.
  const callExt = (method, params = {}, ms = 30000) =>
    new Promise((resolve, reject) => {
      if (!ext) return reject(new Error("Chrome extension is not connected"));
      const id = ++seq;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error("timed out")); }, ms);
      pending.set(id, { resolve, reject, timer });
      send(ext, { id, method, params });
    });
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
          if (!ext) return send(ws, { type: "result", id: m.id, error: "Chrome extension is not connected" });
          const id = ++seq;
          const timer = setTimeout(() => {
            pending.delete(id);
            send(ws, { type: "result", id: m.id, error: "timed out" });
          }, 30000);
          pending.set(id, { ws, uiId: m.id, timer });
          log(`> ${m.method} ${JSON.stringify(m.params || {}).slice(0, 120)}`);
          send(ext, { id, method: m.method, params: m.params || {} });
        });
        ws.on("close", () => uis.delete(ws));
      } else {
        ext?.close();
        ext = ws;
        log("extension connected");
        broadcast(status());
        ws.on("message", (raw) => {
          let m;
          try { m = JSON.parse(String(raw)); } catch { return; }
          if (m.type === "ping") return send(ws, { type: "pong" });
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
          if (ext === ws) ext = null;
          log("extension disconnected");
          // Calls waiting on the extension fail now instead of timing out.
          for (const [id, p] of pending) if (p.resolve) { clearTimeout(p.timer); pending.delete(id); p.reject(new Error("Chrome extension disconnected")); }
          broadcast(status());
        });
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () =>
      resolve({
        port,
        token,
        close: () => {
          clearInterval(ticker);
          external?.close();
          wss.clients.forEach((c) => c.terminate());
          server.close();
        },
      }),
    );
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = await start();
  console.log(`Sqiril core listening on http://127.0.0.1:${s.port}`);
  console.log(`Control panel: http://127.0.0.1:${s.port}/`);
}
