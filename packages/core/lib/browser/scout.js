// page_map: what the page offers, found by plain code with no model: the repeated rows or items (with a CSS selector that read_elements can use as it is),
// the tables, the forms and their fields (each with a handle), and the search box. The model then picks from this short map instead of guessing selectors.
// The script below is fixed text, runs in the page and only reads. A password or card field is listed as "(hidden)" and its value is never read.
import { defang } from '../safety/action-guard.js';

const MAX_LISTS = 4, MAX_FORMS = 3, MAX_FIELDS = 12;

// Runs inside the page (it is turned into source text, so it must not use anything from this file).
function scoutInPage(o) {
  const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const SECRET = /pass(word|wd)|card ?(number|no|num)|cardnumber|cc-?num|\bcvv|\bcvc|\bcsc\b|security code|expir/i;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none';
  };
  const secret = (el) => {
    if (!/^(INPUT|TEXTAREA)$/.test(el.tagName)) return false;
    const ac = String(el.getAttribute('autocomplete') || '').toLowerCase();
    return el.type === 'password' || /\b(current|new)-password\b|\bcc-/.test(ac) || SECRET.test((el.name || '') + ' ' + (el.id || ''));
  };
  const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^\w-]/g, '\\$&'));
  const count = (sel) => { try { return document.querySelectorAll(sel).length; } catch { return 0; } };
  // The steadiest handle an element has, in order: a test id, an id, a name, an aria-label; only if it finds exactly this element.
  const handle = (el) => {
    const tries = [];
    for (const a of ['data-testid', 'data-test', 'data-cy', 'data-qa']) if (el.getAttribute(a)) tries.push(`[${a}="${el.getAttribute(a).replace(/["\\]/g, '')}"]`);
    if (el.id && !/\d{4,}|^[:_]|[a-f0-9]{8,}/i.test(el.id)) tries.push('#' + esc(el.id));
    if (el.getAttribute('name')) tries.push(`${el.tagName.toLowerCase()}[name="${el.getAttribute('name').replace(/["\\]/g, '')}"]`);
    if (el.getAttribute('aria-label')) tries.push(`${el.tagName.toLowerCase()}[aria-label="${el.getAttribute('aria-label').replace(/["\\]/g, '')}"]`);
    for (const t of tries) if (count(t) === 1 && document.querySelector(t) === el) return t;
    return '';
  };
  const nameOf = (e) => clean(e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].innerText) || e.placeholder || e.name || e.title || '').slice(0, 60);

  // Repeated items: an element whose children are many and alike (same tag, same class list), most of them with text. Class names that look generated are not used.
  const steadyClass = (c) => c && c.length < 40 && !/\d{3,}|^[a-z]{1,2}-?[A-Za-z0-9_]{5,}$|^css-|^_|[A-Za-z0-9]{12,}/.test(c);
  const lists = [];
  const seenSel = new Set();
  for (const parent of document.querySelectorAll('ul, ol, tbody, table, [role=list], [role=grid], [role=table], [role=feed], main, section, div')) {
    if (lists.length >= 30) break;
    const kids = [...parent.children].filter((c) => c.nodeType === 1 && !/^(SCRIPT|STYLE|LINK)$/.test(c.tagName));
    if (kids.length < 3 || !visible(parent)) continue;
    const sig = (c) => c.tagName + '.' + [...c.classList].filter(steadyClass).sort().join('.');
    const groups = new Map();
    for (const c of kids) { const k = sig(c); (groups.get(k) || groups.set(k, []).get(k)).push(c); }
    for (const [k, g] of groups) {
      if (g.length < 3 || g.length < kids.length * 0.6) continue;
      const shown = g.filter(visible).filter((c) => clean(c.innerText).length > 1);
      if (shown.length < 3) continue;
      const first = g[0], tag = first.tagName.toLowerCase();
      const cls = [...first.classList].filter(steadyClass).slice(0, 2).map((c) => '.' + esc(c)).join('');
      const role = first.getAttribute('role');
      const own = (role && /^(row|listitem|article|option)$/.test(role)) ? `[role=${role}]` : tag + cls;
      // Make the selector reach just these items: prefix it with the parent's own handle or tag until it counts the same.
      let sel = own;
      const ph = handle(parent) || (parent.tagName !== 'DIV' ? parent.tagName.toLowerCase() : '');
      if (ph) sel = `${ph} > ${own}`;
      let n = count(sel);
      if (n < g.length) sel = own, n = count(sel);
      if (n < 3 || n > g.length * 3 || seenSel.has(sel)) continue;
      seenSel.add(sel);
      const link = shown[0].querySelector('a[href]');
      const cells = /^(TR)$/.test(first.tagName) ? [...first.children].length : 0;
      lists.push({ selector: sel, count: n, sample: clean(shown[0].innerText).slice(0, 90), link: !!link, cells, top: parent.getBoundingClientRect().top });
      break;
    }
  }
  lists.sort((a, b) => b.count - a.count);

  const forms = [];
  for (const f of document.querySelectorAll('form, [role=form]')) {
    if (!visible(f)) continue;
    const fields = [];
    for (const el of f.querySelectorAll('input, textarea, select, [contenteditable=true], [role=textbox], [role=combobox]')) {
      if (fields.length >= o.maxFields) break;
      if (el.type === 'hidden' || !visible(el)) continue;
      const kind = el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'text area' : (el.type || el.getAttribute('role') || 'text');
      fields.push({ name: nameOf(el), kind, handle: handle(el), hidden: secret(el), required: !!el.required });
    }
    const buttons = [...f.querySelectorAll('button, [type=submit], [role=button]')].filter(visible).map((b) => clean(b.innerText || b.value || b.getAttribute('aria-label')).slice(0, 30)).filter(Boolean).slice(0, 3);
    if (fields.length || buttons.length) forms.push({ label: clean(f.getAttribute('aria-label') || (f.querySelector('legend,h1,h2,h3') || {}).innerText || '').slice(0, 50), fields, buttons, handle: handle(f) });
  }
  const search = [...document.querySelectorAll('input[type=search], [role=search] input, input[name=q], input[name=query], input[placeholder*=earch i]')].find(visible);
  const tables = [...document.querySelectorAll('table')].filter(visible).slice(0, 3).map((t) => ({
    handle: handle(t), rows: t.querySelectorAll('tbody tr, tr').length, head: [...t.querySelectorAll('thead th, tr:first-child th')].map((h) => clean(h.innerText).slice(0, 24)).filter(Boolean).slice(0, 8),
  }));
  const frames = document.querySelectorAll('iframe').length;
  const canvases = document.querySelectorAll('canvas').length;
  return {
    url: location.href, title: document.title, lists: lists.slice(0, o.maxLists), forms: forms.slice(0, o.maxForms), tables,
    search: search ? { name: nameOf(search), handle: handle(search) } : null,
    links: document.querySelectorAll('a[href]').length, buttons: document.querySelectorAll('button, [role=button]').length, frames, canvases,
  };
}

export const scoutScript = (o = {}) => `(${scoutInPage.toString()})(${JSON.stringify({ maxLists: MAX_LISTS, maxForms: MAX_FORMS, maxFields: MAX_FIELDS, ...o })})`;

/** The map as the model reads it: short lines, wrapped as untrusted page content, each with the tool call that would use it. */
export function format(m) {
  if (!m || m.error) return m?.error || 'No page map: the page could not be read.';
  const q = (s) => defang(String(s == null ? '' : s)).replace(/"/g, '%22');
  const out = [];
  for (const l of m.lists || []) {
    out.push(`list: ${l.count} items, read them all with read_elements selector "${q(l.selector)}"${l.link ? ' fields ["href"]' : ''}${l.cells ? ` (${l.cells} cells per row)` : ''}; first: "${q(l.sample)}"`);
  }
  for (const t of m.tables || []) out.push(`table${t.handle ? ' ' + q(t.handle) : ''}: ${t.rows} rows${t.head?.length ? `, columns: ${t.head.map(q).join(' | ')}` : ''}`);
  if (m.search) out.push(`search box: ${q(m.search.name) || '(unnamed)'}${m.search.handle ? ' ' + q(m.search.handle) : ''}`);
  for (const f of m.forms || []) {
    const fields = f.fields.map((x) => `${x.hidden ? '(hidden)' : q(x.name) || '(unnamed)'} [${x.kind}${x.required ? ', required' : ''}]${x.handle && !x.hidden ? ' ' + q(x.handle) : ''}`);
    out.push(`form${f.label ? ' "' + q(f.label) + '"' : ''}: ${fields.join('; ') || 'no fields'}${f.buttons?.length ? `; buttons: ${f.buttons.map(q).join(', ')}` : ''}`);
  }
  const hints = [];
  if (m.canvases) hints.push(`${m.canvases} canvas element(s): their contents are not readable as elements, use a screenshot`);
  if (m.frames) hints.push(`${m.frames} frame(s): snapshot reads inside them`);
  if (!out.length) out.push(`nothing repeated or form-like was found (${m.links} links, ${m.buttons} buttons): use snapshot`);
  return `<page_map url="${q(m.url)}" title="${q(m.title).slice(0, 120)}">\n${out.join('\n')}${hints.length ? '\nnote: ' + hints.join('; ') : ''}\n</page_map>`;
}

/** The tool: map the page `wc` shows. Read-only. */
export async function scoutPage(wc) {
  const res = await wc.executeJavaScript(scoutScript());
  return format(res);
}
