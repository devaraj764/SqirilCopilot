// A log of what the copilot did in the browser (clicks, typing, pages opened, commands, saves), newest last. One JSON line each.
// Actions in private tabs are logged by name only, with no page address or text.
import fs from 'node:fs';
import path from 'node:path';
import { app } from './app-shim.js';

const file = () => path.join(app.getPath('userData'), 'activity.jsonl');
const KEEP = 500;
export const ACTIONS = new Set(['navigate', 'click', 'type', 'select_option', 'fill_form', 'new_tab', 'close_tab', 'run_command', 'save_page', 'save_data', 'save_document', 'remember', 'schedule_task', 'watch_page', 'upload_file']);

export function add(e) {
  try {
    fs.appendFileSync(file(), JSON.stringify({ ...e, at: Date.now() }) + '\n');
    if (Math.random() < 0.05) { const l = fs.readFileSync(file(), 'utf8').trim().split('\n'); if (l.length > KEEP) fs.writeFileSync(file(), l.slice(-KEEP).join('\n') + '\n'); }
  } catch { /* logging must never break a run */ }
}
export function list(n = 40) {
  try { return fs.readFileSync(file(), 'utf8').trim().split('\n').slice(-n).map((l) => JSON.parse(l)).reverse(); } catch { return []; }
}
export const clear = () => { try { fs.rmSync(file(), { force: true }); } catch { /* gone */ } };

/** One short line describing an action from its input. */
export function describe(name, i = {}) {
  const t = (v, n = 80) => String(v ?? '').replace(/\s+/g, ' ').slice(0, n);
  switch (name) {
    case 'navigate': case 'new_tab': return t(i.url);
    case 'click': return i.name ? `"${t(i.name, 50)}"` : `element ${t(i.id, 20)}`;
    case 'type': return `${t(i.text, 40)}${i.field ? ` into "${t(i.field, 30)}"` : ''}${i.submit ? ' + Enter' : ''}`;
    case 'select_option': return `element ${t(i.id, 20)}: ${t(i.option, 40)}`;
    case 'fill_form': return `${Array.isArray(i.fields) ? i.fields.length : 0} fields${i.submit != null ? ' + submit' : ''}`;
    case 'run_command': return t(i.command);
    case 'watch_page': return `${t(i.action)} ${t(i.kind)} ${t(i.text ?? i.value ?? '', 40)}`;
    case 'schedule_task': return `${t(i.action)} ${t(i.every)} ${t(i.goal, 60)}`;
    default: return t(i.title || i.name || i.file || i.text || '');
  }
}
