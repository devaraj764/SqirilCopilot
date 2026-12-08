// Saved chats, stored in sqiril.db.
import { getDb } from './db.js';

export const list = () => getDb().prepare('SELECT id, title, updated FROM chats ORDER BY updated DESC LIMIT 200').all();
export function get(id) {
  const r = getDb().prepare('SELECT messages FROM chats WHERE id = ?').get(String(id));
  try { return r ? JSON.parse(r.messages) : null; } catch { return null; }
}
export function save({ id, title, messages }) {
  if (!id || !Array.isArray(messages)) return;
  getDb().prepare('INSERT INTO chats(id, title, updated, messages) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, updated=excluded.updated, messages=excluded.messages')
    .run(String(id), String(title || 'New chat').slice(0, 120), Date.now(), JSON.stringify(messages));
}
export const remove = (id) => { getDb().prepare('DELETE FROM chats WHERE id = ?').run(String(id)); };
export function search(q) {
  const l = '%' + String(q).replace(/[\\%_]/g, '\\$&') + '%';
  return getDb().prepare("SELECT id, title, updated FROM chats WHERE title LIKE ? ESCAPE '\\' OR messages LIKE ? ESCAPE '\\' ORDER BY updated DESC LIMIT 200").all(l, l);
}
