// candidates: the elements a person could use on the page, listed by code with the real identifiers each one has, numbered so that the AI can choose "number 7"
// and never has to write a selector. Read-only (the helpers come from dom-helpers.js). A password or card field is listed by its label only: no value, no handle.
// bundlesFor() turns one listed element into locator bundles, steadiest first, that the map runner can use: a test id or id, then role + name (narrowed by region and
// position when several share it), then the link address. The caller still proves each one with resolve before trusting it.
import { defang } from '../safety/action-guard.js';
import { helpersSource } from './dom-helpers.js';

export const MAX_CANDIDATES = 80;

// Runs inside the page (it is turned into source text, so it must not use anything from this file).
function candidatesInPage(o, H) {
  const { secret, visible, handle, roleOf, accName, landmarkOf, deepAll, placeOf } = H;
  const SEL = 'a[href],button,input,select,textarea,summary,h1,h2,h3,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=option],[role=textbox],[role=combobox],[contenteditable=true],[contenteditable=""],[contenteditable=plaintext-only],[role=searchbox],[role=switch],[role=radio],[role=slider],[role=spinbutton],[role=menuitemcheckbox],[role=menuitemradio],[role=listitem],[role=row],[role=gridcell],[role=treeitem]';
  // Apps made of divs (a chat list, a mail list) use these roles for rows you click. They count only when the row looks clickable, or every item of every list would be offered.
  const WEAK = /^(listitem|row|gridcell|treeitem)$/, clickable = (e) => e.hasAttribute('tabindex') || e.hasAttribute('onclick') || typeof e.onclick === 'function' || getComputedStyle(e).cursor === 'pointer';
  const items = [], els = [];
  for (const e of deepAll(SEL)) { // the page, then open shadow roots and same-origin frames
    if (items.length >= o.max) break;
    if (e.type === 'hidden' || !visible(e)) continue;
    if (WEAK.test(e.getAttribute('role') || '') && !clickable(e)) continue;
    const isSecret = secret(e);
    let href = '';
    // only on web pages: on a data: or file: page the address would carry the whole page
    if (e.tagName === 'A' && /^https?:$/.test(location.protocol)) { try { const u = new URL(e.href, location.href); href = u.origin !== location.origin ? u.href : u.pathname + u.search + u.hash; } catch { href = ''; } }
    els.push(e);
    items.push({
      n: items.length + 1, sid: e.getAttribute('data-sqiril-id') || '', tag: e.tagName.toLowerCase(), role: roleOf(e), name: accName(e).slice(0, 80), handle: isSecret ? '' : handle(e), landmark: landmarkOf(e), place: placeOf(e),
      href, type: e.type || '', secret: isSecret, limit: e.tagName === 'INPUT' && e.type === 'file' ? 'file-input' : '', editable: /^(|true|plaintext-only)$/.test(e.getAttribute('contenteditable') ?? 'no'), disabled: !!e.disabled || e.getAttribute('aria-disabled') === 'true', heading: /^H[1-3]$/.test(e.tagName),
      checked: e.tagName === 'INPUT' && /^(checkbox|radio)$/.test(e.type) ? !!e.checked : e.hasAttribute('aria-checked') ? e.getAttribute('aria-checked') === 'true' : null, // null: not a box or a switch
      focused: (e.getRootNode && e.getRootNode().activeElement) === e,
    });
  }
  window.__sqiril_cands = els; // the elements behind the numbers, so a locator can be proved to find THE one that was listed (a page reference, no change to the page)
  return { url: location.href, title: document.title, items };
}

export const candidatesScript = (o = {}) => `(${candidatesInPage.toString()})(${JSON.stringify({ max: MAX_CANDIDATES, ...o })}, ${helpersSource})`;

/** The numbered list of what is on the page, read-only. */
export async function listCandidates(wc, o = {}) {
  const max = Math.min(MAX_CANDIDATES, Math.max(1, Number(o.max) || MAX_CANDIDATES));
  return await wc.executeJavaScript(candidatesScript({ max }));
}

/** The list as the AI reads it: one line each, with the number to choose. The names are the page's own words, so they are defanged. */
export function formatCandidates(list) {
  const q = (s) => defang(String(s == null ? '' : s)).replace(/"/g, "'");
  const lines = (list.items || []).map((c) => {
    const what = c.heading ? `heading "${q(c.name)}"` : c.secret ? `${c.role || 'field'} "${q(c.name)}" (a password or card field: the user fills it in, never Sqiril)` : `${c.role || c.tag}${c.name ? ` "${q(c.name)}"` : ''}`;
    return `${c.n}. ${what}${c.landmark ? ` in ${q(c.landmark)}` : ''}${c.disabled ? ' (disabled)' : ''}${c.checked === true ? ' (ticked)' : c.checked === false ? ' (not ticked)' : ''}${c.limit === 'file-input' ? ' (a file input: use the upload tool, a click cannot choose files)' : c.editable ? ' (an editor: typing works)' : ''}`;
  });
  return `<page_candidates url="${q(list.url)}" title="${q(list.title).slice(0, 100)}">\n${lines.join('\n') || '(nothing to use on this page)'}\n</page_candidates>`;
}

const TESTID = /^\[data-(?:testid|test|cy|qa)="(.+)"\]$/;

/**
 * Locator bundles for one listed element, steadiest first: [{ bundle, grade }]. `all` is the whole list, to see what else shares its name.
 * The grades are the guess before proving: A a test id or id, B role + name (+ region, + position) or a link address.
 */
export function bundlesFor(c, all = []) {
  if (!c || c.secret) return [];
  const out = [];
  const m = c.handle && TESTID.exec(c.handle);
  if (m) out.push({ bundle: { testid: m[1] }, grade: 'A' });
  else if (c.handle && c.handle.startsWith('#')) out.push({ bundle: { id: c.handle.slice(1).replace(/\\(.)/g, '$1') }, grade: 'A' });
  if (c.role && c.name) {
    const b = { role: c.role, name: c.name };
    const same = all.filter((x) => x.role === c.role && x.name === c.name && !x.secret);
    if (same.length > 1) {
      const there = same.filter((x) => x.landmark === c.landmark);
      if (c.landmark && there.length < same.length) b.landmark = c.landmark;
      const among = same.filter((x) => x.landmark === c.landmark);
      if (among.length > 1) b.nth = among.indexOf(c);
    }
    out.push({ bundle: b, grade: 'B' });
  }
  if (c.href) out.push({ bundle: { href: c.href }, grade: 'B' });
  return out;
}
