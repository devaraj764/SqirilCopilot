// "My files": files the user keeps in Sqiril (resume, ID photo, cover letter...) so the Copilot can attach the right one when a
// page asks for an upload. Each file is copied into <userData>/my-files/ and listed in index.json with a label and a note that
// tells the AI what it is for. The AI sees names and notes only (never the contents) and attaches a file only after the user
// approves it (the upload_file tool).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { app } from '../base/app-shim.js';
import * as kb from './knowledge.js';
import { root as chatFilesRoot } from './chatfiles.js';
import { mimeOf } from './mime.js';
import { extract, readable } from './extract.js';
import { structure } from './office-view.js';
import { apply, editable } from './office.js';

// Text files are also kept as Brain documents (searchable, readable by the Copilot). Other files (PDF, Word, images) stay files only.
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|html?|xml|ya?ml|log|rtf)$/i;
const MAX_TEXT = 200 * 1024;
export const MAX_BYTES = 25 * 1024 * 1024;
const MAX_FILES = 100;
const dir = () => path.join(app.getPath('userData'), 'my-files');
const indexFile = () => path.join(dir(), 'index.json');
const clean = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

function read() {
  try { const j = JSON.parse(fs.readFileSync(indexFile(), 'utf8')); return (Array.isArray(j.files) ? j.files : []).filter((f) => f && f.id && f.stored); } catch { return []; }
}
function write(list) {
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(indexFile(), JSON.stringify({ files: list }, null, 2));
}
const exists = (f) => fs.existsSync(path.join(dir(), f.stored));
const view = (f) => ({ id: f.id, inBrain: !!f.kbId, label: f.label, note: f.note || '', name: f.name, size: f.size, added: f.added, missing: !exists(f) });

export const list = () => read().map(view);

/** Where one stored file is on disk, for an app that opens it, or null. The id must be one of the stored files: no path comes from outside. */
export function pathOf(id) {
  const f = read().find((x) => x.id === String(id));
  if (!f) return null;
  const p = path.join(dir(), f.stored);
  try { return fs.statSync(p).isFile() ? { path: fs.realpathSync(p), name: f.name } : null; } catch { return null; }
}

/** The bytes of one stored file, for the viewer in the control panel. The id must be one of the stored files: no path comes from outside. */
export function readFile(id) {
  const f = read().find((x) => x.id === String(id));
  if (!f) return { ok: false, error: 'No such file.' };
  const p = path.join(dir(), f.stored);
  try {
    const buf = fs.readFileSync(p);
    const out = { ok: true, name: f.name, size: buf.length, mime: mimeOf(f.name), data: buf.toString('base64') };
    if (readable(f.name) && !/\.pdf$/i.test(f.name)) { const x = extract(f.name, p); if (x?.text) out.preview = x.text; const d = structure(f.name, p); if (d) out.doc = d; }
    return out;
  } catch { return { ok: false, error: 'The stored file is missing. Remove it and add it again.' }; }
}

/** Save text the user edited in the viewer, into the stored copy (inside Sqiril's folder). The first version is kept in .original/. */
export function saveText(id, text) {
  const f = read().find((x) => x.id === String(id));
  if (!f) return { ok: false, error: 'No such file.' };
  if (!TEXT_EXT.test(f.name)) return { ok: false, error: 'Only text files can be edited here.' };
  const buf = Buffer.from(String(text ?? ''), 'utf8');
  if (buf.length > MAX_BYTES) return { ok: false, error: 'That is too large to save.' };
  try {
    const p = path.join(dir(), f.stored), keep = path.join(dir(), '.original');
    fs.mkdirSync(keep, { recursive: true, mode: 0o700 });
    if (!fs.existsSync(path.join(keep, f.stored)) && fs.existsSync(p)) fs.copyFileSync(p, path.join(keep, f.stored));
    fs.writeFileSync(p, buf, { mode: 0o600 });
    const all = read(), e = all.find((x) => x.id === f.id);
    e.size = buf.length;
    if (e.kbId) { try { kb.remove(e.kbId); } catch { /* already gone */ } e.kbId = 0; }
    if (buf.length <= MAX_TEXT) { try { e.kbId = kb.add({ kind: 'doc', title: f.name, content: text, source: 'file' }); } catch { /* stays a file only */ } }
    write(all);
    return { ok: true, size: buf.length };
  } catch { return { ok: false, error: 'Could not save the file.' }; }
}

/** Save an edited Word, Excel or PowerPoint file (see office.apply for `payload`) over the stored copy; the first version is kept in .original/. */
export function saveOffice(id, payload) {
  const f = read().find((x) => x.id === String(id));
  if (!f) return { ok: false, error: 'No such file.' };
  if (!editable(f.name)) return { ok: false, error: 'Only Word, Excel and PowerPoint files can be edited here.' };
  try {
    const p = path.join(dir(), f.stored), keep = path.join(dir(), '.original');
    const r = apply(f.name, fs.readFileSync(p), payload);
    if (!r.buf) return { ok: false, error: 'None of the changes could be applied: the file no longer has that text.' };
    if (r.buf.length > MAX_BYTES) return { ok: false, error: 'That is too large to save.' };
    fs.mkdirSync(keep, { recursive: true, mode: 0o700 });
    if (!fs.existsSync(path.join(keep, f.stored))) fs.copyFileSync(p, path.join(keep, f.stored));
    fs.writeFileSync(p, r.buf, { mode: 0o600 });
    const all = read(); all.find((x) => x.id === f.id).size = r.buf.length; write(all);
    return { ok: true, size: r.buf.length, missing: r.missing ?? [] };
  } catch (e) { return { ok: false, error: e?.message || 'Could not save the file.' }; }
}

/** The My files entry whose stored copy is this exact path (a real path), or null. */
export function owns(real) {
  try {
    const base = fs.realpathSync(dir());
    if (path.dirname(real) !== base) return null;
    const f = read().find((x) => x.stored === path.basename(real));
    return f ? { id: f.id, name: f.name } : null;
  } catch { return null; }
}

/** Replace the stored copy of a My files file with new bytes (the Copilot editing the original the user chose to change). The first
 *  version is kept in .original/; a text file is re-indexed in the Brain like a save from the viewer. */
export function overwrite(real, buf) {
  const f = owns(real);
  if (!f) throw new Error('That is not a file in My files.');
  if (buf.length > MAX_BYTES) throw new Error('That would be larger than 25 MB.');
  const keep = path.join(dir(), '.original');
  fs.mkdirSync(keep, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(path.join(keep, path.basename(real)))) fs.copyFileSync(real, path.join(keep, path.basename(real)));
  fs.writeFileSync(real, buf, { mode: 0o600 });
  const all = read(), e = all.find((x) => x.id === f.id);
  e.size = buf.length;
  if (e.kbId) { try { kb.remove(e.kbId); } catch { /* already gone */ } e.kbId = 0; }
  if (TEXT_EXT.test(e.name) && buf.length <= MAX_TEXT) { try { e.kbId = kb.add({ kind: 'doc', title: e.name, content: buf.toString('utf8'), source: 'file' }); } catch { /* stays a file only */ } }
  write(all);
  return { id: f.id, name: f.name, size: buf.length };
}

/** Copy a file in. The label defaults to the file name without its extension. */
export function add(src, { label, note } = {}) {
  const st = fs.statSync(src);
  if (!st.isFile()) throw new Error('That is not a file.');
  if (st.size > MAX_BYTES) throw new Error(`${path.basename(src)} is larger than ${MAX_BYTES / 1024 / 1024} MB.`);
  const all = read();
  if (all.length >= MAX_FILES) throw new Error(`You can keep up to ${MAX_FILES} files.`);
  const name = path.basename(src).replace(/[^\w.\- ()]+/g, '_').slice(0, 120) || 'file';
  const id = crypto.randomBytes(4).toString('hex');
  const stored = `${id}-${name}`;
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  fs.copyFileSync(src, path.join(dir(), stored));
  try { fs.chmodSync(path.join(dir(), stored), 0o600); } catch { /* not supported on this system */ }
  let kbId = 0;
  if (TEXT_EXT.test(name) && st.size <= MAX_TEXT) {
    try { kbId = kb.add({ kind: 'doc', title: name, content: fs.readFileSync(src, 'utf8'), source: 'file' }); } catch { /* empty or unreadable: stays a file only */ }
  }
  const entry = { id, kbId, label: clean(label, 60) || name.replace(/\.[^.]+$/, ''), note: clean(note, 200), name, stored, size: st.size, added: Date.now() };
  all.push(entry); write(all);
  return view(entry);
}

export function update(id, { label, note }) {
  const all = read(), f = all.find((x) => x.id === id);
  if (!f) throw new Error('No such file.');
  if (label !== undefined) f.label = clean(label, 60) || f.label;
  if (note !== undefined) f.note = clean(note, 200);
  write(all);
}

export function remove(id) {
  const all = read(), f = all.find((x) => x.id === id);
  if (!f) return;
  for (const p of [path.join(dir(), f.stored), path.join(dir(), '.original', f.stored)]) { try { fs.rmSync(p, { force: true }); } catch { /* already gone */ } }
  if (f.kbId) { try { kb.remove(f.kbId); } catch { /* the document is already gone */ } }
  write(all.filter((x) => x.id !== id));
}

const BLOCKED_DIRS = /^(\/etc|\/proc|\/sys|\/dev|\/root|\/var\/lib|[a-z]:\\windows|[a-z]:\\programdata)(\/|\\|$)/i;
const BLOCKED_NAMES = /(^\.env|id_(rsa|dsa|ecdsa|ed25519)|\.(pem|key|p12|pfx|kdbx|keystore|ppk)$|^(token|credentials|secrets?)(\.|$)|^known_hosts$|^authorized_keys$|\.sqlite3?$|^cookies$|^login data$)/i;
/** A file anywhere on this computer, for a one-off upload the user approves by its full path. Returns { label, name, path, size } or { error }.
 *  Refuses folders, hidden folders (.ssh, .config, .aws, ...), system folders, key and password files, and anything over MAX_BYTES. */
export function findPath(p) {
  let want = String(p || '').trim();
  if (!want) return { error: 'No path given.' };
  if (want === '~' || want.startsWith('~/') || want.startsWith('~\\')) want = path.join(os.homedir(), want.slice(1));
  if (!path.isAbsolute(want)) return { error: 'Give the full path of the file (for example /home/you/Documents/invoice.pdf).' };
  let real;
  try { real = fs.realpathSync(want); } catch { return { error: `No file at ${want}.` }; }
  const st = fs.statSync(real);
  if (!st.isFile()) return { error: 'That is a folder, not a file.' };
  if (st.size > MAX_BYTES) return { error: `${path.basename(real)} is larger than ${MAX_BYTES / 1024 / 1024} MB.` };
  const parts = real.split(/[\\/]/).filter(Boolean);
  const mine = path.join(os.homedir(), '.sqiril-copilot');
  const attached = chatFilesRoot() + path.sep; // files the user attached in the chat sit in a hidden folder but are theirs to upload
  if (!real.startsWith(attached) && (real.startsWith(mine) || parts.slice(0, -1).some((x) => x.startsWith('.'))) || BLOCKED_DIRS.test(real) || BLOCKED_NAMES.test(path.basename(real))) return { error: 'Sqiril does not attach files from that location (hidden or system folders, keys and passwords). Ask the user to add the file to My files if it is really meant.' };
  return { label: path.basename(real), name: path.basename(real), path: real, size: st.size };
}

/** Find a file by id, label or file name (case does not matter). Returns { ...view, path } or null. */
export function find(key) {
  const k = clean(key, 120).toLowerCase();
  if (!k) return null;
  const all = read();
  const f = all.find((x) => x.id === k) || all.find((x) => x.label.toLowerCase() === k) || all.find((x) => x.name.toLowerCase() === k)
    || all.find((x) => x.label.toLowerCase().includes(k) || x.name.toLowerCase().includes(k));
  return f && exists(f) ? { ...view(f), path: path.join(dir(), f.stored) } : null;
}

export const folder = () => { fs.mkdirSync(dir(), { recursive: true, mode: 0o700 }); return dir(); };

/** For the AI: one line per file. */
export const describeAll = () => list().filter((f) => !f.missing).map((f) => `- ${f.label} (${f.name}, ${Math.max(1, Math.round(f.size / 1024))} KB)${f.note ? ': ' + f.note : ''}`).join('\n');
