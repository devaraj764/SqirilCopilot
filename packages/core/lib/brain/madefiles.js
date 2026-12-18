// Files the Copilot makes or changes for the user (a rewritten resume, a cleaned-up spreadsheet, a report). They are always saved in
// Sqiril's own folder, <userData>/chat-files/made-files/, never in /tmp or next to the original: the original is left as it was and the new
// copy is a file of its own. Each one is reported to the chat as a card the user can open in the viewer.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { root, TEXT, MAX_BYTES } from './chatfiles.js';
import { mimeOf } from './mime.js';
import * as myfiles from './myfiles.js';
import * as office from './office.js';
import * as doctools from './doctools.js';

export const MY = 'my-files'; // marks a card whose file is in My files, not in a chat folder
export const CHAT = 'made-files'; // the "chat" these files belong to, so the viewer reads them like any attached file
export const dir = () => path.join(root(), CHAT);
const cleanName = (n) => path.basename(String(n || '').trim()).replace(/[^\w.\- ()]+/g, '_').replace(/^\.+/, '').slice(0, 100);
const MAX_TEXT = 5 * 1024 * 1024;

function save(name, buf) {
  if (buf.length > MAX_BYTES) throw new Error('That file would be larger than 25 MB.');
  const id = crypto.randomUUID();
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  const p = path.join(dir(), `${id}-${name}`);
  fs.writeFileSync(p, buf, { mode: 0o600 });
  return { id, name, size: buf.length, mime: mimeOf(name), path: p, chat: CHAT };
}

/** Create a file from text. Plain text types are written as they are; .docx is built from markdown and .xlsx from CSV. Returns the file record. */
export function make({ filename, content, buffer }) {
  const name = cleanName(filename);
  if (buffer) { if (!/\.(pdf|docx|xlsx|pptx|odt|ods|odp|html?|csv|md|txt)$/i.test(name ?? '')) throw new Error('Only a PDF or a converted document can be saved from bytes.'); return save(name, Buffer.from(buffer)); }
  if (!name) throw new Error('Give a file name with its extension, for example report.docx or list.csv.');
  return save(name, bytesFor(name, content));
}

/** The bytes of a file made from text: .docx built from markdown, .xlsx from CSV, any text type as it is. Throws a sentence otherwise. */
export function bytesFor(name, content) {
  const text = String(content ?? '');
  if (!text.trim()) throw new Error('The content is empty.');
  if (text.length > MAX_TEXT) throw new Error('The content is too long (5 MB at most).');
  if (/\.docx$/i.test(name)) return office.makeDocx(text);
  if (/\.xlsx$/i.test(name)) return office.makeXlsx(text);
  if (/\.(pptx|pdf|doc|xls|ppt)$/i.test(name)) throw new Error(`A ${name.split('.').pop()} file cannot be made from text here. Make a .docx (Word) or .md file instead, and tell the user the format is different.`);
  if (!TEXT.test(name)) throw new Error('Use a text file type (.txt, .md, .csv, .json, .html...) or .docx / .xlsx.');
  return Buffer.from(text, 'utf8');
}

/**
 * A file a script wrote into Sqiril's folder, made into a card for the chat. It must already be inside the folder (anything outside is
 * refused, so scripts cannot show or move the user's own files); a file in a sub-folder or with a plain name is moved to "<id>-<name>".
 */
export function adopt(p) {
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  const base = fs.realpathSync(dir());
  let real;
  try { real = fs.realpathSync(path.resolve(String(p || ''))); } catch { throw new Error(`No file at ${p}.`); }
  const rel = path.relative(base, real);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || rel.split(path.sep).includes('.original')) throw new Error(`Only a file inside ${dir()} can be shown. Write the result there.`);
  const st = fs.statSync(real);
  if (!st.isFile()) throw new Error('That is a folder, not a file.');
  if (st.size > MAX_BYTES) throw new Error('That file is larger than 25 MB.');
  const m = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-(.+)$/i.exec(path.basename(real));
  if (m && path.dirname(real) === base) return { id: m[1], name: m[2], size: st.size, mime: mimeOf(m[2]), path: real, chat: CHAT };
  const name = cleanName(path.basename(real));
  if (!name) throw new Error('That file name cannot be used.');
  const id = crypto.randomUUID(), to = path.join(base, `${id}-${name}`);
  fs.renameSync(real, to);
  return { id, name, size: st.size, mime: mimeOf(name), path: to, chat: CHAT };
}

/** The displayed name of a stored attachment: "<uuid>-resume.docx" is "resume.docx". */
const shown = (base) => base.replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i, '');

/**
 * Where a file the Copilot is asked to change lives. "made": one it made itself (changing it in place is fine, it is the Copilot's own).
 * "my": a file the user keeps in My files; "chat": one the user attached to a chat. Those two are the user's originals. "other": anything else
 * (a path on the computer): never written to, a copy is the only option.
 */
export function origin(p) {
  let real;
  try { real = fs.realpathSync(path.resolve(String(p || ''))); } catch { return { kind: 'other', path: String(p || '') }; }
  const inside = (base) => { try { const r = path.relative(fs.realpathSync(base), real); return !!r && !r.startsWith('..') && !path.isAbsolute(r) && !r.split(path.sep).includes('.original'); } catch { return false; } };
  if (inside(dir())) return { kind: 'made', path: real };
  const mine = myfiles.owns(real);
  if (mine) return { kind: 'my', path: real, id: mine.id };
  if (inside(root())) return { kind: 'chat', path: real };
  return { kind: 'other', path: real };
}

/** Write new bytes over a stored file (the Copilot's own, a My files file or a chat attachment). The version before the first change is
 *  kept in .original/ next to it, so the viewer can always show the first version. Returns the card for the chat. */
export function overwrite(o, buf) {
  if (o.kind === 'my') { const r = myfiles.overwrite(o.path, buf); return { id: r.id, name: r.name, size: r.size, mime: mimeOf(r.name), path: o.path, chat: MY }; }
  if (o.kind !== 'made' && o.kind !== 'chat') throw new Error('Only a stored file can be changed in place.');
  if (buf.length > MAX_BYTES) throw new Error('That file would be larger than 25 MB.');
  const base = path.basename(o.path), keep = path.join(path.dirname(o.path), '.original');
  fs.mkdirSync(keep, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(path.join(keep, base))) fs.copyFileSync(o.path, path.join(keep, base));
  fs.writeFileSync(o.path, buf, { mode: 0o600 });
  const m = /^([\w-]{36})-(.+)$/.exec(base);
  return { id: m ? m[1] : base, name: m ? m[2] : base, size: buf.length, mime: mimeOf(m ? m[2] : base), path: o.path, chat: path.basename(path.dirname(o.path)) };
}

/** A script's result (a file in the made-files folder) put over the original it was made from, the made file then removed. */
export function replaceOriginal(madePath, originalPath) {
  const o = origin(originalPath);
  if (o.kind !== 'my' && o.kind !== 'chat') throw new Error('Only a file in My files or one attached to a chat can be replaced.');
  const made = origin(madePath);
  if (made.kind !== 'made') throw new Error(`The result must be a file inside ${dir()}.`);
  const card = overwrite(o, fs.readFileSync(made.path));
  try { fs.rmSync(made.path, { force: true }); } catch { /* left behind, harmless */ }
  return card;
}

// The copy made of each source file, so editing it again changes that copy instead of making another one (kept until Sqiril is closed).
const copies = new Map();
/** The copy already made of this file, if it still exists. */
/** Remember that `made` is the copy of `src` for this task, so later changes update it instead of copying again. */
export function rememberCopy(src, made) { copies.set(src, made); }

export function copyOf(p) {
  const c = copies.get(p);
  if (c && fs.existsSync(c)) return c;
  copies.delete(p);
  return '';
}

/** The new bytes of a file after the changes. Throws a sentence the Copilot can act on. Returns { name, buf, done, missing }. */
function change(srcPath, changes) {
  const name = cleanName(shown(path.basename(srcPath))) || 'file';
  if (/\.pdf$/i.test(name)) throw new Error('edit_file cannot change a PDF. For a real edit of the PDF itself call document_tools (it asks the user once to set up PDF tools, then you run a short script). Or read its text and use write_file to make a Word (.docx) file instead.');
  const buf = fs.readFileSync(srcPath);
  if (office.editable(name)) {
    const r = office.edit(name, buf, changes);
    if (!r.buf) throw new Error(`None of those texts were found in ${name}. They must match the text exactly as it is in the file (read it first). Missing: ${r.missing.map((m) => JSON.stringify(m.slice(0, 60))).join(', ')}`);
    return { name, buf: r.buf, done: r.done, missing: r.missing };
  }
  if (!TEXT.test(name) || buf.subarray(0, 4096).includes(0)) throw new Error(`${name} is not a type this tool can change. It works on text files, Word, Excel and PowerPoint.`);
  let text = buf.toString('utf8'); const done = [], missing = [];
  for (const c of Array.isArray(changes) ? changes : []) {
    if (!c || typeof c.find !== 'string' || !c.find) continue;
    if (text.includes(c.find)) { text = text.split(c.find).join(String(c.replace ?? '')); done.push(c.find); } else missing.push(c.find);
  }
  if (!done.length) throw new Error(`None of those texts were found in ${name}. They must match exactly.`);
  return { name, buf: Buffer.from(text, 'utf8'), done, missing };
}

/**
 * Change the text of an existing file. mode "copy" saves the result as a new file in Sqiril's folder and leaves the source as it is;
 * mode "original" writes it over the source, which must be one of the Copilot's own files, a My files file or a chat attachment.
 * The source is read from where it is (an attached file, a My files file or any file the user may share with the Copilot).
 * Returns { file, done, missing }; throws a sentence the Copilot can act on.
 */
export function edit({ path: from, changes, mode = 'copy' }) {
  const src = myfiles.findPath(from);
  if (src.error) throw new Error(src.error);
  const prior = mode === 'copy' ? copyOf(src.path) : '';
  const r = change(prior || src.path, changes); // a copy made earlier keeps the earlier edits and is changed again, not copied again
  if (prior) return { file: overwrite(origin(prior), r.buf), done: r.done, missing: r.missing };
  if (mode === 'original') return { file: overwrite(origin(src.path), r.buf), done: r.done, missing: r.missing };
  const file = save(r.name, r.buf);
  copies.set(src.path, file.path);
  return { file, done: r.done, missing: r.missing };
}
