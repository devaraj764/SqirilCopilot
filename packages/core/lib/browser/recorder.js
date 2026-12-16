// "Show me": the agent asks the user to do something once, Sqiril watches the real clicks, keys and scrolls on the page,
// saves them as a recording, and the agent (or a later run) plays them back with real input.
//
//  - events are captured in the page and sent to Sqiril as console messages (they survive page loads: the capture script is
//    injected again on every load while recording);
//  - clicks keep the element's visible name when there is one (so playback can find it again) and the position (for canvas apps
//    such as Google Sheets that have no elements);
//  - nothing typed into a password field is kept: it is replaced by a marker, and playback asks the user to type it.
import fs from 'node:fs';
import path from 'node:path';
import { app } from '../base/app-shim.js';
import { addStep, describe, slug } from './recorder-steps.js';
import { clickAt, pressKeys, typeKeys, focusPage } from './input.js';
export { addStep, describe, slug };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TAG = '__SQREC__';

// One recording = one id. The same id again (the poll puts the script back every 350 ms) does nothing; a new id first takes the
// previous recording's listeners off, so a second recording in the same tab is not recorded twice. Copies left by an older version
// keep writing to window.__sqBuf, which is replaced by a sink nobody reads.
const CAPTURE = (id) => `(() => {
  if (window.__sqRecId === ${JSON.stringify(id)}) return;
  try { if (window.__sqRecStop) window.__sqRecStop(); } catch (e) { /* the old copy is gone */ }
  window.__sqBuf = { push() {} };
  { const old = document.getElementById('__sqiril_rec_banner'); if (old) old.remove(); }   // a glow an older version left behind
  window.__sqRecId = ${JSON.stringify(id)}; window.__sqRecBuf = [];
  const offs = []; const on = (type, fn, opts) => { addEventListener(type, fn, opts); offs.push(() => removeEventListener(type, fn, opts)); };
  window.__sqRecStop = () => { offs.splice(0).forEach((f) => f()); window.__sqRecId = null; const g = document.getElementById('__sqiril_rec_banner'); if (g) g.remove(); };
  const send = (o) => { window.__sqRecBuf.push(o); };
  const inBanner = () => false;
  const interactive = 'a[href],button,input,textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=option],[contenteditable=""],[contenteditable=true],[onclick]';
  const name = (el) => (el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder || el.title || el.alt || '').replace(/\\s+/g, ' ').trim().slice(0, 60);
  on('mousedown', (e) => {
    if (!e.isTrusted || inBanner(e)) return;
    const el = e.target.closest ? (e.target.closest(interactive) || e.target) : e.target;
    send({ k: 'click', x: Math.round(e.clientX), y: Math.round(e.clientY), vw: innerWidth, vh: innerHeight, label: el && el.tagName !== 'CANVAS' && el.tagName !== 'BODY' && el.tagName !== 'HTML' ? name(el) : '', tag: (el.tagName || '').toLowerCase(), n: e.detail || 1, right: e.button === 2 });
  }, true);
  const SPECIAL = { Enter: 'Enter', Tab: 'Tab', Escape: 'Escape', Backspace: 'Backspace', Delete: 'Delete', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown' };
  on('keydown', (e) => {
    if (!e.isTrusted || inBanner(e) || ['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    const t = e.target, secret = !!(t && t.tagName === 'INPUT' && t.type === 'password');
    const mods = (e.ctrlKey ? 'Ctrl+' : '') + (e.metaKey ? 'Cmd+' : '') + (e.altKey ? 'Alt+' : '');
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { send(secret ? { k: 'text', text: '', secret: true } : { k: 'text', text: e.key }); return; }
    const key = SPECIAL[e.key] || (/^F([1-9]|1[0-2])$/.test(e.key) ? e.key : e.key.length === 1 ? e.key.toUpperCase() : null);
    if (key) send({ k: 'key', key: (mods + (e.shiftKey ? 'Shift+' : '') + key), secret });
  }, true);
  on('wheel', (e) => { if (e.isTrusted && !inBanner(e)) send({ k: 'scroll', dy: Math.round(e.deltaY), vw: innerWidth, vh: innerHeight }); }, { capture: true, passive: true });
  // Only a slowly pulsing red glow around the page edge: no text, nothing to click. The task and Done / Cancel are in Sqiril's chat panel.
  const glow = document.createElement('div'); glow.id = '__sqiril_rec_banner';
  glow.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;box-shadow:inset 0 0 0 3px rgba(239,68,68,.9),inset 0 0 28px 6px rgba(239,68,68,.55)';
  try { glow.animate([{ opacity: 1 }, { opacity: .15 }, { opacity: 1 }], { duration: 2400, iterations: Infinity, easing: 'ease-in-out' }); } catch (e) { /* no animation support */ }
  (document.documentElement || document.body).append(glow);
})()`;
const REMOVE = `(() => { try { if (window.__sqRecStop) window.__sqRecStop(); } catch (e) { /* already gone */ } const b = document.getElementById('__sqiril_rec_banner'); if (b) b.remove(); })()`;

let hook = () => {}, stopNow = null;
/** The main process sets this to tell Sqiril's own UI when a recording starts or ends ({ on, task }). */
export const onRecordingState = (fn) => { hook = fn; };
/** Called from the chat panel's Done / Cancel buttons. */
export const stopRecording = (kind) => { if (stopNow) stopNow(kind === 'cancel' ? { cancelled: true } : {}); };

/** Show the glow, watch the user, and resolve with the steps when they press Done (or { cancelled: true } / { timedOut: true }). */
export function recordUser(wc, task, { timeoutMs = 10 * 60 * 1000 } = {}) {
  // Chrome gives us no page console here, so the capture script keeps events in a buffer and we read it a few times a second.
  // The script is put back after every page load (it is a no-op while it is already running).
  return new Promise((resolve) => {
    const steps = [];
    let start = wc.getURL(), last = start, finished = false;
    const id = Math.random().toString(36).slice(2);
    const DRAIN = `(() => { const b = window.__sqRecBuf || []; window.__sqRecBuf = []; return { events: b, url: location.href }; })()`;
    const poll = async () => {
      try {
        await wc.refresh().catch(() => {});
        await wc.executeJavaScript(CAPTURE(id));
        const r = await wc.executeJavaScript(DRAIN);
        for (const ev of r.events || []) if (steps.length < 500) addStep(steps, ev);
        if (r.url && r.url.split('#')[0] !== last.split('#')[0]) { addStep(steps, { k: 'page', url: r.url }); }
        if (r.url) last = r.url;
      } catch { /* the page is loading: try again */ }
    };
    const finish = async (extra) => {
      if (finished) return; finished = true;
      clearTimeout(timer); clearInterval(tick); stopNow = null; hook({ on: false });
      await poll();
      try { await wc.executeJavaScript(REMOVE); } catch { /* the page is gone */ }
      resolve({ steps, start, ...extra });
    };
    const timer = setTimeout(() => finish({ timedOut: true }), timeoutMs);
    const tick = setInterval(poll, 350);
    stopNow = finish; hook({ on: true, task });
    poll();
  });
}
const dir = () => path.join(app.getPath('userData'), 'recordings');
/** hooks.saved(rec) runs after a recording is saved (the Copilot creates the site's pack from it). */
export const hooks = { saved: null };
export function saveRecording(name, rec) {
  fs.mkdirSync(dir(), { recursive: true });
  const id = slug(name);
  fs.writeFileSync(path.join(dir(), id + '.json'), JSON.stringify({ name: id, created: new Date().toISOString(), ...rec }, null, 2));
  try { hooks.saved?.(rec); } catch { /* the recording is saved either way */ }
  return id;
}
export function loadRecording(name) {
  try { return JSON.parse(fs.readFileSync(path.join(dir(), slug(name) + '.json'), 'utf8')); } catch { return null; }
}
export function listRecordings() {
  try { return fs.readdirSync(dir()).filter((f) => f.endsWith('.json')).map((f) => { try { const r = JSON.parse(fs.readFileSync(path.join(dir(), f), 'utf8')); return { name: r.name, task: r.task, start: r.start, steps: r.steps.length, created: r.created || '' }; } catch { return null; } }).filter(Boolean); } catch { return []; }
}

// ---- playback ----
export const FIND = (label) => `(() => {
  const want = ${JSON.stringify(label.toLowerCase())}; let fallback = null;
  const sel = 'a[href],button,input,textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=option],[contenteditable=""],[contenteditable=true],[onclick]';
  for (const el of document.querySelectorAll(sel)) {
    const t = (el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder || el.title || el.alt || '').replace(/\\s+/g, ' ').trim().slice(0, 60).toLowerCase();
    if (t !== want) continue;
    const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue;
    el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect();
    const x = Math.round(b.left + b.width / 2), y = Math.round(b.top + b.height / 2);
    // Several elements can share a name; skip one that is still off screen after scrolling.
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) { fallback = fallback || null; continue; }
    return { x, y };
  }
  return null;
})()`;

/** Play the steps back with real input. A click with a name looks for that element first and falls back to the recorded position. */
export async function replay(wc, rec, { pause = 250 } = {}) {
  const log = [];
  focusPage(wc);
  if (rec.start && /^https?:/i.test(rec.start) && wc.getURL().split('#')[0] !== rec.start.split('#')[0]) {
    await wc.loadURL(rec.start).catch(() => {});
    log.push(`Opened ${rec.start}`);
    await sleep(1200);
  }
  for (const [i, s] of rec.steps.entries()) {
    const at = `${i + 1}.`;
    try {
      if (s.k === 'click') {
        const size = await wc.executeJavaScript('({ w: innerWidth, h: innerHeight })');
        let p = s.label ? await wc.executeJavaScript(FIND(s.label)) : null;
        const how = p ? `found "${s.label}"` : 'recorded position';
        if (!p) p = { x: Math.round(s.x * size.w / (s.vw || size.w)), y: Math.round(s.y * size.h / (s.vh || size.h)) };
        log.push(`${at} ${await clickAt(wc, p.x, p.y, { double: !!s.double, right: !!s.right })} (${how})`);
        await sleep(pause + 200);
      } else if (s.k === 'text') { log.push(`${at} ${await typeKeys(wc, s.text)}`); await sleep(pause); }
      else if (s.k === 'key') { log.push(`${at} ${await pressKeys(wc, s.key)}`); await sleep(pause); }
      else if (s.k === 'scroll') {
        const size = await wc.executeJavaScript('({ w: innerWidth, h: innerHeight })');
        wc.sendInputEvent({ type: 'mouseWheel', x: Math.round(size.w / 2), y: Math.round(size.h / 2), deltaX: 0, deltaY: -s.dy });
        log.push(`${at} Scrolled ${s.dy > 0 ? 'down' : 'up'}`); await sleep(pause);
      } else if (s.k === 'secret') { log.push(`${at} STOPPED: this step is a password. Ask the user to type it, then continue from step ${i + 2}.`); break; }
      else if (s.k === 'page') { await sleep(Math.max(pause, 600)); }
    } catch (err) { log.push(`${at} FAILED: ${err.message}`); break; }
  }
  return log.join('\n');
}

export function deleteRecording(name) { try { fs.unlinkSync(path.join(dir(), slug(name) + '.json')); return true; } catch { return false; } }
