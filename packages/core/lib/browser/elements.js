// read_elements: many elements of the page at once (the rows of a table, the items of a list, search results, links), as one compact list.
// The model gives a CSS selector and which attributes it wants. It never gives code: the script below is fixed, runs in the page, only reads,
// and a password or card field is never read. A list that loads as you scroll (a virtual or infinite list) is scrolled by the script itself,
// collecting every row it meets, and put back where it was.
import { defang } from '../safety/action-guard.js';

export const MAX_LIMIT = 300;
const MAX_STEPS = 40; // scroll steps (about 260 ms each): at most about 12 seconds in the page

// Runs inside the page (it is turned into source text, so it must not use anything from this file).
async function elementsInPage(o) {
  const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const SECRET = /pass(word|wd)|card ?(number|no|num)|cardnumber|cc-?num|\bcvv|\bcvc|\bcsc\b|security code|expir/i;
  const secret = (el) => {
    if (!el || !/^(INPUT|TEXTAREA)$/.test(el.tagName)) return false;
    const ac = String(el.getAttribute('autocomplete') || '').toLowerCase();
    return el.type === 'password' || /\b(current|new)-password\b|\bcc-/.test(ac) || SECRET.test((el.name || '') + ' ' + (el.id || ''));
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none';
  };
  let all;
  try { all = document.querySelectorAll(o.selector); } catch (e) { return { error: 'That is not a valid CSS selector: ' + String(e.message || e).slice(0, 120) }; }
  const read = (el) => {
    let text = clean(el.innerText);
    if (!text && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) text = secret(el) ? '' : clean(el.value);
    const row = { text: text.slice(0, o.maxText), attrs: {} };
    const cells = [...el.children].filter((c) => /^(TD|TH)$/.test(c.tagName) || /^(cell|gridcell|columnheader|rowheader)$/.test(c.getAttribute('role') || ''));
    if (cells.length > 1) row.cells = cells.map((c) => clean(c.innerText).slice(0, o.maxText));
    for (const f of o.fields) {
      let v = '';
      if (f === 'value') v = secret(el) ? '' : String(el.value == null ? (el.getAttribute('value') || '') : el.value);
      else if (f === 'href') { const a = el.matches('a[href]') ? el : (el.querySelector('a[href]') || el.closest('a[href]')); v = a ? a.href : ''; }
      else if (f === 'src') { const m = el.matches('[src]') ? el : el.querySelector('[src]'); v = m ? m.src || m.getAttribute('src') || '' : ''; }
      else v = el.getAttribute(f) || '';
      if (v) row.attrs[f] = String(v).slice(0, 300);
    }
    return row;
  };
  const keyOf = (r) => r.text + '\u0001' + (r.cells || []).join('\u0002') + '\u0001' + JSON.stringify(r.attrs);
  const collect = (seen) => {
    let added = 0;
    for (const el of document.querySelectorAll(o.selector)) {
      if (!visible(el)) continue;
      const r = read(el), k = keyOf(r);
      if (!seen.has(k)) { seen.set(k, r); added++; }
    }
    return added;
  };
  const meta = { url: location.href, title: document.title };
  if (!o.scroll) {
    const rows = [];
    for (const el of all) if (visible(el)) rows.push(read(el));
    return { ...meta, total: rows.length, rows: rows.slice(o.offset, o.offset + o.limit), scrolled: false };
  }
  // A list that loads as it is scrolled: go through its own scroll box from the top, collecting what appears, then put it back.
  const first = [...all].find(visible);
  if (!first) return { ...meta, total: 0, rows: [], scrolled: false };
  const boxOf = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 4) return p;
    }
    return document.scrollingElement || document.documentElement;
  };
  const box = boxOf(first), startAt = box.scrollTop, want = o.offset + o.limit, seen = new Map();
  box.scrollTop = 0;
  await sleep(200);
  let still = 0;
  for (let step = 0; step < o.maxSteps && seen.size < want; step++) {
    still = collect(seen) ? 0 : still + 1;
    if (seen.size >= want || still >= 3) break;
    const before = box.scrollTop;
    box.scrollTop = before + Math.max(200, Math.floor(box.clientHeight * 0.8));
    await sleep(260);
    if (box.scrollTop === before) { // the end, or the list is waiting for more: give it a moment
      await sleep(700);
      if (!collect(seen)) break;
    }
  }
  box.scrollTop = startAt;
  const rows = [...seen.values()];
  return { ...meta, total: rows.length, rows: rows.slice(o.offset, o.offset + o.limit), scrolled: true };
}

/** What the model asked for, made safe: a selector (text), a few attribute names, a count and a start. */
export function normalize(i = {}) {
  const num = (v, d, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(Number(v)) ? Math.floor(Number(v)) : d));
  const selector = String(i.selector || '').trim().slice(0, 500);
  if (!selector) throw new Error("read_elements needs a CSS selector for the items, such as 'table tbody tr', '[role=row]' or 'li'.");
  const fields = (Array.isArray(i.fields) ? i.fields : []).map((f) => String(f).trim()).filter((f) => /^[a-zA-Z][\w:.-]{0,40}$/.test(f) && !/^on/i.test(f)).slice(0, 6);
  return { selector, fields, limit: num(i.limit, 50, 1, MAX_LIMIT), offset: num(i.offset, 0, 0, 100000), maxText: num(i.max_text, 200, 20, 1000), scroll: i.scroll === true, maxSteps: MAX_STEPS };
}

export const elementsScript = (o) => `(${elementsInPage.toString()})(${JSON.stringify(o)})`;

/** The result as the model reads it: one line per element, wrapped as untrusted page content. */
export function format(res, o) {
  if (res.error) return res.error;
  const q = (s) => defang(String(s)).replace(/"/g, '%22');
  const from = o.offset + 1, to = o.offset + res.rows.length;
  const lines = res.rows.map((r, n) => {
    const body = r.cells ? r.cells.join(' | ') : r.text;
    const attrs = Object.entries(r.attrs).map(([k, v]) => ` [${k}=${v}]`).join('');
    return `${o.offset + n + 1}. ${body || '(empty)'}${attrs}`;
  });
  const more = res.total > to
    ? `\n${res.total - to} more: call read_elements again with offset=${to}${res.scrolled ? '' : ' (or scroll:true if the list loads as you scroll)'}.`
    : res.scrolled && res.total >= o.offset + o.limit ? `\nStopped at the limit of ${o.limit}: there may be more. Call again with offset=${to}.` : '';
  const none = res.rows.length ? '' : res.total === 0
    ? `\nNo visible element matches "${o.selector}".${res.scrolled ? '' : ' If the list loads as you scroll, set scroll:true. Take a snapshot to check the selector against the page.'}`
    : `\nThe offset ${o.offset} is past the end: only ${res.total} found.`;
  return `<page_elements url="${q(res.url)}" title="${q(res.title).slice(0, 120)}" selector="${q(o.selector)}" found="${res.total}" shown="${res.rows.length ? from + '-' + to : '0'}"${res.scrolled ? ' scrolled="yes"' : ''}>\n` +
    defang(lines.join('\n')) + `${more}${none}\n</page_elements>`;
}

/** The tool: read the elements of the page `wc` shows. Read-only. */
export async function readElements(wc, input) {
  const o = normalize(input);
  const res = await wc.executeJavaScript(elementsScript(o));
  return format(res, o);
}
