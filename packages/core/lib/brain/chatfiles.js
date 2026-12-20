// Files attached to a chat message with the paperclip (like ChatGPT): they belong to that chat, not to "My files". Each is saved under
// <userData>/chat-files/<chatId>/<id>-<name> so the Copilot can be told the exact path and never has to search for it, and so the chat can
// show it again later. Small text files also come back with their contents, so the Copilot can read them without running a command.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { app } from '../base/app-shim.js';
import { mimeOf } from './mime.js';
import { extract, readable } from './extract.js';
import { structure } from './office-view.js';
import { apply, editable } from './office.js';

export const MAX_BYTES = 25 * 1024 * 1024;
export const MAX_PER_MESSAGE = 10;
export const MAX_INLINE = 40 * 1024; // how much of a text file is returned with it
export const TEXT = /\.(txt|md|markdown|csv|tsv|json|jsonl|log|xml|html?|ya?ml|toml|ini|cfg|conf|js|mjs|cjs|ts|tsx|jsx|py|rb|go|rs|java|kt|c|h|cpp|hpp|cs|php|sh|sql|css|scss|srt|vtt|tex)$/i;

export const root = () => path.join(app.getPath('userData'), 'chat-files');
const okChat = (s) => /^[\w-]{8,64}$/.test(String(s));
const dirOf = (chatId) => path.join(root(), String(chatId));
const cleanName = (n) => path.basename(String(n || 'file')).replace(/[^\w.\- ()]+/g, '_').replace(/^\.+/, '').slice(0, 120) || 'file';

/** Save the files of one message: [{ name, data (base64) }]. Returns { ok, files: [{ id, name, size, mime, path, text?, truncated? }], errors }. */
export function add(chatId, list) {
  if (!okChat(chatId)) return { ok: false, files: [], errors: ['Start the chat first.'] };
  const files = [], errors = [];
  const items = Array.isArray(list) ? list : [];
  if (items.length > MAX_PER_MESSAGE) errors.push(`Only ${MAX_PER_MESSAGE} files can go with one message; the rest were left out.`);
  for (const [from, f] of items.slice(0, MAX_PER_MESSAGE).entries()) {
    const name = cleanName(f?.name);
    try {
      const buf = Buffer.from(String(f?.data || ''), 'base64');
      if (buf.length > MAX_BYTES) throw new Error(`${name} is larger than ${MAX_BYTES / 1024 / 1024} MB.`);
      if (!buf.length) throw new Error(`${name} is empty.`);
      const id = crypto.randomUUID();
      fs.mkdirSync(dirOf(chatId), { recursive: true, mode: 0o700 });
      const p = path.join(dirOf(chatId), `${id}-${name}`);
      fs.writeFileSync(p, buf, { mode: 0o600 });
      const out = { id, from, name, size: buf.length, mime: mimeOf(name), path: p }; // `from`: its place in the list that was sent
      if (TEXT.test(name) && !buf.subarray(0, 4096).includes(0)) {
        out.text = buf.subarray(0, MAX_INLINE).toString('utf8');
        if (buf.length > MAX_INLINE) out.truncated = true;
      }
      else if (readable(name)) { // PDF, Word, Excel, PowerPoint: pull the text out now, so the Copilot reads it instead of needing a tool for it
        const x = extract(name, p);
        if (x?.text !== undefined) { out.text = x.text.slice(0, MAX_INLINE); out.extracted = true; if (x.truncated || x.text.length > MAX_INLINE) out.truncated = true; }
        else if (x?.note) out.note = x.note;
      }
      files.push(out);
    } catch (e) { errors.push(String(e.message || e)); }
  }
  return { ok: files.length > 0, files, errors };
}

/** Where one chat's file is on disk (attached, or made by the Copilot), for an app that opens it, or null. Only a file of this chat, found by its id. */
export function pathOf(chatId, id) {
  if (!okChat(chatId) || !/^[\w-]{36}$/.test(String(id))) return null;
  try {
    const name = fs.readdirSync(dirOf(chatId)).find((n) => n.startsWith(id + '-'));
    if (!name) return null;
    const p = path.join(dirOf(chatId), name);
    return fs.statSync(p).isFile() ? { path: fs.realpathSync(p), name: name.slice(id.length + 1) } : null;
  } catch { return null; }
}

/** The bytes of one attached file, for showing it in the chat again. Only a file of this chat, found by its id. */
export function read(chatId, id) {
  if (!okChat(chatId) || !/^[\w-]{36}$/.test(String(id))) return { ok: false, error: 'No such file.' };
  try {
    const name = fs.readdirSync(dirOf(chatId)).find((n) => n.startsWith(id + '-'));
    if (!name) return { ok: false, error: 'This file is no longer stored.' };
    const buf = fs.readFileSync(path.join(dirOf(chatId), name));
    const shown = name.slice(id.length + 1);
    const out = { ok: true, name: shown, size: buf.length, mime: mimeOf(shown), data: buf.toString('base64') };
    if (readable(shown) && !/\.pdf$/i.test(shown)) { const f = path.join(dirOf(chatId), name), x = extract(shown, f); if (x?.text) out.preview = x.text; const d = structure(shown, f); if (d) out.doc = d; }
    return out;
  } catch { return { ok: false, error: 'This file is no longer stored.' }; }
}

/** Take back a file that was attached but not sent. */
export function remove(chatId, id) {
  if (!okChat(chatId) || !/^[\w-]{36}$/.test(String(id))) return;
  for (const d of [dirOf(chatId), path.join(dirOf(chatId), '.original')]) { // the file, and the first version kept when it was edited
    try { for (const n of fs.readdirSync(d)) if (n.startsWith(id + '-')) fs.rmSync(path.join(d, n), { force: true }); } catch { /* already gone */ }
  }
}

/** The folder a chat's files are in (made-files for the ones the Copilot made), for "show in folder". */
export const folderOf = (chatId) => (okChat(chatId) ? dirOf(chatId) : '');

/** Every stored chat file, attached or made, newest first: [{ chatId, id, name, size, at }]. */
export function listAll() {
  const found = [];
  try {
    for (const c of fs.readdirSync(root(), { withFileTypes: true })) {
      if (!c.isDirectory() || !okChat(c.name)) continue;
      for (const n of fs.readdirSync(path.join(root(), c.name))) {
        const m = /^([\w-]{36})-(.+)$/.exec(n);
        if (!m) continue;
        try { const st = fs.statSync(path.join(root(), c.name, n)); if (st.isFile()) found.push({ chatId: c.name, id: m[1], name: m[2], size: st.size, at: st.mtimeMs }); } catch { /* removed meanwhile */ }
      }
    }
  } catch { /* no attachments yet */ }
  return found.sort((a, b) => b.at - a.at);
}

/** When a chat is deleted, so are its attachments. */
export function removeChat(chatId) {
  if (!okChat(chatId)) return;
  try { fs.rmSync(dirOf(chatId), { recursive: true, force: true }); } catch { /* already gone */ }
}

/** Save the text the user edited in the viewer. Only text files of this chat, and only inside Sqiril's folder. The file as it was when first
 *  edited is kept once in .original/ next to it. */
export function save(chatId, id, text) {
  if (!okChat(chatId) || !/^[\w-]{36}$/.test(String(id))) return { ok: false, error: 'No such file.' };
  try {
    const name = fs.readdirSync(dirOf(chatId)).find((n) => n.startsWith(id + '-'));
    if (!name || !TEXT.test(name)) return { ok: false, error: 'Only text files can be edited here.' };
    const buf = Buffer.from(String(text ?? ''), 'utf8');
    if (buf.length > MAX_BYTES) return { ok: false, error: 'That is too large to save.' };
    const p = path.join(dirOf(chatId), name), keep = path.join(dirOf(chatId), '.original');
    fs.mkdirSync(keep, { recursive: true, mode: 0o700 });
    if (!fs.existsSync(path.join(keep, name))) fs.copyFileSync(p, path.join(keep, name));
    fs.writeFileSync(p, buf, { mode: 0o600 });
    return { ok: true, size: buf.length };
  } catch { return { ok: false, error: 'This file is no longer stored.' }; }
}

/** Save an edited Word, Excel or PowerPoint file (see office.apply for `payload`) over the stored copy; the first version is kept in .original/. */
export function saveOffice(chatId, id, payload) {
  if (!okChat(chatId) || !/^[\w-]{36}$/.test(String(id))) return { ok: false, error: 'No such file.' };
  try {
    const name = fs.readdirSync(dirOf(chatId)).find((n) => n.startsWith(id + '-'));
    if (!name || !editable(name)) return { ok: false, error: 'Only Word, Excel and PowerPoint files can be edited here.' };
    const p = path.join(dirOf(chatId), name);
    const r = apply(name, fs.readFileSync(p), payload);
    if (!r.buf) return { ok: false, error: 'None of the changes could be applied: the file no longer has that text.' };
    if (r.buf.length > MAX_BYTES) return { ok: false, error: 'That is too large to save.' };
    const keep = path.join(dirOf(chatId), '.original');
    fs.mkdirSync(keep, { recursive: true, mode: 0o700 });
    if (!fs.existsSync(path.join(keep, name))) fs.copyFileSync(p, path.join(keep, name));
    fs.writeFileSync(p, r.buf, { mode: 0o600 });
    return { ok: true, size: r.buf.length, missing: r.missing ?? [] };
  } catch (e) { return { ok: false, error: e?.message || 'Could not save the file.' }; }
}

/** Files that can be attached again: the ones the user keeps in My files, and those from earlier chats or made by the Copilot, newest first. */
export function recent(my = [], limit = 40) {
  const out = my.filter((f) => !f.missing).map((f) => ({ ref: `my:${f.id}`, name: f.name, size: f.size, at: f.added || 0, from: 'My files', note: f.note || '' }));
  const found = [];
  try {
    for (const c of fs.readdirSync(root(), { withFileTypes: true })) {
      if (!c.isDirectory() || !okChat(c.name)) continue;
      for (const n of fs.readdirSync(path.join(root(), c.name))) {
        const m = /^([\w-]{36})-(.+)$/.exec(n);
        if (!m) continue;
        try { const st = fs.statSync(path.join(root(), c.name, n)); if (st.isFile()) found.push({ ref: `chat:${c.name}/${m[1]}`, name: m[2], size: st.size, at: st.mtimeMs, from: c.name === 'made-files' ? 'Made by the Copilot' : 'Earlier chat', note: '' }); } catch { /* gone */ }
      }
    }
  } catch { /* no attachments yet */ }
  return [...out, ...found.sort((a, b) => b.at - a.at)].slice(0, limit + out.length);
}

/** Attach a file that is already stored (a ref from recent()) to this chat: it is copied into the chat's own folder and read like a new one. */
export function attach(chatId, refs, myBytes) {
  const list = [], errors = [];
  for (const ref of (Array.isArray(refs) ? refs : []).slice(0, MAX_PER_MESSAGE)) {
    try {
      const r = String(ref);
      let name, buf;
      if (r.startsWith('my:')) { const f = myBytes(r.slice(3)); if (!f?.ok) throw new Error(f?.error || 'That file is gone.'); name = f.name; buf = Buffer.from(f.data, 'base64'); }
      else {
        const m = /^chat:([\w-]{8,64})\/([\w-]{36})$/.exec(r);
        if (!m) throw new Error('That file is gone.');
        const f = read(m[1], m[2]); if (!f.ok) throw new Error(f.error); name = f.name; buf = Buffer.from(f.data, 'base64');
      }
      list.push({ name, data: buf.toString('base64') });
    } catch (e) { errors.push(String(e.message || e)); }
  }
  const r = add(chatId, list);
  return { ...r, errors: [...errors, ...r.errors] };
}
