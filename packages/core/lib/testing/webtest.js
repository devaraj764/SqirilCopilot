// UI tests that run inside Sqiril without an AI: a list of steps, each naming its target the way a person would
// (the button called "Add to cart"), not by a CSS path. Coding agents write them over MCP (test_save), then test_run replays them.
//
// Why this is faster and more accurate than a script of selectors:
//  - clicks are real mouse events (move, press, release), not script clicks;
//  - every step waits for what it needs (the element shown, enabled and not covered), so there are no fixed sleeps and no flaky timing;
//  - a target is found by role + visible name; if the label changed a little the step still runs but is reported as "healed"
//    with a suggested fix, and an ambiguous or covered target fails with the candidates instead of clicking a guess;
//  - a failure comes with the step, a screenshot, the console errors and the failed requests.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { app } from '../base/app-shim.js';
import { decodePng, encodePng, resizeRgba } from '../browser/png.js';
import * as siteKnowledge from '../sites/site-packs.js';
import { shotsDir } from '../agent/tools.js';
import { parseTestMd, specToMd, GRAMMAR, parseDevice, expandFlows } from './test-md.js';
import * as project from '../sites/project.js';
import { buildSiteFile } from '../sites/site-file.js';
import { compareBitmaps, DEFAULT_TOLERANCE, shotName } from '../browser/visual-diff.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STEP_TIMEOUT = 5000, MAX_STEPS = 60;
const DO = ['goto', 'click', 'hover', 'type', 'press', 'wait_for', 'expect', 'screenshot', 'reset_site', 'mock'];
const CHECK_KEYS = { request_made: ['url_contains', 'method', 'status', 'count'], local_storage: ['key', 'equals', 'exists'], session_storage: ['key', 'equals', 'exists'], cookie: ['name', 'equals', 'exists', 'secure', 'http_only', 'same_site'], value: ['target', 'equals'], look: ['name', 'target', 'tolerance'] };
const EXPECT = ['text', 'no_text', 'url_contains', 'title_contains', 'visible', 'hidden', 'value', 'no_console_errors', 'no_console_warnings', 'no_failed_requests', 'no_accessibility_errors', 'look', 'request_made', 'local_storage', 'session_storage', 'cookie'];

const focusPage = () => {}; // Chrome tabs take real input without being focused

// ---- Console errors and failed requests, kept per tab while it is being tested ----
// Secrets in an address (?token=...) are hidden before it goes into a log an agent reads.
const SECRET = /(token|secret|passw|auth|session|jwt|api[-_]?key|key|code|sig)/i;
const safeUrl = (u) => { try { const x = new URL(u); for (const [k] of [...x.searchParams]) if (SECRET.test(k)) x.searchParams.set(k, '***'); return x.toString().replace(/%2A%2A%2A/g, '***').slice(0, 300); } catch { return String(u).slice(0, 300); } };
// A developer's own machine: values may be shown in full there; on any other site, secrets stay hidden.
export const isDevHost = (h) => /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/i.test(h) || /\.(localhost|local|test)$/i.test(h);
const logs = new Map(); // tab id -> { errors, failed, console, net, pend, nav, faked }
const logOf = (x) => {
  const id = typeof x === 'object' ? x.tabId : x;
  let l = logs.get(id);
  if (!l) { l = { errors: [], failed: [], console: [], net: [], pend: new Map(), nav: 0 }; logs.set(id, l); }
  return l;
};
/** One compact event from the extension: { tabId, k: 'console' | 'req' | 'res' | 'done' | 'fail' | 'nav', ... }. */
export function feed(m) {
  const l = logOf(m.tabId);
  if (m.k === 'nav') { l.nav++; return; }
  if (m.k === 'console') {
    if (m.level === 'error' && l.errors.length < 50) l.errors.push(String(m.text).slice(0, 300));
    l.console.push({ nav: l.nav, t: Date.now(), level: m.level, msg: String(m.text).slice(0, 500) });
    if (l.console.length > 300) l.console.shift();
    return;
  }
  if (m.k === 'req') { l.pend.set(m.id, { nav: l.nav, t: Date.now(), method: m.method, url: safeUrl(m.url), raw: m.url, type: String(m.type || 'other').toLowerCase(), status: null }); if (l.pend.size > 300) l.pend.delete(l.pend.keys().next().value); return; }
  const e = l.pend.get(m.id);
  if (!e) return;
  // A response the test faked ("When GET /api/x returns 500") is marked as faked, and its error status is not a failed request.
  const faked = () => { if (e.fake != null) return e.fake; const k = `${e.method} ${e.raw}`, n = l.faked?.get(k); if (n) { if (n > 1) l.faked.set(k, n - 1); else l.faked.delete(k); } return (e.fake = !!n); };
  if (m.k === 'res') { e.status = m.status; e.cached = !!m.cached; if (faked()) e.faked = true; return; }
  if (m.k === 'done' || m.k === 'fail') {
    l.pend.delete(m.id);
    if (m.k === 'fail') { if (m.canceled) return; e.status = 0; e.error = m.error; if (faked()) e.faked = true; }
    if (!e.faked && (e.status >= 400 || e.status === 0) && l.failed.length < 50) l.failed.push(`${e.status || e.error} ${e.method} ${e.url.slice(0, 200)}`);
    delete e.raw;
    e.ms = Date.now() - e.t;
    l.net.push(e); if (l.net.length > 500) l.net.shift();
  }
}

/**
 * Faked responses ("When GET /api/user returns 500"): the debugger's Fetch domain pauses matching requests and answers them
 * (or fails or delays them). The newest rule for a request wins. The tab's request log still gets them (Electron reports them
 * like real ones), marked as faked, so request checks count them and a faked error status is not a "failed request".
 */
function mocker(wc, send, dbg, log) {
  const rules = [];
  const pattern = (u) => '*' + u.replace(/[*?\\]/g, (c) => '\\' + c) + '*';
  const onMsg = async (_e, method, p) => {
    if (method !== 'Fetch.requestPaused') return;
    const req = p.request || {}, r = [...rules].reverse().find((x) => req.url.includes(x.url_contains) && (!x.method || x.method === req.method));
    try {
      if (!r) return void (await send('Fetch.continueRequest', { requestId: p.requestId }));
      if (r.delay_ms != null) { await sleep(r.delay_ms); await send('Fetch.continueRequest', { requestId: p.requestId }); return; } // the real answer, late (the log gets it from the network)
      log.faked ??= new Map(); const k = `${req.method} ${req.url}`; log.faked.set(k, (log.faked.get(k) || 0) + 1); // the network log marks it as faked
      if (r.fail) await send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'Failed' });
      else {
        const origin = Object.entries(req.headers || {}).find(([k]) => k.toLowerCase() === 'origin')?.[1];
        const body = r.json ?? r.body ?? '';
        await send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: r.status, body: Buffer.from(body).toString('base64'),
          responseHeaders: [{ name: 'Content-Type', value: r.json != null ? 'application/json' : 'text/plain; charset=utf-8' }, ...(origin ? [{ name: 'Access-Control-Allow-Origin', value: origin }, { name: 'Access-Control-Allow-Credentials', value: 'true' }] : [])] });
      }
    } catch { /* the page went away */ }
  };
  dbg.on('message', onMsg);
  return {
    add: async (r) => { rules.push(r); await send('Fetch.enable', { patterns: [...new Set(rules.map((x) => x.url_contains))].map((u) => ({ urlPattern: pattern(u), requestStage: 'Request' })) }); },
    clear: async () => { dbg.removeListener('message', onMsg); if (rules.length) { try { await send('Fetch.disable', {}); } catch { /* the tab closed */ } } },
  };
}

// ---- Finding a target on the page ----
// target: { text, label, role, selector, index }. Runs in the page; returns what it found and how.
const RESOLVE = (t) => `(() => {
  const q = ${JSON.stringify(t)};
  const norm = (s) => String(s || '').replace(/\\s+/g, ' ').trim().toLowerCase();
  const shown = (el) => { const r = el.getBoundingClientRect(), st = getComputedStyle(el); return r.width > 1 && r.height > 1 && st.visibility !== 'hidden' && st.display !== 'none'; };
  const ROLE = { a: 'link', button: 'button', select: 'combobox', textarea: 'textbox', summary: 'button' };
  const roleOf = (el) => el.getAttribute('role') || (el.tagName === 'INPUT' ? ({ checkbox: 'checkbox', radio: 'radio', submit: 'button', button: 'button', range: 'slider' }[el.type] || 'textbox') : ROLE[el.tagName.toLowerCase()] || '');
  const nameOf = (el) => norm(el.getAttribute('aria-label') || (el.labels && el.labels[0] && el.labels[0].innerText) || el.innerText || el.value || el.placeholder || el.title || el.alt || el.name || '');
  const fieldNames = (el) => [el.getAttribute('aria-label'), el.labels && el.labels[0] && el.labels[0].innerText, el.placeholder, el.name, el.id, el.title].map(norm).filter(Boolean);
  const words = (s) => new Set(norm(s).split(/[^\\p{L}\\p{N}]+/u).filter(Boolean));
  const jac = (a, b) => { const A = words(a), B = words(b); let n = 0; for (const w of A) if (B.has(w)) n++; return A.size + B.size - n ? n / (A.size + B.size - n) : 0; };
  const sel = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=option],[role=combobox],[role=textbox],[contenteditable=""],[contenteditable=true],[onclick]';
  const want = norm(q.text || q.label);
  const raw = (el) => String(el.getAttribute('aria-label') || (el.labels && el.labels[0] && el.labels[0].innerText) || el.innerText || el.value || el.placeholder || el.title || el.alt || el.name || '').replace(/\\s+/g, ' ').trim();
  const describe = (el) => (roleOf(el) || el.tagName.toLowerCase()) + ' "' + raw(el).slice(0, 50) + '"';
  // several elements share the name: keep the one inside the smallest container that holds q.within (the "Mug" card, the "Plate" row)
  const scope = (els) => {
    if (!q.within || els.length < 2) return els;
    const w = norm(q.within);
    return els.filter((el) => { let a = el.parentElement; while (a && !norm(a.innerText).includes(w)) a = a.parentElement; return !!a && els.filter((o) => a.contains(o)).length === 1; });
  };
  let how = '', picks = [];
  if (q.selector) { try { const el = document.querySelector(q.selector); if (el && shown(el)) { picks = [el]; how = 'selector'; } } catch (e) { return { error: 'Bad selector: ' + e.message }; } }
  let healed = '';
  if (!picks.length && want) {
    const all = [...document.querySelectorAll(sel)].filter(shown).filter((el) => !q.role || roleOf(el) === q.role);
    const score = (el) => {
      const names = q.label ? fieldNames(el) : [nameOf(el)];
      let best = 0;
      for (const n of names) { if (n === want) best = Math.max(best, 3); else if (n.startsWith(want)) best = Math.max(best, 2); else if (n.includes(want) && want.length > 2) best = Math.max(best, 1); }
      return best;
    };
    for (const lvl of [3, 2, 1]) { picks = all.filter((el) => score(el) === lvl); if (picks.length) { how = lvl === 3 ? 'name' : 'partial name'; break; } }
    if (!picks.length) { // the label may have been reworded: accept a clearly similar one, and say so
      const sim = all.map((el) => ({ el, s: Math.max(...(q.label ? fieldNames(el) : [nameOf(el)]).map((n) => jac(n, want)), 0) })).filter((x) => x.s >= 0.5).sort((a, b) => b.s - a.s);
      const keep = scope(sim.map((x) => x.el)), cand = sim.filter((x) => keep.includes(x.el));
      if (cand.length && (cand.length === 1 || cand[0].s > cand[1].s)) { picks = [cand[0].el]; how = 'similar name'; healed = 'no ' + (q.role || 'element') + ' is named "' + (q.text || q.label) + '"; used ' + describe(cand[0].el); }
      else if (cand.length > 1) return { found: false, why: 'no element is named "' + (q.text || q.label) + '", and ' + cand.length + ' similar ones tie; add within (the card or row it is in)', candidates: cand.slice(0, 8).map((x) => describe(x.el)) };
    }
    if (!picks.length) return { found: false, why: 'nothing matches', candidates: all.slice(0, 12).map(describe) };
  } else if (!picks.length) return { found: false, why: q.selector ? 'selector matches nothing visible' : 'give text, label or selector', candidates: [] };
  picks = scope(picks);
  if (Number.isInteger(q.index)) picks = picks[q.index] ? [picks[q.index]] : [];
  if (picks.length > 1) return { found: false, why: 'ambiguous: ' + picks.length + ' elements match; add within (the card or row it is in), a more exact name, or index', candidates: picks.slice(0, 8).map((el, i) => '#' + i + ' ' + describe(el) + (el.parentElement ? ' (in: ' + String(el.parentElement.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 40) + ')' : '')) };
  const el = picks[0];
  if (!el) return { found: false, why: 'index out of range', candidates: [] };
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  const b = el.getBoundingClientRect(), cx = b.left + b.width / 2, cy = b.top + b.height / 2;
  const top = document.elementFromPoint(cx, cy);
  const covered = top && top !== el && !el.contains(top) && !top.contains(el) ? describe(top) : '';
  document.querySelectorAll('[data-sqiril-wt]').forEach((e) => e.removeAttribute('data-sqiril-wt'));
  el.setAttribute('data-sqiril-wt', '1');
  return { found: true, how, healed, name: nameOf(el).slice(0, 60), tag: el.tagName.toLowerCase(), role: roleOf(el), disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true', covered, shown: true };
})()`;

const ACT_CLICK = `(() => { const el = document.querySelector('[data-sqiril-wt]'); if (!el) return false; el.focus && el.focus(); el.click(); return true; })()`;
// Where to press for a real click: the element's centre once scrolled into view, or null when a script click is the better choice
// (a <select> opens a native popup, a file input opens a dialog) or the point does not hit the element.
const ACT_POINT = `(() => {
  const el = document.querySelector('[data-sqiril-wt]'); if (!el) return false;
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  if (el.tagName === 'SELECT' || el.tagName === 'OPTION' || (el.tagName === 'INPUT' && /^(file|color|date|time|datetime-local|month|week)$/.test(el.type))) return null;
  const b = el.getBoundingClientRect(); if (b.width < 1 || b.height < 1) return null;
  const x = Math.min(Math.max(b.left + b.width / 2, 1), innerWidth - 1), y = Math.min(Math.max(b.top + b.height / 2, 1), innerHeight - 1);
  const top = document.elementFromPoint(x, y);
  if (!top || !(top === el || el.contains(top) || top.contains(el))) return null;
  return { x, y };
})()`;
const ACT_HOVER = `(() => { const el = document.querySelector('[data-sqiril-wt]'); if (!el) return false; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const b = el.getBoundingClientRect(), o = { bubbles: true, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 }; for (const t of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']) el.dispatchEvent(new MouseEvent(t, o)); return true; })()`;
const ACT_TYPE = (text) => `(() => {
  const el = document.querySelector('[data-sqiril-wt]'); if (!el) return false;
  el.focus();
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const set = Object.getOwnPropertyDescriptor(proto, 'value');
  if (el.tagName === 'SELECT') { const o = [...el.options].find((x) => x.text.trim().toLowerCase() === ${JSON.stringify(String(text).toLowerCase())} || x.value === ${JSON.stringify(String(text))}); if (!o) return 'no option "' + ${JSON.stringify(String(text))} + '"'; set.set.call(el, o.value); }
  else if (set && 'value' in el) set.set.call(el, ${JSON.stringify(String(text))}); else el.textContent = ${JSON.stringify(String(text))};
  el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`;

const KEYS = { Enter: 'Enter', Tab: 'Tab', Escape: 'Escape', ArrowDown: 'Down', ArrowUp: 'Up', Backspace: 'Backspace', Space: 'Space' };

// A real key press (down, char, up). A hidden window can drop input events, so if the page never saw the key,
// the same key is dispatched from script (and Enter in a form field submits the form).
const DOM_KEY = { Enter: 'Enter', Tab: 'Tab', Escape: 'Escape', ArrowDown: 'ArrowDown', ArrowUp: 'ArrowUp', Backspace: 'Backspace', Space: ' ' };
async function pressKey(wc, name) {
  const key = DOM_KEY[name] || name;
  await wc.executeJavaScript(`(() => { window.__sqKey = false; addEventListener('keydown', () => { window.__sqKey = true; }, { capture: true, once: true }); })()`);
  focusPage(wc);
  for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: KEYS[name] || name });
  await sleep(80);
  const seen = await wc.executeJavaScript('window.__sqKey === true');
  if (seen) return;
  await wc.executeJavaScript(`(() => {
    const el = document.activeElement || document.body, key = ${JSON.stringify(key)};
    const kc = { Enter: 13, Tab: 9, Escape: 27, ArrowDown: 40, ArrowUp: 38, Backspace: 8, ' ': 32 }[key] || 0;
    const ev = (t) => new KeyboardEvent(t, { key, code: key === ' ' ? 'Space' : key, keyCode: kc, which: kc, bubbles: true, cancelable: true });
    const go = el.dispatchEvent(ev('keydown'));
    if (go) { el.dispatchEvent(ev('keypress')); if (key === 'Enter' && el.form && el.tagName === 'INPUT') { if (el.form.requestSubmit) el.form.requestSubmit(); else el.form.submit(); } }
    el.dispatchEvent(ev('keyup'));
  })()`);
}

/** Check a spec and return it cleaned up, or throw a message that says what to fix. */
export function normalizeSpec(spec) {
  if (!spec || typeof spec !== 'object') throw new Error('The test must be an object with "name", "start" and "steps".');
  const name = String(spec.name || '').trim().replace(/[^\w .-]+/g, '-').slice(0, 60);
  if (!name) throw new Error('The test needs a "name".');
  if (!Array.isArray(spec.steps) || !spec.steps.length) throw new Error('The test needs a non-empty "steps" list.');
  if (spec.steps.length > MAX_STEPS) throw new Error(`At most ${MAX_STEPS} steps; split it into smaller tests.`);
  const steps = spec.steps.map((s, n) => {
    const at = `step ${n + 1}`;
    if (!s || !DO.includes(s.do)) throw new Error(`${at}: "do" must be one of ${DO.join(', ')}.`);
    const out = { do: s.do };
    const target = (o) => { const t = {}; for (const k of ['text', 'label', 'role', 'selector', 'within']) if (o[k]) t[k] = String(o[k]).slice(0, 300); if (Number.isInteger(o.index)) t.index = o.index; return t; };
    if (s.do === 'goto') { if (!/^https?:\/\//i.test(s.url || '')) throw new Error(`${at}: goto needs a full http(s) "url".`); out.url = s.url; }
    else if (s.do === 'press') { if (!KEYS[s.key]) throw new Error(`${at}: "key" must be one of ${Object.keys(KEYS).join(', ')}.`); out.key = s.key; }
    else if (s.do === 'reset_site') { /* no options */ }
    else if (s.do === 'screenshot') out.name = String(s.name || 'step').slice(0, 40);
    else if (s.do === 'mock') {
      if (!s.url_contains || typeof s.url_contains !== 'string') throw new Error(`${at}: mock needs "url_contains" (part of the address, e.g. /api/user).`);
      out.url_contains = s.url_contains.slice(0, 300);
      if (s.method) { if (!/^(GET|POST|PUT|PATCH|DELETE)$/i.test(s.method)) throw new Error(`${at}: mock "method" must be GET, POST, PUT, PATCH or DELETE.`); out.method = String(s.method).toUpperCase(); }
      const ways = [s.fail ? 'fail' : '', s.delay_ms != null ? 'delay_ms' : '', s.status != null ? 'status' : ''].filter(Boolean);
      if (ways.length !== 1) throw new Error(`${at}: mock needs exactly one of "status" (with an optional "body" or "json"), "fail": true or "delay_ms".`);
      if (s.fail) out.fail = true;
      if (s.delay_ms != null) { out.delay_ms = Math.min(30000, Math.max(0, s.delay_ms | 0)); }
      if (s.status != null) {
        if (!Number.isInteger(s.status) || s.status < 100 || s.status > 599) throw new Error(`${at}: mock "status" must be an HTTP status (100-599).`);
        out.status = s.status;
        if (s.json != null) { const j = typeof s.json === 'string' ? s.json : JSON.stringify(s.json); try { JSON.parse(j); } catch { throw new Error(`${at}: mock "json" is not valid JSON.`); } out.json = j; }
        else if (s.body != null) out.body = String(s.body);
      }
    }
    else if (s.do === 'expect') {
      const e = {};
      for (const k of Object.keys(s.expect || {})) {
        if (!EXPECT.includes(k)) throw new Error(`${at}: "${k}" is not a check (use ${EXPECT.join(', ')}).`);
        const keys = CHECK_KEYS[k], v = s.expect[k]; // an unknown option would be ignored and the check would pass for the wrong reason
        if (keys && v && typeof v === 'object') for (const o of Object.keys(v)) if (!keys.includes(o)) throw new Error(`${at}: ${k} has no option "${o}" (use ${keys.join(', ')}).`);
        e[k] = v;
      }
      if (!Object.keys(e).length) throw new Error(`${at}: expect needs at least one check.`);
      out.expect = e;
    } else if (s.do === 'wait_for') {
      const w = target(s); if (s.url_contains) out.url_contains = String(s.url_contains); else if (s.text_visible) out.text_visible = String(s.text_visible); else if (Object.keys(w).length) Object.assign(out, w); else throw new Error(`${at}: wait_for needs text_visible, url_contains or a target.`);
    } else { // click, type
      const t = target(s); if (!Object.keys(t).length) throw new Error(`${at}: ${s.do} needs a target (text, label, role or selector).`);
      Object.assign(out, t);
      if (s.do === 'type') { if (typeof s.value !== 'string') throw new Error(`${at}: type needs a string "value".`); out.value = s.value; if (s.submit) out.submit = true; if (s.keys) out.keys = true; }
    }
    if (s.optional && ['click', 'hover', 'type', 'wait_for'].includes(s.do)) out.optional = true;
    if (s.timeout_ms) out.timeout_ms = Math.min(30000, Math.max(200, s.timeout_ms | 0));
    return out;
  });
  let device = '';
  if (spec.device) { if (!parseDevice(spec.device)) throw new Error('"device" must be phone, tablet or desktop, optionally with a size (phone 360x740), or a size like 1280x720.'); device = String(spec.device).trim().toLowerCase(); }
  return { name, start: spec.start ? String(spec.start) : '', ...(device ? { device } : {}), steps };
}

const describeStep = (s) => {
  const tg = [s.role, s.text || s.label ? `"${s.text || s.label}"` : '', s.selector ? `[${s.selector}]` : '', s.within ? `in "${s.within}"` : ''].filter(Boolean).join(' ');
  switch (s.do) {
    case 'goto': return `go to ${s.url}`;
    case 'reset_site': return 'start as a new visitor (clear cookies and storage, reload)';
    case 'click': return `click ${tg}${s.optional ? ' (if shown)' : ''}`;
    case 'hover': return `hover over ${tg}${s.optional ? ' (if shown)' : ''}`;
    case 'type': return `type ${JSON.stringify(s.value)} into ${tg}${s.keys ? ' key by key' : ''}${s.submit ? ' + Enter' : ''}`;
    case 'press': return `press ${s.key}`;
    case 'mock': return `when ${s.method || 'any'} ${s.url_contains} ${s.fail ? 'fails' : s.delay_ms != null ? `takes ${s.delay_ms} ms` : `returns ${s.status}${s.json != null || s.body != null ? ' (faked body)' : ''}`}`;
    case 'wait_for': return `wait for ${s.url_contains ? 'URL containing ' + s.url_contains : s.text_visible ? `text "${s.text_visible}"` : tg}`;
    case 'expect': return `expect ${Object.entries(s.expect).map(([k, v]) => (k === 'look' ? `${v.target ? `"${v.target.text || v.target.label || v.target.selector}"` : 'the page'} to look like "${v.name}"` : v === true ? k : `${k} ${JSON.stringify(v)}`)).join(', ')}`;
    default: return s.do;
  }
};

async function settled(wc, until) { for (;;) { await wc.refreshState().catch(() => {}); if (!wc.isLoading() || Date.now() >= until) return; await sleep(40); } }

/**
 * Make the page in wc look like `device` (DevTools device mode): screen size, pixel ratio, touch and a mobile user agent for phone
 * and tablet. The screen is scaled down to fit the tab when it is bigger, so `scale` turns page points into input points.
 * Returns { scale, clear }: clear() puts the tab back as it was. The page must be loaded (the debugger cannot act on no page).
 */
async function emulate(wc, spec, send) {
  const d = parseDevice(spec);
  const view = await wc.executeJavaScript('[innerWidth, innerHeight]'), z = wc.getZoomFactor?.() || 1;
  const scale = Math.min(1, (view[0] * z) / d.width, (view[1] * z) / d.height);
  const ua = await wc.executeJavaScript('navigator.userAgent'), chromeVer = (/Chrome\/([\d.]+)/.exec(ua) || [])[1] || '120.0.0.0';
  await send('Emulation.setDeviceMetricsOverride', { width: d.width, height: d.height, deviceScaleFactor: d.dpr, mobile: d.mobile, scale });
  if (d.mobile) {
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await send('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' }); // a real click arrives as a tap
    const chrome = chromeVer;
    await send('Emulation.setUserAgentOverride', { userAgent: d.name === 'tablet' ? `Mozilla/5.0 (Linux; Android 14; Pixel Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36` : `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Mobile Safari/537.36`, platform: 'Android' });
  }
  return {
    scale,
    clear: async () => {
      try {
        await send('Emulation.clearDeviceMetricsOverride', {});
        if (d.mobile) { await send('Emulation.setEmitTouchEventsForMouse', { enabled: false }); await send('Emulation.setTouchEmulationEnabled', { enabled: false }); await send('Emulation.setUserAgentOverride', { userAgent: ua }); }
      } catch { /* the tab closed */ }
    },
  };
}

/** Wait until the target is shown, found exactly once, enabled and not covered; returns what was found or throws with the reason. */
async function findTarget(wc, s, timeout) {
  const t = { text: s.text, label: s.label, role: s.role, selector: s.selector, within: s.within, index: s.index };
  const until = Date.now() + timeout;
  let last = null, coveredBy = '', coveredAt = 0;
  for (;;) {
    await settled(wc, until);
    try { last = await wc.executeJavaScript(RESOLVE(t)); } catch { last = { found: false, why: 'the page was busy reloading', candidates: [] }; }
    if (last.error) throw Object.assign(new Error(last.error), { final: true });
    if (last.found && last.covered && !coveredAt) { coveredAt = Date.now(); coveredBy = last.covered; }
    if (last.found && !last.disabled && !last.covered) { if (coveredAt) last.waited = { ms: Date.now() - coveredAt, by: coveredBy }; return last; }
    if (/^ambiguous/.test(last.why || '')) { if (Date.now() > until - timeout + 600) break; } // an ambiguous match rarely clears by waiting
    if (Date.now() >= until) break;
    await sleep(80);
  }
  const why = last.found ? (last.disabled ? 'the element is disabled' : `the element is covered by ${last.covered}`) : last.why;
  throw Object.assign(new Error(`${describeStep({ ...s, do: 'click' }).replace(/^click /, '')}: ${why}`), { candidates: last.candidates, notFound: !last.found && !/^ambiguous/.test(last.why || '') });
}

const FINAL = '\u0000'; // a check result that waiting cannot change
const trunc = (v, n = 200) => { v = String(v ?? ''); return v.length > n ? v.slice(0, n) + `… (${v.length} chars)` : v; };
const mask = (v) => `*** (${String(v ?? '').length} chars)`;
const hostOf = (wc) => { try { return new URL(wc.getURL()).hostname; } catch { return ''; } };
async function webStorage(wc, kind) { // kind: localStorage | sessionStorage
  return wc.executeJavaScript(`(() => { try { const s = window.${kind}; const o = {}; for (const k of Object.keys(s).slice(0, 80)) o[k] = s.getItem(k); return o; } catch (e) { return {}; } })()`);
}
const cookiesOf = async (wc) => (await wc.cmd('Network.getCookies', { urls: [wc.getURL()] })).cookies || [];
const sinceNet = (log, m) => log.net.filter((e) => (!m.url_contains || e.url.includes(m.url_contains)) && (!m.method || e.method === String(m.method).toUpperCase())
  && (m.status == null || (/^\dxx$/i.test(String(m.status)) ? String(e.status).startsWith(String(m.status)[0]) : e.status === Number(m.status))));

/**
 * "Expect the page / "Name" to look like "name"": a screenshot of the page or of one element, in CSS pixels (so a baseline taken on
 * a high-DPI screen matches one taken in CI), compared with the baseline of that name. ctx.baseline(name) gives the saved PNG or
 * null; ctx.images collects what happened to each name (new, same, changed, with the pictures) for the caller to save or show.
 * Returns true, or why it failed; a missing baseline passes and becomes the baseline.
 */
// A visual check may name plain text (a header, a card title), not only buttons and fields: the innermost shown element whose
// whole text is that text, inside "within" when given.
const TEXT_TARGET = (t) => `(() => {
  const q = ${JSON.stringify(t)};
  const norm = (s) => String(s || '').replace(/\\s+/g, ' ').trim().toLowerCase();
  const shown = (el) => { const r = el.getBoundingClientRect(), st = getComputedStyle(el); return r.width > 1 && r.height > 1 && st.visibility !== 'hidden' && st.display !== 'none'; };
  const want = norm(q.text || q.label);
  let all = [...document.body.querySelectorAll('*')].filter((el) => norm(el.innerText) === want && shown(el));
  all = all.filter((el) => !all.some((o) => o !== el && el.contains(o)));
  if (q.within) { const w = norm(q.within); all = all.filter((el) => { for (let a = el.parentElement; a; a = a.parentElement) if (norm(a.innerText).includes(w)) return true; return false; }); }
  if (Number.isInteger(q.index)) all = all[q.index] ? [all[q.index]] : [];
  if (all.length !== 1) return { found: false, why: all.length ? 'ambiguous: ' + all.length + ' parts of the page show that text; add in "..." or number N' : 'nothing shows that text' };
  document.querySelectorAll('[data-sqiril-wt]').forEach((e) => e.removeAttribute('data-sqiril-wt'));
  all[0].setAttribute('data-sqiril-wt', '1');
  return { found: true };
})()`;

async function lookCheck(wc, v, ctx) {
  const name = shotName(v.name);
  if (!name) return `${FINAL}give the screenshot a name with letters or digits`;
  let css; // the part to capture, in CSS pixels of the page; an element is scrolled to the middle and cut to what is on the screen
  if (v.target) {
    let r = await wc.executeJavaScript(RESOLVE(v.target));
    if (!r.found && !r.error && !v.target.selector && !v.target.role) { const p = await wc.executeJavaScript(TEXT_TARGET(v.target)); if (p.found || r.why === 'nothing matches') r = p; }
    if (!r.found || r.error) return `not visible: ${r.why || r.error}`;
    css = await wc.executeJavaScript(`(() => { const el = document.querySelector('[data-sqiril-wt]'); el.scrollIntoView({ block: 'center', behavior: 'instant' }); const b = el.getBoundingClientRect(), x = Math.max(0, b.left), y = Math.max(0, b.top); return { x: x + scrollX, y: y + scrollY, width: Math.min(b.right, innerWidth) - x, height: Math.min(b.bottom, innerHeight) - y }; })()`);
    if (!(css.width >= 1 && css.height >= 1)) return 'the element has no visible area';
    await sleep(120); // let the scroll paint
  } else css = await wc.executeJavaScript('({ x: scrollX, y: scrollY, width: innerWidth, height: innerHeight })');
  // DevTools' own screenshot: drawn at the emulated screen's full size whatever the size of the tab, and also in a hidden window.
  let img;
  try {
    const shot = await ctx.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, clip: { x: css.x, y: css.y, width: css.width, height: css.height, scale: 1 } });
    img = decodePng(Buffer.from(shot.data, 'base64'));
  } catch (e) { img = null; ctx.why = String(e.message || e); }
  if (!img || !img.width) return `no picture could be taken (${ctx.why || 'the page is not drawn yet'})`; // tried again until the step times out
  const W = Math.round(css.width), H = Math.round(css.height);
  if (img.width !== W || img.height !== H) img = resizeRgba(img, W, H);
  const png = encodePng(W, H, img.data);
  const saved = ctx.baseline(name);
  if (!saved) { ctx.images[name] = { status: 'new', png }; ctx.note(`new screenshot "${name}" saved as the baseline`); return true; }
  let base; try { base = decodePng(saved); } catch { base = { width: 0, height: 0, data: Buffer.alloc(0) }; }
  if (base.width !== W || base.height !== H) { ctx.images[name] = { status: 'changed', png, why: 'size' }; if (ctx.update) { ctx.note(`"${name}" changed size (${base.width}×${base.height} to ${W}×${H}): baseline updated`); return true; } return `looks different from "${name}": it is ${W}×${H}, the baseline is ${base.width}×${base.height}`; }
  const { changed, ratio, diff } = compareBitmaps(base.data, img.data, W, H);
  const tol = v.tolerance ?? DEFAULT_TOLERANCE;
  if (ratio <= tol) { ctx.images[name] = { status: 'same' }; if (changed) ctx.note(`"${name}": ${changed} pixel(s) differ, within the allowance`); return true; }
  ctx.images[name] = { status: 'changed', png, diff: encodePng(W, H, diff), ratio };
  if (ctx.update) { ctx.note(`"${name}" changed (${(ratio * 100).toFixed(2)}% of the pixels): baseline updated`); return true; }
  return `looks different from "${name}": ${(ratio * 100).toFixed(2)}% of the pixels changed (${changed}), ${(tol * 100).toFixed(2)}% allowed`;
}

// axe-core (the accessibility rules browsers' own audits use), read once and run in an isolated world so the page's scripts never see it.
let axeSource = null;
/**
 * Serious and critical problems axe finds in the page's main document (missing labels and alt text, too little contrast, buttons
 * with no name, broken ARIA). Minor and moderate ones are not counted. Returns true, or a list of what is wrong and where.
 */
async function accessibility(wc) {
  axeSource ??= fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
  const r = await wc.executeIsolated(`(async () => {
    if (!window.axe) { ${axeSource}\n }
    const res = await axe.run(document, { resultTypes: ['violations'] });
    return res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => ({ id: v.id, impact: v.impact, help: v.help, n: v.nodes.length, where: v.nodes.slice(0, 2).map((n) => (n.target || []).join(' ').slice(0, 80)) }));
  })()`);
  if (!r.length) return true;
  return `${r.length} accessibility problem(s): ` + r.slice(0, 6).map((v) => `${v.help} [${v.id}, ${v.impact}, ${v.n}×: ${v.where.join(', ')}]`).join('; ');
}

async function check(wc, key, val, log) {
  if (key === 'url_contains' || key === 'title_contains') await wc.refreshState().catch(() => {});
  const text = async () => String(await wc.executeJavaScript(`(document.body ? document.body.innerText : '')`)).replace(/\s+/g, ' ').toLowerCase();
  switch (key) {
    case 'text': return (await text()).includes(String(val).toLowerCase()) || `the page does not show "${val}"`;
    case 'no_text': return !(await text()).includes(String(val).toLowerCase()) || `the page shows "${val}"`;
    case 'url_contains': return wc.getURL().includes(String(val)) || `URL is ${wc.getURL()}`;
    case 'title_contains': return wc.getTitle().toLowerCase().includes(String(val).toLowerCase()) || `title is "${wc.getTitle()}"`;
    case 'visible': { const r = await wc.executeJavaScript(RESOLVE(typeof val === 'string' ? { text: val } : val)); return (r.found && !r.error) || `not visible: ${r.why || r.error}`; }
    case 'hidden': { const r = await wc.executeJavaScript(RESOLVE(typeof val === 'string' ? { text: val } : val)); return !r.found || `still visible: ${r.name || ''}`; }
    case 'value': { const r = await wc.executeJavaScript(RESOLVE(val.target || {})); if (!r.found) return `no field: ${r.why}`; const v = await wc.executeJavaScript(`document.querySelector('[data-sqiril-wt]').value`); return v === String(val.equals) || `value is ${JSON.stringify(v)}`; }
    case 'no_console_errors': return !val || !log.errors.length || `console errors: ${log.errors.slice(0, 3).join(' | ')}`;
    case 'no_accessibility_errors': return !val || accessibility(wc);
    case 'no_console_warnings': { const w = log.console.filter((c) => c.level === 'warn'); return !val || !w.length || `console warnings: ${w.slice(0, 3).map((c) => c.msg).join(' | ')}`; }
    case 'request_made': {
      let m = sinceNet(log, val);
      if (val.count != null && m.length === Number(val.count)) { await sleep(300); m = sinceNet(log, val); } // let a second, unwanted copy show up before calling it exactly once
      const what = `${val.method ? String(val.method).toUpperCase() + ' ' : ''}${val.url_contains || ''}${val.status != null ? ' with status ' + val.status : ''}`;
      const t0 = log.net[0]?.t || 0, lines = (l) => l.slice(-6).map((e) => `${e.method} ${e.url.replace(/^https?:\/\/[^/]+/, '')} → ${e.status || e.error} (+${((e.t - t0) / 1000).toFixed(1)}s)`).join('; ');
      const calls = log.net.filter((e) => e.type === 'xhr' || e.type === 'other'); // the app's own calls, not scripts and images
      if (val.count != null) {
        if (m.length > Number(val.count)) return `${FINAL}expected ${val.count} request(s) for ${what}, saw ${m.length}: ${lines(m)}`; // a request cannot un-happen, so do not wait
        return m.length === Number(val.count) || `expected ${val.count} request(s) for ${what}, saw ${m.length}${calls.length ? ' (API calls so far: ' + lines(calls) + ')' : ''}`;
      }
      return m.length > 0 || `no request for ${what}${calls.length ? ' (API calls so far: ' + lines(calls) + ')' : ' (no API calls were made)'}`;
    }
    case 'local_storage': case 'session_storage': {
      const st = await webStorage(wc, key === 'local_storage' ? 'localStorage' : 'sessionStorage'), has = Object.prototype.hasOwnProperty.call(st, val.key);
      if (val.exists === false) return !has || `${val.key} is set`;
      if (!has) return `${key} has no "${val.key}" (keys: ${Object.keys(st).slice(0, 8).join(', ') || 'none'})`;
      return val.equals == null || st[val.key] === String(val.equals) || `${val.key} is ${JSON.stringify(trunc(st[val.key], 60))}`;
    }
    case 'cookie': {
      const c = (await cookiesOf(wc)).find((x) => x.name === val.name);
      if (val.exists === false) return !c || `cookie ${val.name} is set`;
      if (!c) return `no cookie "${val.name}"`;
      for (const [k, prop] of [['secure', 'secure'], ['http_only', 'httpOnly']]) if (val[k] != null && !!c[prop] !== !!val[k]) return `cookie ${val.name} ${prop} is ${!!c[prop]}`;
      if (val.same_site && String(c.sameSite || '').toLowerCase().replace('_', '') !== String(val.same_site).toLowerCase().replace('_', '')) return `cookie ${val.name} sameSite is ${c.sameSite}`;
      return val.equals == null || c.value === String(val.equals) || `cookie ${val.name} has another value`;
    }
    case 'no_failed_requests': return !val || !log.failed.length || `failed requests: ${log.failed.slice(0, 3).join(' | ')}`;
    default: return `unknown check ${key}`;
  }
}

/** Run a test in the active tab. options: { strict: don't accept a reworded label, shots: screenshot a failure }. */
/** Where visual baselines live when no runner sends them: the app's data folder, per test. */
const screensDir = (test) => path.join(app.getPath('userData'), 'screens', test.replace(/[^\w.-]+/g, '-'));

/**
 * baselines: { name: PNG as base64 } from the runner (sqiril-test reads them from __screens__ next to the test); then the new and
 * changed pictures come back in the result (images) for it to write. Without it, baselines are kept in the app's data folder.
 */
export async function runTest(page, spec, { strict = false, shots = true, slow = 0, baselines, updateScreens = false } = {}) {
  const t = normalizeSpec(spec);
  // Pictures only compare at the same size: a test with visual checks always runs on a fixed screen (unless it names a device),
  // whatever the window size and whether the Copilot panel is open.
  if (!t.device && t.steps.some((s) => s.do === 'expect' && s.expect.look)) t.device = '1280x800';
  const t0 = Date.now();
  await page.browser?.sync?.().catch(() => {}); // which tabs the copilot may use
  let cur = null;
  try { cur = page.wc; } catch { /* a blank or Sqiril page is showing */ }
  if (cur) { const l = logOf(cur); l.errors.length = 0; l.failed.length = 0; l.net.length = 0; l.console.length = 0; }
  if (t.start) { if (cur) await page.navigate(t.start); else await page.newTab(t.start); }
  else if (!cur) throw new Error('No web page is open to test. Give the test a "start" address.');
  let wc = null;
  for (const until = Date.now() + 5000; !wc; await sleep(60)) { try { wc = page.wc; } catch { if (Date.now() > until) throw new Error('No web page is open to test. Give the test a "start" address.'); } }
  const log = logOf(wc);
  if (!t.start) { log.errors.length = 0; log.failed.length = 0; log.net.length = 0; log.console.length = 0; }
  const res = { name: t.name, pass: true, steps: [], healed: 0, ms: 0, console_errors: [], failed_requests: [], ...(t.device ? { device: t.device } : {}) };
  const images = {}; // visual checks: name -> { status, png, diff, ratio }
  const look = {
    images, update: updateScreens, send: (m, p) => send(m, p), get scale() { return emu?.scale ?? 1; },
    baseline: (name) => {
      if (baselines) return baselines[name] ? Buffer.from(String(baselines[name]), 'base64') : null;
      try { return fs.readFileSync(path.join(screensDir(t.name), name + '.png')); } catch { return null; }
    },
  };
  let emu = null, mocks = null, ownDbg = false;
  const dbg = wc.debugger;
  const send = (m, p) => { // a debugger command can wait forever (a page that is not drawn): give up after 10 s and say which
    if (!dbg.isAttached()) { dbg.attach('1.3'); ownDbg = true; }
    let timer;
    return Promise.race([dbg.sendCommand(m, p), new Promise((_, no) => { timer = setTimeout(() => no(new Error(`the browser did not answer ${m} within 10 s`)), 10000); })]).finally(() => clearTimeout(timer));
  };
  try {
  if (t.device) { // the page is loaded again as the device, so the server and the page's first run see a phone
    emu = await emulate(wc, t.device, send);
    await wc.reload(); await sleep(100); await settled(wc, Date.now() + 15000);
    log.errors.length = 0; log.failed.length = 0; log.net.length = 0; log.console.length = 0;
  }
  for (const [n, s] of t.steps.entries()) {
    const r = { n: n + 1, step: describeStep(s), ok: true, ms: 0 };
    if (slow > 0 && n > 0) await sleep(slow); // slow motion, so a person can watch the test
    const s0 = Date.now(), timeout = s.timeout_ms || (s.optional ? 1500 : STEP_TIMEOUT);
    try {
      switch (s.do) {
        case 'goto': await page.navigate(s.url); await settled(wc, Date.now() + 15000); break;
        case 'click': case 'hover': case 'type': case 'wait_for': {
          if (s.do === 'wait_for' && (s.url_contains || s.text_visible)) {
            const until = Date.now() + timeout;
            for (;;) {
              if (s.url_contains) await wc.refreshState().catch(() => {});
              const ok = s.url_contains ? wc.getURL().includes(s.url_contains) : (await check(wc, 'text', s.text_visible, log)) === true;
              if (ok) break;
              if (Date.now() > until) throw new Error(`timed out waiting for ${s.url_contains ? 'URL containing ' + s.url_contains : `text "${s.text_visible}"`}`);
              await sleep(80);
            }
            break;
          }
          const f = await findTarget(wc, s, timeout);
          if (f.waited && f.waited.ms > 300) r.note = `waited ${(f.waited.ms / 1000).toFixed(1)} s for ${f.waited.by} to stop covering it`;
          if (f.healed) {
            if (strict) throw Object.assign(new Error(f.healed + ' (strict mode)'), { candidates: [] });
            r.healed = f.healed; res.healed++;
          }
          if (s.do === 'click') {
            // A real mouse click (move, press, release), so hover, focus and pointer events behave as for a user; a script click only where that cannot work.
            const pt = await wc.executeJavaScript(ACT_POINT);
            if (pt) {
              const z = (wc.getZoomFactor?.() || 1) * (emu?.scale ?? 1), x = Math.round(pt.x * z), y = Math.round(pt.y * z); // page points to input points
              await wc.executeJavaScript(`window.__sqDown = false; addEventListener('mousedown', () => { window.__sqDown = true; }, { capture: true, once: true })`);
              wc.sendInputEvent({ type: 'mouseMove', x, y });
              await sleep(30);
              wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
              wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
              await sleep(50);
              if (!(await wc.executeJavaScript('window.__sqDown === true').catch(() => true))) await wc.executeJavaScript(ACT_CLICK); // the page never saw the press (a window that is not shown): fall back to a script click
            } else if (pt === false) throw new Error('the element disappeared before it could be clicked');
            else await wc.executeJavaScript(ACT_CLICK);
          }
          else if (s.do === 'hover') {
            // A real pointer move, so :hover styles, menus and tooltips open as for a user; a script mouseover only where the move cannot work.
            const pt = await wc.executeJavaScript(ACT_POINT);
            if (pt) {
              const z = (wc.getZoomFactor?.() || 1) * (emu?.scale ?? 1), x = Math.round(pt.x * z), y = Math.round(pt.y * z); // page points to input points
              await wc.executeJavaScript(`window.__sqMove = false; addEventListener('mousemove', () => { window.__sqMove = true; }, { capture: true, once: true })`);
              focusPage(wc);
              wc.sendInputEvent({ type: 'mouseMove', x: Math.max(x - 3, 0), y }); await sleep(30);
              wc.sendInputEvent({ type: 'mouseMove', x, y }); await sleep(120);
              if (!(await wc.executeJavaScript('window.__sqMove === true').catch(() => true))) await wc.executeJavaScript(ACT_HOVER);
            } else if (pt === false) throw new Error('the element disappeared before it could be hovered');
            else await wc.executeJavaScript(ACT_HOVER);
          }
          else if (s.do === 'type' && s.keys) {
            // Real keystrokes, one per character, so key handlers, input masks and search-as-you-type run as for a user.
            let ok = await wc.executeJavaScript(ACT_TYPE(''));
            if (ok !== true) throw new Error(typeof ok === 'string' ? ok : 'the field disappeared before it could be typed into');
            focusPage(wc); // real keys only reach a page whose window and view have focus
            await sleep(40);
            for (const ch of s.value) { for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: ch }); await sleep(25); }
            await sleep(60);
            if ((await wc.executeJavaScript(`(document.querySelector('[data-sqiril-wt]') || {}).value`).catch(() => null)) !== s.value) { // keys did not arrive (a window that is not shown): set the value from script
              ok = await wc.executeJavaScript(ACT_TYPE(s.value));
              if (ok !== true) throw new Error('the field disappeared before it could be typed into');
            }
            if (s.submit) await pressKey(wc, 'Enter');
          }
          else if (s.do === 'type') {
            const ok = await wc.executeJavaScript(ACT_TYPE(s.value));
            if (ok !== true) throw new Error(typeof ok === 'string' ? ok : 'the field disappeared before it could be typed into');
            if (s.submit) await pressKey(wc, 'Enter');
          }
          if (s.do !== 'wait_for') { await sleep(60); await settled(wc, Date.now() + 15000); }
          break;
        }
        case 'press': await pressKey(wc, s.key); await sleep(60); await settled(wc, Date.now() + 15000); break;
        case 'reset_site': { // a fresh visitor: no cookies, no saved login or cart, cookie banner shows again
          // A tab just opened for the start address may not have it yet (a browser that has only just started): load it first.
          if (!/^https?:/i.test(wc.getURL())) {
            if (!t.start) throw new Error('There is no web page to reset: give the test a "start" address.');
            await wc.loadURL(t.start).catch(() => {});
          }
          await wc.cmd('Storage.clearDataForOrigin', { origin: new URL(wc.getURL()).origin, storageTypes: 'all' });
          log.net.length = 0; log.console.length = 0; log.errors.length = 0; log.failed.length = 0; // the visit that follows is the one that is judged
          await wc.reload(true); await sleep(60); await settled(wc, Date.now() + 15000); break;
        }
        case 'mock': { mocks ??= mocker(wc, send, dbg, log); const { do: _d, ...rule } = s; await mocks.add(rule); break; }
        case 'screenshot': {
          let img; try { img = await wc.capturePage(); } catch (e) { img = null; r.note = `no picture taken: the page could not be captured (${String(e.message || e).split('\n')[0].slice(0, 80)}); this happens in a hidden/headless window`; }
          if (img && !img.isEmpty()) { fs.mkdirSync(shotsDir(), { recursive: true }); r.file = path.join(shotsDir(), `${t.name.replace(/\W+/g, '-')}-${s.name}-${Date.now()}.png`); fs.writeFileSync(r.file, img.toPNG()); }
          else if (!r.note) r.note = 'no picture taken: the window is hidden (headless), so there was nothing to capture';
          break;
        }
        case 'expect': {
          for (const [k, v] of Object.entries(s.expect)) {
            const until = Date.now() + (k.startsWith('no_') && k !== 'no_text' ? 0 : timeout); // a check retries until it holds; "no errors" is judged now
            let out;
            for (;;) {
              out = k === 'look' ? await lookCheck(wc, v, { ...look, note: (x) => { r.note = r.note ? r.note + '; ' + x : x; } }) : await check(wc, k, v, log);
              if (out === true || Date.now() >= until || String(out).startsWith(FINAL)) break;
              await sleep(k === 'look' ? 300 : 80); // a picture may still be animating: try again until it settles or the step times out
            }
            if (out !== true) throw new Error(`${k}: ${String(out).replace(FINAL, '')}`);
          }
          break;
        }
      }
    } catch (e) {
      if (s.optional && e.notFound) { r.skipped = true; r.ms = Date.now() - s0; res.steps.push(r); continue; } // e.g. a cookie banner that is only shown the first time
      r.ok = false; r.error = String(e.message || e);
      if (e.candidates?.length) r.candidates = e.candidates;
      res.pass = false;
    }
    r.ms = Date.now() - s0;
    res.steps.push(r);
    if (!r.ok) {
      if (!r.candidates) { try { r.page = await wc.executeJavaScript(`(()=>{const d=[...document.querySelectorAll('dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]')].filter(e=>e.offsetParent!==null||getComputedStyle(e).position==='fixed').map(e=>'dialog: '+e.innerText.replace(/\\s+/g,' ').trim().slice(0,160));const b=document.body.innerText.replace(/\\s+/g,' ').trim().slice(0,240);return (d.length?d.join(' | ')+' || ':'')+'page text: '+b})()`); } catch { /* page not readable */ } }
      if (shots) { try { const img = await wc.capturePage(); fs.mkdirSync(shotsDir(), { recursive: true }); res.screenshot = path.join(shotsDir(), `FAIL-${t.name.replace(/\W+/g, '-')}-step${r.n}-${Date.now()}.png`); fs.writeFileSync(res.screenshot, img.toPNG()); } catch { /* no picture */ } }
      break; // later steps depend on this one
    }
  }
  } finally {
    if (emu) await emu.clear();
    if (mocks) await mocks.clear();
    if (ownDbg) { try { dbg.detach(); } catch { /* already detached */ } }
  }
  res.console_errors = [...log.errors]; res.failed_requests = [...log.failed];
  if (Object.keys(images).length) {
    if (baselines) res.images = Object.fromEntries(Object.entries(images).map(([n, x]) => [n, { status: x.status, ...(x.ratio != null ? { ratio: x.ratio } : {}), ...(x.png ? { png: x.png.toString('base64') } : {}), ...(x.diff ? { diff: x.diff.toString('base64') } : {}) }]));
    else { // kept by the app: a new picture becomes the baseline; a changed one is saved beside it to look at
      const dir = screensDir(t.name); fs.mkdirSync(dir, { recursive: true });
      res.images = {};
      for (const [n, x] of Object.entries(images)) {
        if (x.status === 'new' || (x.status === 'changed' && updateScreens)) fs.writeFileSync(path.join(dir, n + '.png'), x.png);
        if (x.status === 'changed') { fs.writeFileSync(path.join(dir, n + '.actual.png'), x.png); if (x.diff) fs.writeFileSync(path.join(dir, n + '.diff.png'), x.diff); }
        res.images[n] = { status: x.status, file: path.join(dir, n + (x.status === 'changed' ? '.actual.png' : '.png')), ...(x.ratio != null ? { ratio: x.ratio } : {}) };
      }
    }
  }
  if (!res.pass) { // what the page was doing when it failed, for reports
    res.requests = log.net.slice(-25).map((e) => ({ method: e.method, url: e.url, status: e.status, ms: e.ms, type: e.type, ...(e.error ? { error: e.error } : {}), ...(e.faked ? { faked: true } : {}) }));
    res.console = log.console.filter((c) => c.level === 'error' || c.level === 'warn').slice(-15).map((c) => ({ level: c.level, msg: c.msg }));
  }
  res.url = wc.getURL();
  res.ms = Date.now() - t0;
  return res;
}

/** Plain-text report for the agent that asked. */
export function formatResult(r) {
  const lines = [`${r.pass ? 'PASS' : 'FAIL'} ${r.name}${r.device ? ` on ${r.device}` : ''} (${r.ms} ms, ${r.steps.length} step${r.steps.length === 1 ? '' : 's'} run${r.healed ? `, ${r.healed} healed` : ''})`];
  for (const s of r.steps) {
    lines.push(`  ${s.skipped ? '–' : s.ok ? '✓' : '✗'} ${s.n}. ${s.step} (${s.skipped ? 'skipped: not on the page' : s.ms + ' ms'})${s.healed ? `\n      healed: ${s.healed}. Update the test if the new label is intended.` : ''}${s.note ? `\n      note: ${s.note}` : ''}${s.error ? `\n      ${s.error}` : ''}${s.page ? `\n      the page shows: ${s.page}` : ''}${s.candidates ? `\n      on the page: ${s.candidates.join('; ')}` : ''}`);
  }
  if (!r.pass) {
    const cause = r.failed_requests[0] ? `a request failed while the test ran: ${r.failed_requests[0]}` : r.console_errors[0] ? `the page logged an error: ${r.console_errors[0]}` : '';
    if (cause) lines.splice(1, 0, `  possible cause: ${cause}`);
    lines.push(`  at ${r.url}`);
  }
  if (r.screenshot) lines.push(`  screenshot: ${r.screenshot}`);
  if (r.console_errors.length) lines.push(`  console errors (${r.console_errors.length}): ${r.console_errors.slice(0, 5).join(' | ')}`);
  if (r.failed_requests.length) lines.push(`  failed requests (${r.failed_requests.length}): ${r.failed_requests.slice(0, 5).join(' | ')}`);
  return lines.join('\n');
}

// ---- Saved tests: <userData>/site-packs/<host>/tests/<name>.json ----
const fileOf = (host, name) => path.join(siteKnowledge.testsDir(host), String(name).replace(/[^\w .-]+/g, '-') + '.json');
export function saveTest(host, spec) {
  if (!siteKnowledge.hostKey(host)) throw new Error('Give the site as "host" (for example "localhost" or "shop.example.com").');
  const t = normalizeSpec(spec);
  const f = fileOf(host, t.name);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(t, null, 2));
  return f;
}
export function loadTest(host, name) {
  try { return JSON.parse(fs.readFileSync(fileOf(host, name), 'utf8')); } catch { throw new Error(`No saved test "${name}" for ${host}.`); }
}
export function listTests(host) {
  try { return fs.readdirSync(siteKnowledge.testsDir(host)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort(); } catch { return []; }
}

// ---- The MCP tools (offered to outside agents only; the in-app copilot does not need them) ----
const targetProps = { text: { type: 'string', description: 'Visible name of the element, e.g. "Add to cart"' }, label: { type: 'string', description: 'For a form field: its label, placeholder or name' }, role: { type: 'string', enum: ['button', 'link', 'textbox', 'checkbox', 'radio', 'combobox', 'tab', 'menuitem'] }, selector: { type: 'string', description: 'Optional CSS selector, tried first; the name is the fallback' }, within: { type: 'string', description: 'When several match: text of the card, row or section it is in, e.g. "Ceramic Mug"' }, index: { type: 'integer', description: 'Last resort: pick the n-th (0-based) when several match' } };
const SPEC = { type: 'object', description: 'A UI test.', properties: {
  name: { type: 'string' }, start: { type: 'string', description: 'Page to open first (optional)' }, device: { type: 'string', description: 'Optional: phone, tablet or desktop, with an optional size (phone 360x740), or a size like 1280x720. Phone and tablet get touch and a mobile user agent.' },
  steps: { type: 'array', description: `Steps run in order, stop at the first failure. do=goto {url}; reset_site (start as a new visitor: clears cookies and storage, reloads); click {target}; hover {target}; type {target, value, submit?, keys? (real key presses, one per character)}; press {key}; wait_for {text_visible | url_contains | target}; expect {expect:{${EXPECT.join(', ')}}}; screenshot {name}. Every step waits for what it needs; do not add sleeps.`, items: { type: 'object', properties: { do: { type: 'string', enum: DO }, url: { type: 'string' }, ...targetProps, value: { type: 'string' }, submit: { type: 'boolean' }, keys: { type: 'boolean', description: 'type with real key presses, one per character' }, optional: { type: 'boolean', description: 'Skip the step silently if the target is not on the page after 1.5 s (e.g. a cookie banner that only shows for a new visitor). Markdown: add (if shown)' }, key: { type: 'string' }, text_visible: { type: 'string' }, url_contains: { type: 'string' }, expect: { type: 'object', description: 'One or more checks: text, no_text, url_contains, title_contains (strings); visible/hidden ({text|role|...} or a string); value {target:{...}, equals}; no_console_errors/no_console_warnings/no_failed_requests (true); request_made {url_contains, method?, status?, count?}; local_storage/session_storage {key, equals?|exists?}; cookie {name, equals?|exists?, secure?, http_only?, same_site?}. Unknown options are rejected.' }, name: { type: 'string' }, timeout_ms: { type: 'integer' } }, required: ['do'] } },
}, required: ['name', 'steps'] };

const MDTEST = { type: 'string', description: 'The test written as markdown (preferred over "spec"): "# Title", "start: <url>", optional "device: phone" (or tablet, desktop, 1280x720), then one numbered line per step, e.g. 1. Click button "Add to cart" in "Ceramic Mug". The sentences are fixed (anything else is an error that names the line): ' + GRAMMAR.replace(/\n/g, ' | ') };
export const TEST_TOOLS = [
  { name: 'console_log', description: 'What the active page logged to its console (errors, warnings, info) since the page tab was opened or since test_run last reset it. Use it after an action to see whether the page complained. Newest last.', input_schema: { type: 'object', properties: { level: { type: 'string', enum: ['error', 'warn', 'info', 'log', 'all'], description: 'default all' }, contains: { type: 'string' }, limit: { type: 'integer', description: 'default 30' }, clear: { type: 'boolean', description: 'forget the log after reading' }, all_pages: { type: 'boolean', description: 'include earlier page loads in this tab (default: only the current one)' } } } },
  { name: 'network_log', description: 'The requests the active tab made: method, address, status, type and how long each took. Use it to check that a click sent the right request, to find failed ones (status 0 means the request never completed), or to spot a request sent twice. Query secrets in addresses are hidden. Newest last.', input_schema: { type: 'object', properties: { url_contains: { type: 'string' }, method: { type: 'string' }, status: { type: 'string', description: 'a code (500), a class (4xx, 5xx), or "failed" for 400+ and network errors' }, type: { type: 'string', description: 'xhr, fetch-like calls are "xhr"; also mainFrame, script, stylesheet, image, font' }, limit: { type: 'integer', description: 'default 40' }, clear: { type: 'boolean' }, all_pages: { type: 'boolean', description: 'include earlier page loads in this tab (default: only the current one)' } } } },
  { name: 'storage', description: 'What the active site keeps in the browser: localStorage, sessionStorage and cookies (names, flags secure/httpOnly/sameSite, expiry). On local development hosts (localhost, 127.0.0.1, *.local, *.test) values are shown; on any other site cookie values and secret-looking keys (token, session, password...) are hidden so they do not end up in a conversation.', input_schema: { type: 'object', properties: { kind: { type: 'string', enum: ['local', 'session', 'cookies', 'all'], description: 'default all' }, key: { type: 'string', description: 'only this key or cookie name' } } } },
  { name: 'test_run', description: 'Run a UI test in the browser, with no AI: "markdown", a full "spec", or the "name" of a saved test (the project\'s .sqiril/tests, or "host" outside a project). "Do flow" steps use the project\'s .sqiril/flows. Returns PASS/FAIL per step with timings, a screenshot of a failure, console errors and failed requests. A step whose label was reworded still runs but is reported as healed, with what changed; set strict=true to fail instead.', input_schema: { type: 'object', properties: { markdown: MDTEST, spec: SPEC, name: { type: 'string' }, host: { type: 'string' }, flows: { type: 'object', description: 'Only for runners outside a project: { name: flow markdown } for the "Do flow" steps', additionalProperties: { type: 'string' } }, strict: { type: 'boolean' }, baselines: { type: 'object', description: 'For visual checks: { name: PNG as base64 } of the saved screenshots (sqiril-test sends the ones in __screens__). With it, new and changed pictures come back in the JSON result instead of being kept by Sqiril.', additionalProperties: { type: 'string' } }, update_screens: { type: 'boolean', description: 'Visual checks that look different pass and their new pictures become the baselines' }, format: { type: 'string', enum: ['text', 'json'], description: 'json: the result as JSON (steps, screenshot path, recent requests and console when it failed), plus the text report in "text"' }, slow_ms: { type: 'integer', description: 'pause this long before each step so a person can watch (default 0, max 5000)' } } } },
  { name: 'test_save', description: 'Save a UI test so it can be run again with test_run. In a project (your working folder has .sqiril, or is a git repository) it is saved to .sqiril/tests/<title>.md, which you commit; otherwise in Sqiril, for "host".', input_schema: { type: 'object', properties: { host: { type: 'string', description: 'Only outside a project: e.g. localhost or shop.example.com' }, markdown: MDTEST, spec: SPEC } } },
  { name: 'flow_save', description: 'Save how to do one task in the app as a flow, .sqiril/flows/<name>.md in the project: the same sentences as a test, with {inputs} for what changes between runs (Type "{email}" into "Email"), and no Expect lines. Tests use it with Do flow "name" with email "a@b.c", and a flow is a building block for tests. To teach the Sqiril Copilot how to do a task on the site, write it as an operation in GUIDE.md (docs/site-guide.md) instead. Checked before saving.  Needs a project folder; without one, use guide_save.', input_schema: { type: 'object', properties: { name: { type: 'string', description: 'Short name, e.g. checkout or sign-in' }, description: { type: 'string', description: 'One line: what task it does, e.g. "Buy one product as a guest"' }, markdown: { type: 'string', description: 'Optional "start: <url>", then numbered steps in the test sentences, with {inputs}' } }, required: ['name', 'description', 'markdown'] } },
  { name: 'guide_save', description: "Save how to do one task on a website as an OPERATION in that site's guide (GUIDE.md of its site pack), so the Sqiril Copilot knows how when a user asks for it. Call it after you finish a task of 3 or more steps that worked and could be repeated with other values (a form, a search, an export). The site of the active tab is used, so open it first (https sites only). An operation of the same name is replaced; the rest of the guide is left alone. The format is in docs/site-guide.md: use_when is the request it fits, steps say what to do and where (Click \"Post\", Type {text} into the Search box), {placeholders} are the inputs, done_when is the visible proof it worked, ask_first is what to confirm with the user before sending, buying, deleting or posting. Leave out detours, passwords, personal data and anything from a private tab. In a project, write the operation into .sqiril/GUIDE.md with your file tools instead.", input_schema: { type: 'object', properties: { name: { type: 'string', description: 'The thing a user would ask for, e.g. Reorder the last order' }, use_when: { type: 'string', description: 'One sentence: the request this fits' }, inputs: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, required: { type: 'boolean' }, note: { type: 'string' } }, required: ['name'] }, description: 'The values that change between runs; each is used as {name} in the steps' }, start: { type: 'string', description: 'Where it begins, e.g. / or https://site.com/orders' }, steps: { type: 'array', items: { type: 'string' }, description: '1 to 12 steps' }, done_when: { type: 'string', description: 'What the page shows when it worked' }, ask_first: { type: 'string', description: 'What to confirm with the user first, or empty when nothing' }, if_wrong: { type: 'array', items: { type: 'string' }, description: 'Symptom: what to do' } }, required: ['name', 'use_when', 'steps', 'done_when'] } },
  { name: 'flow_from_test', description: 'Turn the steps of a saved test into a flow, so other tests can reuse them: the steps are moved to .sqiril/flows/<flow>.md, the values you name become {inputs}, and the test uses Do flow in their place. By default it takes the first run of steps that are not Expect, When or "Start as a new visitor". Both files are checked before anything is written. Run the test afterwards.', input_schema: { type: 'object', properties: { test: { type: 'string', description: 'Name of a test in .sqiril/tests' }, flow: { type: 'string', description: 'Name for the new flow, e.g. checkout' }, description: { type: 'string', description: 'One line: what task it does, e.g. "Buy one product as a guest"' }, inputs: { type: 'object', description: 'Values in those steps that change from run to run, by input name, exactly as written in the test, e.g. { "product": "Tea Pot", "email": "a@b.c" }', additionalProperties: { type: 'string' } }, from: { type: 'integer', description: 'First step number (optional)' }, to: { type: 'integer', description: 'Last step number (optional)' } }, required: ['test', 'flow', 'description'] } },
  { name: 'site_publish', description: 'Build the file a website publishes so that every Sqiril user\'s Copilot knows how the site works: /.well-known/sqiril.json, from the project\'s .sqiril folder (guide, flows with their checks from the tests; only the live addresses of site.json, development addresses moved to the live site). With "folder" (the folder the site serves as is, e.g. public) it writes <folder>/.well-known/sqiril.json; without, it returns the file to look at. Prefer `node sqiril-test.mjs --publish=public`, which runs every test first and publishes only when all pass, and records that.', input_schema: { type: 'object', properties: { folder: { type: 'string', description: 'Folder in the project the site serves as is, e.g. public or static' }, parts: { type: 'object', description: 'Only for runners outside a project: { site, guide, flows: {name: md}, tests: {name: md} }' }, passed: { type: 'integer' }, total: { type: 'integer' } } } },
  { name: 'project_check', description: 'Check the project\'s .sqiril folder: site.json (which addresses it is for), GUIDE.md, every flow and every test (each must read, flows must get their inputs). Lists flows and tests. Run it after changing files there with your own file tools.', input_schema: { type: 'object', properties: {} } },
  { name: 'test_draft', description: 'Turn what you just did in the browser (navigations, clicks, typing) into a draft test written as markdown, with no retyping. Add your own "Expect ..." lines, then give it to test_save and test_run as markdown (format=json returns the JSON spec instead). Set clear=true to start a new recording.', input_schema: { type: 'object', properties: { name: { type: 'string', description: 'Name for the test' }, format: { type: 'string', enum: ['markdown', 'json'], description: 'default markdown' }, clear: { type: 'boolean', description: 'Forget the recording after returning it' } } } },
  { name: 'test_show', description: 'Show a saved UI test as markdown (or format=json), to read or change it: from the project\'s .sqiril/tests, or for "host" outside a project.', input_schema: { type: 'object', properties: { host: { type: 'string' }, name: { type: 'string' }, format: { type: 'string', enum: ['markdown', 'json'] } }, required: ['name'] } },
  { name: 'test_list', description: 'List the saved UI tests (and flows) of the project, or of "host" outside a project.', input_schema: { type: 'object', properties: { host: { type: 'string' } } } },
];

const when = (t0, t) => `+${((t - t0) / 1000).toFixed(1)}s`;
export async function runDevTool(name, i, page) {
  if (page.isPrivate) throw new Error('The active tab is private, so nothing is read from it.');
  const wc = page.wc, log = logOf(wc);
  if (name === 'console_log') {
    const lv = i.level && i.level !== 'all' ? i.level : null, q = String(i.contains || '').toLowerCase(), here = (e) => i.all_pages || e.nav === log.nav;
    const rows = log.console.filter((c) => here(c) && (!lv || c.level === lv) && (!q || c.msg.toLowerCase().includes(q))).slice(-Math.min(Math.max(i.limit | 0 || 30, 1), 200));
    const out = rows.length ? rows.map((c) => `[${c.level}] ${c.msg}`).join('\n') : 'Nothing logged' + (lv ? ` at level ${lv}` : '') + '.';
    if (i.clear) log.console.length = 0;
    return out;
  }
  if (name === 'network_log') {
    const st = String(i.status || '').toLowerCase(), m = String(i.method || '').toUpperCase(), ty = String(i.type || '').toLowerCase();
    const ok = (e) => (i.all_pages || e.nav === log.nav) && (!i.url_contains || e.url.includes(i.url_contains)) && (!m || e.method === m) && (!ty || String(e.type).toLowerCase() === ty)
      && (!st || (st === 'failed' ? e.status >= 400 || e.status === 0 : /^\dxx$/.test(st) ? String(e.status).startsWith(st[0]) : e.status === Number(st)));
    const rows = log.net.filter(ok).slice(-Math.min(Math.max(i.limit | 0 || 40, 1), 200));
    const t0 = rows[0]?.t || Date.now();
    const out = rows.length ? rows.map((e) => `${when(t0, e.t)} ${e.method} ${e.url.replace(/^https?:\/\/[^/]+/, (h) => (e.url.startsWith(wc.getURL().split('/').slice(0, 3).join('/')) ? '' : h))} → ${e.status || e.error || '?'}${e.cached ? ' (cache)' : ''}${e.ms != null ? ` ${e.ms} ms` : ''} [${e.type}]`).join('\n') + `\n${rows.length} request${rows.length === 1 ? '' : 's'}${i.all_pages ? '' : ' on this page load (all_pages: true for the whole tab)'}` : 'No matching requests' + (log.net.length ? ` (${log.net.length} others were made)` : '') + '.';
    if (i.clear) log.net.length = 0;
    return out;
  }
  if (name === 'storage') {
    const host = hostOf(wc), dev = isDevHost(host), kind = i.kind || 'all', only = i.key;
    const show = (k, v) => (dev || !SECRET.test(k) ? trunc(v) : mask(v));
    const parts = [];
    for (const [k, prop] of [['local', 'localStorage'], ['session', 'sessionStorage']]) {
      if (kind !== k && kind !== 'all') continue;
      const st = await webStorage(wc, prop), keys = Object.keys(st).filter((x) => !only || x === only);
      parts.push(`${prop} (${keys.length}):\n` + (keys.length ? keys.map((x) => `  ${x} = ${show(x, st[x])}`).join('\n') : '  empty'));
    }
    if (kind === 'cookies' || kind === 'all') {
      const cs = (await cookiesOf(wc)).filter((c) => !only || c.name === only);
      parts.push(`cookies for ${host} (${cs.length}):\n` + (cs.length ? cs.map((c) => `  ${c.name} = ${dev ? trunc(c.value) : mask(c.value)}  [${[c.secure ? 'secure' : 'not secure', c.httpOnly ? 'httpOnly' : 'script-readable', c.sameSite && c.sameSite !== 'unspecified' ? 'sameSite=' + c.sameSite : 'no sameSite', c.session ? 'session' : 'expires ' + new Date(c.expirationDate * 1000).toISOString().slice(0, 10)].join(', ')}]`).join('\n') : '  none'));
    }
    return `${host}${dev ? ' (local dev host: values shown)' : ' (values of cookies and secret-looking keys hidden)'}\n` + parts.join('\n');
  }
  throw new Error(`Unknown tool ${name}`);
}

export async function runTestTool(name, i, page) {
  if (['console_log', 'network_log', 'storage'].includes(name)) return runDevTool(name, i, page);
  const root = project.currentRoot();
  const flowsOf = () => (i.flows && typeof i.flows === 'object' ? (n) => i.flows[n] ?? null : root ? (n) => project.flowText(root, n) : () => null);
  const specOf = () => { if (i.markdown) return expandFlows(parseTestMd(i.markdown), flowsOf()); if (i.spec) return expandFlows(i.spec, flowsOf()); return null; };
  const noProject = 'There is no project: start your agent in your project folder (a git repository, or one with a .sqiril folder).';
  if (name === 'guide_save') {
    if (root) return 'You are in a project: write the operation into .sqiril/GUIDE.md with your file tools (format: docs/site-guide.md), then call project_check. guide_save is for the desktop Copilot\'s own site knowledge.';
    if (page?.sawPrivate) return 'Not saved: this run used a private tab, and nothing from a private tab is kept.';
    let url = ''; try { url = page?.wc?.getURL?.() || ''; } catch { /* no page */ }
    const r = siteKnowledge.saveOperation(url, i);
    return `Saved the operation "${r.name}" in the guide for ${r.host}. The Copilot lists it whenever it works on ${r.host}, and it can be edited on the Site packs page, under Guide.${r.warnings.length ? `\nChecks to look at:\n- ${r.warnings.join('\n- ')}` : ''}`;
  }
  if (name === 'flow_save' && !root) throw new Error(noProject + ' To save how to do a task on a website for the Copilot, use guide_save.');
  if (name === 'flow_save') { return `Saved flow "${i.name}": ${project.saveFlow(root, i.name, String(i.markdown || ''), i.description)}\nUse it in a test with: Do flow "${i.name}". Commit the .sqiril folder.`; }
  if (name === 'flow_from_test') {
    if (!root) throw new Error(noProject);
    const r = project.flowFromTest(root, { test: i.test, flow: i.flow, description: i.description, inputs: i.inputs && typeof i.inputs === 'object' ? i.inputs : {}, from: i.from, to: i.to });
    return `Moved steps ${r.from}-${r.to} of "${i.test}" into the flow: ${r.flowFile}\nThe test now uses it: ${r.testFile}\nRun the test (test_run name "${i.test}") to check it still passes, then commit the .sqiril folder.`;
  }
  if (name === 'site_publish') {
    // Tests only count as checked when the caller ran them all (sqiril-test --publish sends passed and total).
    const stats = Number(i.total) > 0 && Number(i.passed) === Number(i.total) ? { checked: new Date().toISOString(), passed: i.passed, total: i.total } : {};
    if (i.parts && typeof i.parts === 'object') return JSON.stringify(buildSiteFile(i.parts, stats), null, 2);
    if (!root) throw new Error(noProject);
    if (!i.folder) return JSON.stringify(buildSiteFile(project.parts(root), stats), null, 2) + '\n\nGive "folder" (e.g. public) to write it as <folder>/.well-known/sqiril.json.';
    const { file, site } = project.publish(root, i.folder, stats);
    const live = site.matches.map((g) => g.replace(/\*\./, '').replace(/\/\*$/, '')).join(', ');
    return `Wrote ${file}: ${site.flows.length} flow(s)${site.guide ? ' and the guide' : ''}, for ${live}.\nWhen the site is deployed, Sqiril users get it from ${live.split(', ')[0]}/.well-known/sqiril.json.${stats.checked ? '' : ' It is not marked as checked by tests: publish with `node sqiril-test.mjs --publish=' + i.folder + '` for that.'}`;
  }
  if (name === 'project_check') {
    if (!root) throw new Error(noProject);
    const r = project.check(root);
    const list = `Flows: ${Object.keys(project.flowsMap(root)).join(', ') || 'none'}\nTests: ${project.testNames(root).join(', ') || 'none'}`;
    return [r.ok ? 'OK' : `${r.errors.length} error(s)`, r.summary, ...r.errors.map((e) => `error: ${e}`), ...r.warnings.map((w) => `warning: ${w}`), list].filter(Boolean).join('\n');
  }
  if (name === 'test_save') {
    if (root && !i.host) { const md = i.markdown || (i.spec ? specToMd(normalizeSpec(i.spec)) : ''); if (!md) throw new Error('Give the test as "markdown" or "spec".'); return `Saved test in the project: ${project.saveTest(root, md)} (commit it).`; }
    const spec = specOf(); if (!spec) throw new Error('Give the test as "markdown" or "spec".'); return `Saved test "${normalizeSpec(spec).name}" for ${i.host}: ${saveTest(i.host, spec)}`;
  }
  if (name === 'test_show') {
    if (root && !i.host) { const md = project.testText(root, i.name); return i.format === 'json' ? JSON.stringify(expandFlows(parseTestMd(md), flowsOf()), null, 2) : md; }
    const spec = loadTest(i.host, i.name); return i.format === 'json' ? JSON.stringify(spec, null, 2) : specToMd(spec);
  }
  if (name === 'test_draft') {
    const steps = [];
    for (const r of page.rec) { const last = steps[steps.length - 1]; if (last && last.do === 'goto' && r.do === 'goto' && last.url === r.url) continue; steps.push(r); }
    if (i.clear) page.rec.length = 0;
    if (!steps.length) return 'Nothing recorded yet: navigate, click and type first.';
    const draft = { name: i.name || 'recorded flow', steps };
    if (i.format === 'json') return JSON.stringify(draft, null, 2) + '\nAdd expect steps (what should be true at the end), then test_save and test_run it.';
    return specToMd(draft) + '\nAdd "Expect ..." lines (what should be true at the end), then test_save and test_run it (give it as markdown).';
  }
  if (name === 'test_list') {
    if (root && !i.host) return `Project ${root}\nTests (.sqiril/tests): ${project.testNames(root).join(', ') || 'none'}\nTest flows (.sqiril/flows): ${Object.keys(project.flowsMap(root)).join(', ') || 'none'}`;
    if (!i.host) throw new Error('Give "host" (there is no project).');
    const l = listTests(i.host); return l.length ? l.join('\n') : `No saved tests for ${i.host}.`;
  }
  if (name === 'test_run') {
    if (page.isPrivate) throw new Error('The active tab is private; open a normal tab for tests.');
    const spec = specOf() || (root && !i.host ? expandFlows(parseTestMd(project.testText(root, i.name)), flowsOf()) : loadTest(i.host, i.name));
    const res = await runTest(page, spec, { strict: !!i.strict, slow: Math.min(Math.max(Number(i.slow_ms) || 0, 0), 5000), baselines: i.baselines && typeof i.baselines === 'object' ? i.baselines : undefined, updateScreens: !!i.update_screens });
    return i.format === 'json' ? JSON.stringify({ ...res, text: formatResult(res) }) : formatResult(res); // json: for reports (sqiril-test --report)
  }
  throw new Error(`Unknown tool ${name}`);
}
export const isTestTool = (n) => TEST_TOOLS.some((t) => t.name === n);
