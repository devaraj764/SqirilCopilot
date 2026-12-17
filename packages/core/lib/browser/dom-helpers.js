// The page-side helpers that every read-only DOM script shares, in ONE place: whitespace cleanup, "is it visible", the accessible name, a steady handle,
// and above all the rule for which fields are secret (a password or card field is never read). Scripts that run in the page are sent as source text,
// so they cannot import anything: each one is called as `(script)(options, helpers)` where `helpers` is what this function returns, inlined as text.
// Nothing here may change the page. No imports, no use of anything outside this function: it must stay valid when turned into text.

export function domHelpers() {
  const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  // A space, hyphen or underscore may sit between the words: "card number", "card-number", "card_number", "cardnumber" are all the same field.
  const SECRET = /pass(word|wd)|card[\s_-]?(number|no|num)|cc[\s_-]?(number|num|csc|cvc|exp)|\bcvv|\bcvc|\bcsc\b|security[\s_-]?code|expir/i;
  /** A password or card field: its value is never read, and it is never listed with a handle. */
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
  const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^\w-]/g, '\\$&'));
  const count = (sel) => { try { return document.querySelectorAll(sel).length; } catch { return 0; } };
  /** The steadiest handle an element has, in order: a test id, an id, a name, an aria-label; only if it finds exactly this element. '' when none does. */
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
  const ROLE = { CANVAS: 'canvas', IFRAME: 'frame', VIDEO: 'video', A: 'link', BUTTON: 'button', SUMMARY: 'button', SELECT: 'combobox', TEXTAREA: 'textbox', H1: 'heading', H2: 'heading', H3: 'heading', H4: 'heading', H5: 'heading', H6: 'heading', NAV: 'navigation', MAIN: 'main', TABLE: 'table', UL: 'list', OL: 'list', LI: 'listitem', IMG: 'img', FORM: 'form', DIALOG: 'dialog' };
  const INPUT_ROLE = { checkbox: 'checkbox', radio: 'radio', button: 'button', submit: 'button', reset: 'button', image: 'button', search: 'searchbox', range: 'slider', number: 'spinbutton', file: 'button' };
  /** The ARIA role: the role attribute, or what the tag means (a link needs an href; an input depends on its type). '' when it has none. */
  const roleOf = (e) => {
    const r = clean(e.getAttribute('role')).split(' ')[0];
    if (r) return r;
    if (e.tagName === 'A') return e.hasAttribute('href') ? 'link' : '';
    if (e.tagName === 'INPUT') return e.type === 'hidden' ? '' : INPUT_ROLE[e.type] || 'textbox';
    if (/^(|true|plaintext-only)$/.test(e.getAttribute('contenteditable') ?? 'no')) return 'textbox'; // an editor (a mail or chat box); the box itself, not the parts inside it
    return ROLE[e.tagName] || '';
  };
  /** The accessible name: aria-label, then aria-labelledby, then the label, then the text, placeholder, title, alt or button value. */
  const accName = (e) => {
    const al = e.getAttribute('aria-label');
    if (clean(al)) return clean(al).slice(0, 120);
    const by = e.getAttribute('aria-labelledby');
    if (by) { const t = clean(by.split(/\s+/).map((id) => (document.getElementById(id) || {}).innerText || '').join(' ')); if (t) return t.slice(0, 120); }
    const lab = e.labels && e.labels[0] && e.labels[0].innerText;
    if (clean(lab)) return clean(lab).slice(0, 120);
    if (e.tagName === 'INPUT' && /^(button|submit|reset)$/.test(e.type)) return clean(e.value).slice(0, 120);
    return clean(e.innerText || e.placeholder || e.title || e.alt || '').slice(0, 120);
  };
  /** The region the element sits in, as a short label: "dialog Settings", "nav", "main", "form Sign in"; '' when it is in none. */
  const landmarkOf = (e) => {
    const m = e.parentElement && e.parentElement.closest('dialog,[role=dialog],[role=alertdialog],nav,[role=navigation],main,[role=main],header,footer,aside,form,[role=form],[role=search]');
    if (!m) return '';
    const kind = clean(m.getAttribute('role')) || ({ DIALOG: 'dialog', NAV: 'nav', MAIN: 'main', HEADER: 'header', FOOTER: 'footer', ASIDE: 'aside', FORM: 'form' }[m.tagName] || m.tagName.toLowerCase());
    const label = clean(m.getAttribute('aria-label') || (m.querySelector('h1,h2,h3,legend') || {}).innerText || '').slice(0, 30);
    return (kind === 'navigation' ? 'nav' : kind) + (label ? ' ' + label : '');
  };
  /**
   * Every place an element can be: the page, each OPEN shadow root and each same-origin frame inside it, found by walking down (a closed shadow root and a frame from another site
   * cannot be read by a page script at all; those are for the coordinate tools). Computed once per look and passed on, since the walk is the cost.
   */
  const deepRoots = () => {
    const roots = [document], seen = new Set(roots);
    for (let i = 0; i < roots.length && roots.length < 80; i++) {
      let n = 0;
      for (const e of roots[i].querySelectorAll('*')) {
        if (++n > 20000) break;
        if (e.shadowRoot && !seen.has(e.shadowRoot)) { seen.add(e.shadowRoot); roots.push(e.shadowRoot); }
        if (e.tagName === 'IFRAME' || e.tagName === 'FRAME') { let d = null; try { d = e.contentDocument; } catch { d = null; } if (d && d.documentElement && !seen.has(d)) { seen.add(d); roots.push(d); } }
      }
    }
    return roots;
  };
  /** querySelectorAll over all of them. Document order inside each place, the page first. */
  const deepAll = (sel, roots = deepRoots()) => { const out = []; for (const r of roots) { try { out.push(...r.querySelectorAll(sel)); } catch { /* a selector this place cannot take */ } } return out; };
  /** Where an element sits: '' (the page), 'shadow' or 'frame'. */
  const placeOf = (e) => (e.ownerDocument !== document ? 'frame' : e.getRootNode && e.getRootNode() !== document ? 'shadow' : '');
  /** The element that sits on top of the middle of `e` when it is not `e` itself or part of it, or null: something is covering it. Asked in the element's own place (its frame's view, its shadow root). */
  const coveredBy = (e) => {
    const doc = e.ownerDocument, win = doc.defaultView || window, b = e.getBoundingClientRect();
    if (b.bottom < 0 || b.top > win.innerHeight || b.right < 0 || b.left > win.innerWidth) return null; // off-screen: it can be scrolled to
    const root = e.getRootNode && e.getRootNode().elementFromPoint ? e.getRootNode() : doc;
    const top = root.elementFromPoint(Math.min(win.innerWidth - 1, Math.max(0, b.left + b.width / 2)), Math.min(win.innerHeight - 1, Math.max(0, b.top + b.height / 2)));
    return !top || top === e || e.contains(top) || top.contains(e) ? null : top;
  };
  return { clean, SECRET, secret, visible, esc, count, handle, nameOf, roleOf, accName, landmarkOf, coveredBy, deepRoots, deepAll, placeOf };
}

/** The helpers as source text, ready to be the second argument of an in-page script call. */
export const helpersSource = `(${domHelpers.toString()})()`;
