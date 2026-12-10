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
  try { fs.rmSync(path.join(dir(), f.stored), { force: true }); } catch { /* already gone */ }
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
  if (real.startsWith(mine) || parts.slice(0, -1).some((x) => x.startsWith('.')) || BLOCKED_DIRS.test(real) || BLOCKED_NAMES.test(path.basename(real))) return { error: 'Sqiril does not attach files from that location (hidden or system folders, keys and passwords). Ask the user to add the file to My files if it is really meant.' };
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
