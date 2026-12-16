// A local socket the Chrome extension's native-messaging host connects to, as an alternative to the WebSocket on 127.0.0.1.
// Chrome starts the host (apps/desktop/host) only for this extension (the host manifest lists its ID); the host reads the
// pairing token from the credential store and proves it here, so the link needs no pairing. (The side panel still needs a token to reach the core; the extension asks for it over this proven link: ext:panelToken in server.js.)
//   Unix:    ~/.sqiril-copilot/ext.sock, mode 0600 in a 0700 folder (other users cannot open it)
//   Windows: the named pipe \\.\pipe\sqiril-copilot-ext-<user>
// One JSON message per line. First line from the host: {"hello":"sqiril-host","token":"..."}; the answer is {"type":"hello-ok"}
// or {"type":"denied"}. After that the lines are the same messages the extension sends over the WebSocket.
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";

const MAX_LINE = 64 * 1024 * 1024;
const HELLO_MS = 3000;

export function ipcPath(dir) {
  if (process.platform === "win32") return `\\\\.\\pipe\\sqiril-copilot-ext-${process.env.USERNAME || "user"}`;
  return path.join(dir, "ext.sock");
}

const same = (a, b) => {
  const x = Buffer.from(String(a || "")), y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** The same small surface the core uses on a WebSocket: readyState, send(text), close(), and "message" / "close" events. */
class Link extends EventEmitter {
  constructor(socket) { super(); this.socket = socket; this.readyState = 1; }
  send(text) { if (this.readyState === 1) this.socket.write(text + "\n"); }
  close() { if (this.readyState === 1) { this.readyState = 2; this.socket.end(); } }
}

// Is a live core already listening on this path? (A stale socket file from a crashed run is not.)
const alive = (p) => new Promise((resolve) => {
  const s = net.connect(p);
  const done = (v) => { s.destroy(); resolve(v); };
  s.setTimeout(500, () => done(false));
  s.once("connect", () => done(true));
  s.once("error", () => done(false));
});

/**
 * Starts listening. Resolves { path, close } or null when another core already owns the path or it cannot be opened (the
 * WebSocket still works then). onLink(link) is called for each host that proved the token.
 */
export async function serveExt({ dir, token, onLink, log = () => {} }) {
  const p = ipcPath(dir);
  const server = net.createServer((socket) => {
    socket.setEncoding("utf8"); // decodes across read boundaries: a character split between two reads stays whole
    let buf = "", linked = null;
    const hello = setTimeout(() => socket.destroy(), HELLO_MS);
    socket.on("data", (chunk) => {
      buf += chunk;
      if (buf.length > MAX_LINE) return socket.destroy();
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!linked) {
          clearTimeout(hello);
          let m = null;
          try { m = JSON.parse(line); } catch {}
          if (!m || m.hello !== "sqiril-host" || !same(m.token, token)) {
            log("rejected native host: wrong token");
            socket.end('{"type":"denied"}\n');
            return;
          }
          socket.write('{"type":"hello-ok"}\n');
          linked = new Link(socket);
          onLink(linked);
        } else if (line) linked.emit("message", line);
      }
    });
    const gone = () => { clearTimeout(hello); if (linked && linked.readyState !== 3) { linked.readyState = 3; linked.emit("close"); } };
    socket.on("close", gone);
    socket.on("error", () => {});
  });
  const listen = () => new Promise((resolve, reject) => { server.once("error", reject); server.listen(p, () => { server.off("error", reject); resolve(); }); });
  try {
    if (process.platform !== "win32") fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { await listen(); }
    catch (e) {
      if (e.code !== "EADDRINUSE" || process.platform === "win32" || (await alive(p))) throw e;
      fs.rmSync(p, { force: true }); // left behind by a core that did not shut down cleanly
      await listen();
    }
    if (process.platform !== "win32") fs.chmodSync(p, 0o600);
  } catch (e) {
    log(`native-messaging socket not opened (${e.code || e.message}); the WebSocket still works`);
    return null;
  }
  return {
    path: p,
    close: () => { server.close(); if (process.platform !== "win32") fs.rmSync(p, { force: true }); },
  };
}
