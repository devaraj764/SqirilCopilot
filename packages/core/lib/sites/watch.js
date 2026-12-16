// Page watchers: "tell me when this price drops below 2,000" or "when this page changes". Each one is checked on its schedule in
// a hidden window with the user's normal session (so pages they are signed in to work), with no AI, and a notification is shown
// when its condition becomes true. Stored in userData/watches.json.
import fs from 'node:fs';
import path from 'node:path';
import { app } from '../base/app-shim.js';
import { KINDS, EVERY, evaluate, norm, parseNumber, holds } from './watch-check.js';

const MAX = 30;
const file = () => path.join(app.getPath('userData'), 'watches.json');
const read = () => { try { const d = JSON.parse(fs.readFileSync(file(), 'utf8')); return Array.isArray(d) ? d : []; } catch { return []; } };
const write = (l) => { try { fs.writeFileSync(file(), JSON.stringify(l)); } catch { /* disk full or read-only */ } };
const patch = (id, p) => write(read().map((w) => (w.id === id ? { ...w, ...p } : w)));

/** Without the stored page text, which only the checks need. */
export const list = () => read().map(({ last, ...w }) => w);
export const remove = (id) => write(read().filter((w) => w.id !== String(id)));

/**
 * Adds a watcher. `text` is what the page (or part) shows now: it is the starting point, so the first check already compares.
 * kind: change | contains | gone | below | above; every: minutes (15, 60, 360, 1440).
 */
export function add({ url, title = '', selector = '', kind = 'change', text: phrase = '', value, every = 60, current = '' }) {
  let u; try { u = new URL(String(url)); } catch { /* checked below */ }
  if (!u || !/^https?:$/.test(u.protocol)) throw new Error('Only web pages (http or https) can be watched.');
  if (!KINDS.includes(kind)) throw new Error(`kind must be one of ${KINDS.join(', ')}`);
  if ((kind === 'contains' || kind === 'gone') && !String(phrase).trim()) throw new Error('Give the text to look for.');
  if ((kind === 'below' || kind === 'above') && !Number.isFinite(Number(value))) throw new Error('Give the number to compare with.');
  if ((kind === 'below' || kind === 'above') && parseNumber(current) == null) throw new Error('There is no number in that part of the page. Watch the part that shows the price or count.');
  if (!EVERY[every]) throw new Error('every must be 15, 60, 360 or 1440 minutes');
  const l = read();
  if (l.length >= MAX) throw new Error(`At most ${MAX} watchers. Remove one on the Brain page, under Reminders & watchers.`);
  const w = { id: Math.random().toString(36).slice(2, 10), url: u.href, title: String(title || u.host).slice(0, 200), selector: String(selector).slice(0, 1000), kind, text: String(phrase).trim().slice(0, 200), value: kind === 'below' || kind === 'above' ? Number(value) : null, every: Number(every), created: Date.now(), next: Date.now() + Number(every) * 60000, checked: 0, error: '' };
  w.last = norm(current).slice(0, 20000);
  w.number = parseNumber(w.last);
  w.hit = kind === 'change' ? false : holds(w, w.last);
  write([...l, w]);
  const { last, ...out } = w;
  return out;
}

export function update(id, { every }) {
  if (every != null && !EVERY[every]) throw new Error('every must be 15, 60, 360 or 1440 minutes');
  write(read().map((w) => (w.id === String(id) ? { ...w, every: Number(every), next: Date.now() + Number(every) * 60000 } : w)));
}

export const due = (now = Date.now()) => read().filter((w) => w.next <= now);
export const checkSoon = (id) => patch(String(id), { next: 0 });

/** In-page script: the text of the element `selector` (or of the whole page), waiting up to 10 s for it to appear. */
const READ = (selector) => `new Promise((done) => {
  const sel = ${JSON.stringify(selector)}, end = Date.now() + 10000;
  const look = () => { const el = sel ? document.querySelector(sel) : document.body; const t = el && (el.innerText || el.textContent || '').trim();
    if (t || Date.now() > end) done(el ? t || '' : null); else setTimeout(look, 500); };
  look();
})`;

/** The core gives this a function that reads a page through the extension: (url, selector) -> text or null. */
let reader = null;
export const setReader = (fn) => { reader = fn; };
async function readPage(w) {
  if (!reader) throw new Error('Chrome is not connected.');
  return reader(w.url, w.selector);
}

let running = false;
export async function runDue(ses, notify) {
  if (running) return;
  running = true;
  try {
    for (const w of due()) {
      const full = read().find((x) => x.id === w.id);
      if (!full) continue;
      const base = { checked: Date.now(), next: Date.now() + full.every * 60000 };
      try {
        const { next, message } = evaluate(full, await readPage(full, ses));
        patch(full.id, { ...base, ...next });
        if (message) notify(full, message);
      } catch (e) {
        patch(full.id, { ...base, error: e.message });
        if (!full.error) notify(full, `Could not check: ${e.message}`);
      }
    }
  } finally { running = false; }
}

/** In-page script: a CSS selector for an element, from its id or a path of tags and positions, and its text now. */
export const SELECTOR_OF = `(el) => {
  while (el && el.nodeType === 1 && !(el.innerText || '').trim() && el.parentElement) el = el.parentElement;
  const text = (el?.innerText || '').trim();
  const path = [];
  for (let e = el; e && e.nodeType === 1 && e !== document.body && e !== document.documentElement; e = e.parentElement) {
    if (e.id && /^[A-Za-z][\\w-]*$/.test(e.id) && document.querySelectorAll('#' + e.id).length === 1) { path.unshift('#' + e.id); break; }
    let i = 1; for (let s = e.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === e.tagName) i++;
    path.unshift(e.tagName.toLowerCase() + ':nth-of-type(' + i + ')');
  }
  const selector = path.length ? (path[0].startsWith('#') ? '' : 'body > ') + path.join(' > ') : '';
  return { selector, text };
}`;
