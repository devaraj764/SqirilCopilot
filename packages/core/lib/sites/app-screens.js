// The screen of an app (an editor) shown inside Sqiril's window. The app's web files are served to a sandboxed frame, and the frame can do only
// one thing outside itself: ask the panel to call that app's own tools (through `call` below). So an app's screen cannot see the panel's sign-in,
// reach the network, open other pages, or call another app: it is its own files plus a mailbox to its own tools.
//
//   open(id, ref?)      -> { url, name, opens, tools, file? }   a link only this window can use: /app-screen/<random>/<page>; it lapses after 8 hours.
//                          With `ref` (my:<id> or chat:<chat>/<id>, a file of the Files page) the screen is also told which file to open: { path, name }
//   serve(token, path)  -> { body, headers } | null      one file of the screen folder (never anything outside it)
//   call(id, tool, args)-> { ok, text, isError } | { ok:false, error }   a tool of this app that is switched on
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as apps from './apps.js';
import * as mcpServers from './mcp-servers.js';
import * as myfiles from '../brain/myfiles.js';
import * as chatfiles from '../brain/chatfiles.js';
import * as madefiles from '../brain/madefiles.js';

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

/**
 * The file of the Files page that a ref names, for an app to open: { path, name }, or a plain sentence (thrown) saying why it cannot be.
 * The ref is one of Sqiril's own (my:<id>, chat:<chat>/<id>), never a path, so a screen cannot be pointed at any other file; and the app must be
 * one that opens this kind of file and has been given the folder the file is in.
 */
/** The Files page folder a ref lives in, when it is one an app may be given ({ folder, label }): My files, or the files the Copilot made. A chat's attachment: null. */
function sqirilFolderOf(ref) {
  if (/^my:[\w-]{1,40}$/.test(String(ref))) return { folder: myfiles.folder(), label: 'My files' };
  if (/^chat:made-files\/[\w-]{36}$/.test(String(ref))) return { folder: madefiles.dir(), label: 'the files the Copilot made' };
  return null;
}

/** A file the app's own page showed in its file manager: at:<full path>. The app must already reach it (the check below), so this names nothing the app was not given. */
function fileAt(ref) {
  const p = String(ref).slice(3);
  if (!p || p.length > 4096 || /\0/.test(p) || !path.isAbsolute(p)) return null;
  try { const r = fs.realpathSync(p); return fs.statSync(r).isFile() ? { path: r, name: path.basename(r) } : null; } catch { return null; }
}

export function fileFor(screen, ref) {
  const my = /^my:([\w-]{1,40})$/.exec(String(ref)), ch = /^chat:([\w-]{8,64})\/([\w-]{36})$/.exec(String(ref));
  const f = my ? myfiles.pathOf(my[1]) : ch ? chatfiles.pathOf(ch[1], ch[2]) : /^at:/.test(String(ref)) ? fileAt(ref) : null;
  if (!f) throw new Error('That file is not there any more.');
  const ext = path.extname(f.name).toLowerCase();
  if (!screen.opens.includes(ext)) throw new Error(`${screen.name} does not open ${ext || 'this kind of'} files.`);
  if (!apps.reaches(screen.id, f.path)) {
    const home = sqirilFolderOf(ref); // when the file is in one of the Files page's folders, the window can offer to add it (grantFolder)
    throw Object.assign(new Error(`${screen.name} cannot reach this file yet. ${home ? `It has not been given ${home.label}.` : 'Open its page under Apps, choose Folders, and add the folder the file is in.'}`), home ? { grant: { label: home.label } } : {});
  }
  return { path: f.path, name: f.name };
}

/** Give an app the Files page folder a file is in (My files, or the files the Copilot made), so it can open that file. Only those two; on the person's say-so in the window. */
export async function grantFolder(id, ref) {
  const screen = apps.screenOf(String(id || ''));
  const home = sqirilFolderOf(ref);
  if (!home) throw new Error('Only the folders behind the Files page can be added this way.');
  const have = apps.list().find((a) => a.id === screen.id)?.folders ?? [];
  await apps.setFolders(screen.id, [...new Set([...have, home.folder])]);
  return { label: home.label };
}

/** A link to the screen of an installed app that is switched on, or a plain sentence saying why there is none. */
export function open(id, ref) {
  const screen = apps.screenOf(String(id || ''));
  const file = ref ? fileFor(screen, ref) : undefined;
  const now = Date.now();
  for (const [t, l] of links) if (l.until < now) links.delete(t);
  while (links.size >= MAX_LINKS) links.delete(links.keys().next().value);
  const token = crypto.randomBytes(24).toString('hex');
  links.set(token, { id: screen.id, until: now + TTL, checked: now, screen });
  return { url: `/app-screen/${token}/${screen.entry}`, name: screen.name, opens: screen.opens, tools: screen.tools, ...(file ? { file } : {}) };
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
