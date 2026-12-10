// Recurring tasks the user asked Sqiril to do ("check this every day"). Sqiril only reminds when one is due and the user starts it
// with one click: the copilot works in the tab you are looking at, so it is never started silently.
import fs from 'node:fs';
import path from 'node:path';
import { app } from '../base/app-shim.js';

const file = () => path.join(app.getPath('userData'), 'schedules.json');
const EVERY = { hourly: 3600000, daily: 86400000, weekly: 7 * 86400000 };
const read = () => { try { const d = JSON.parse(fs.readFileSync(file(), 'utf8')); return Array.isArray(d) ? d : []; } catch { return []; } };
const write = (l) => { try { fs.writeFileSync(file(), JSON.stringify(l)); } catch { /* disk full or read-only */ } };

export const list = () => read();
export function add(goal, every) {
  goal = String(goal || '').trim().slice(0, 1000);
  if (!goal) throw new Error('goal is required');
  if (!EVERY[every]) throw new Error('every must be hourly, daily or weekly');
  const l = read();
  if (l.length >= 20) throw new Error('At most 20 scheduled tasks');
  const t = { id: Math.random().toString(36).slice(2, 10), goal, every, next: Date.now() + EVERY[every] };
  write([...l, t]);
  return t;
}
export const remove = (id) => write(read().filter((t) => t.id !== String(id)));
export const due = (now = Date.now()) => read().filter((t) => t.next <= now);
/** Due now: the copilot panel shows it with a Run button. */
export function runNow(id) { write(read().map((t) => (t.id === String(id) ? { ...t, next: Date.now() - 1 } : t))); }
export function update(id, { goal, every }) {
  if (every && !EVERY[every]) throw new Error('every must be hourly, daily or weekly');
  write(read().map((t) => (t.id === String(id) ? { ...t, goal: String(goal || t.goal).trim().slice(0, 1000), every: every || t.every, next: every && every !== t.every ? Date.now() + EVERY[every] : t.next } : t)));
}
/** The user ran it (or dismissed it): schedule the next one from now. */
export function done(id) { write(read().map((t) => (t.id === String(id) ? { ...t, next: Date.now() + EVERY[t.every] } : t))); }
