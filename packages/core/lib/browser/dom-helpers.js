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
  return { clean, SECRET, secret, visible, esc, count, handle, nameOf };
}

/** The helpers as source text, ready to be the second argument of an in-page script call. */
export const helpersSource = `(${domHelpers.toString()})()`;
