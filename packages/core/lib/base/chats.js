// Saved chats, stored in sqiril.db, and the folders people sort them into.
import crypto from 'node:crypto';
import { getDb } from './db.js';

const COLS = 'id, title, updated, folder';
export const list = () => getDb().prepare(`SELECT ${COLS} FROM chats ORDER BY updated DESC LIMIT 200`).all();
export function get(id) {
  const r = getDb().prepare('SELECT messages FROM chats WHERE id = ?').get(String(id));
  try { return r ? JSON.parse(r.messages) : null; } catch { return null; }
}
// Saving never touches the folder: a chat stays where it was put while it keeps getting messages.
// `folder` only applies when the chat is first saved (a chat started inside a folder); an unknown folder is ignored.
export function save({ id, title, messages, folder }) {
  if (!id || !Array.isArray(messages)) return;
  const db = getDb();
  const f = folder && db.prepare('SELECT 1 FROM chat_folders WHERE id = ?').get(String(folder)) ? String(folder) : '';
  db.prepare('INSERT INTO chats(id, title, updated, messages, folder) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, updated=excluded.updated, messages=excluded.messages')
    .run(String(id), String(title || 'New chat').slice(0, 120), Date.now(), JSON.stringify(messages), f);
}
export const remove = (id) => { getDb().prepare('DELETE FROM chats WHERE id = ?').run(String(id)); };
export function search(q) {
  const l = '%' + String(q).replace(/[\\%_]/g, '\\$&') + '%';
  return getDb().prepare(`SELECT ${COLS} FROM chats WHERE title LIKE ? ESCAPE '\\' OR messages LIKE ? ESCAPE '\\' ORDER BY updated DESC LIMIT 200`).all(l, l);
}

// ---- Folders
const cleanName = (n) => String(n ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
export const folders = () => getDb().prepare('SELECT f.id, f.name, (SELECT count(*) FROM chats c WHERE c.folder = f.id) AS n FROM chat_folders f ORDER BY lower(f.name)').all();
export function createFolder(name) {
  const n = cleanName(name);
  if (!n) return { ok: false, error: 'Give the folder a name' };
  if (getDb().prepare('SELECT 1 FROM chat_folders WHERE lower(name) = lower(?)').get(n)) return { ok: false, error: 'A folder with that name already exists' };
  const id = crypto.randomUUID();
  getDb().prepare('INSERT INTO chat_folders(id, name, created) VALUES(?,?,?)').run(id, n, Date.now());
  return { ok: true, id };
}
export function renameFolder(id, name) {
  const n = cleanName(name);
  if (!n) return { ok: false, error: 'Give the folder a name' };
  if (getDb().prepare('SELECT 1 FROM chat_folders WHERE lower(name) = lower(?) AND id <> ?').get(n, String(id))) return { ok: false, error: 'A folder with that name already exists' };
  const r = getDb().prepare('UPDATE chat_folders SET name = ? WHERE id = ?').run(n, String(id));
  return r.changes ? { ok: true } : { ok: false, error: 'No such folder' };
}
/** Delete a folder; its chats are kept and go back to the main list. */
export function deleteFolder(id) {
  const db = getDb();
  db.prepare("UPDATE chats SET folder = '' WHERE folder = ?").run(String(id));
  db.prepare('DELETE FROM chat_folders WHERE id = ?').run(String(id));
  return { ok: true };
}
/** Put a chat in a folder, or back in the main list with folder ''. */
export function move(chatId, folder) {
  const f = String(folder ?? '');
  if (f && !getDb().prepare('SELECT 1 FROM chat_folders WHERE id = ?').get(f)) return { ok: false, error: 'No such folder' };
  const r = getDb().prepare('UPDATE chats SET folder = ? WHERE id = ?').run(f, String(chatId));
  return r.changes ? { ok: true } : { ok: false, error: 'No such chat' };
}
