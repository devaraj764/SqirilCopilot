// The screen of an app (an editor) shown inside Sqiril's window. The app's web files are served to a sandboxed frame, and the frame can do only
// one thing outside itself: ask the panel to call that app's own tools (through `call` below). So an app's screen cannot see the panel's sign-in,
// reach the network, open other pages, or call another app: it is its own files plus a mailbox to its own tools.
//
//   open(id)            -> { url, name, opens, tools }   a link only this window can use: /app-screen/<random>/<page>; it lapses after 8 hours
//   serve(token, path)  -> { body, headers } | null      one file of the screen folder (never anything outside it)
//   call(id, tool, args)-> { ok, text, isError } | { ok:false, error }   a tool of this app that is switched on
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as apps from './apps.js';
import * as mcpServers from './mcp-servers.js';

const TTL = 8 * 3600 * 1000, MAX_LINKS = 20, RECHECK = 5000, MAX_FILE = 30 * 1024 * 1024, MAX_ARGS = 5 * 1024 * 1024;
const links = new Map(); // token -> { id, until, checked, screen }

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8',
};

// Sandboxed (no same origin, so no cookies or storage of Sqiril's), scripts only, nothing leaves except to its own files, and only Sqiril's window may frame it.
const CSP = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:",
  "connect-src 'self' data: blob:", "worker-src 'self' blob:", "frame-ancestors 'self'", "base-uri 'none'", "form-action 'none'", 'sandbox allow-scripts',
].join('; ');

/** A link to the screen of an installed app that is switched on, or a plain sentence saying why there is none. */
export function open(id) {
  const screen = apps.screenOf(String(id || ''));
  const now = Date.now();
  for (const [t, l] of links) if (l.until < now) links.delete(t);
  while (links.size >= MAX_LINKS) links.delete(links.keys().next().value);
  const token = crypto.randomBytes(24).toString('hex');
  links.set(token, { id: screen.id, until: now + TTL, checked: now, screen });
  return { url: `/app-screen/${token}/${screen.entry}`, name: screen.name, opens: screen.opens, tools: screen.tools };
}

/** One file of the screen folder for this link. Null for anything else: a lapsed link, a path out of the folder, a folder, a kind of file not served. */
export function serve(token, rel) {
  const l = links.get(String(token));
  const now = Date.now();
  if (!l || l.until < now) { links.delete(String(token)); return null; }
  if (now - l.checked > RECHECK) { // switched off, removed or withdrawn since: the link stops working
    try { l.screen = apps.screenOf(l.id); l.checked = now; } catch { links.delete(String(token)); return null; }
  }
  let r;
  try { r = decodeURIComponent(String(rel || '')); } catch { return null; }
  if (!r || r.includes('\0') || r.includes('\\') || r.split('/').some((p) => p === '..' || p === '.' || p === '')) return null;
  const type = TYPES[path.extname(r).toLowerCase()];
  if (!type) return null;
  let file;
  try {
    file = fs.realpathSync(path.resolve(l.screen.dir, r));
    if (!file.startsWith(l.screen.dir + path.sep)) return null;
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > MAX_FILE) return null;
    return { body: fs.readFileSync(file), headers: { 'content-type': type, 'content-security-policy': CSP, 'cache-control': 'no-cache', 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' } };
  } catch { return null; }
}

/** A tool of this app, called by its own screen (through the panel). Only the app's own tools that are switched on; the answer is the text as it is. */
export async function call(id, tool, args) {
  try {
    const screen = apps.screenOf(String(id || ''));
    const name = String(tool || '');
    if (!screen.tools.includes(name)) throw new Error(`${screen.name} has no tool called ${name || '(none)'} that is switched on.`);
    if (JSON.stringify(args ?? {}).length > MAX_ARGS) throw new Error('That is too much data to send to the app at once.');
    return { ok: true, ...(await mcpServers.callDirect(screen.serverId, name, args)) };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}

export const _forget = () => links.clear(); // for the tests
export const _recheckNow = () => { for (const l of links.values()) l.checked = 0; }; // for the tests: look again at once, instead of after a few seconds
