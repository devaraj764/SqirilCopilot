// The acting verbs: click, type and select on ONE element found with resolve (resolve.js). Two steps, so a page that redraws in between is noticed:
//   1. resolve the bundle and hold the element it found;
//   2. act on that same element, after checking it is still in the page, still visible and not covered.
// Anything but OK from step 1 means nothing was done (acted:false) and the code says why. Step 2 can add STALE, HIDDEN, COVERED, DISABLED, UNSUPPORTED and MISMATCH.
// The answer always says what the page did: the address, the title and how much text changed, so a caller can check the step against what the map expects.
// These scripts write to the page (that is their job), so they are kept apart from the read-only helpers of dom-helpers.js.
// Policy is not decided here: whether a step needs the user's approval (it sends, buys, deletes) is the caller's call, made before it asks for the action.
import { helpersSource } from './dom-helpers.js';
import { normalize, resolveScript } from './resolve.js';

export const KINDS = ['click', 'type', 'select'];
const MAX_TEXT = 5000;

// Runs inside the page (it is turned into source text, so it must not use anything from this file).
async function actInPage(a, H) {
  const { clean, secret, visible, roleOf, accName, handle, landmarkOf, coveredBy } = H;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const el = window.__sqiril_found;
  window.__sqiril_found = null; // used once
  if (!el || !el.isConnected) return { ok: false, code: 'STALE', acted: false };
  const describe = (e) => ({ tag: e.tagName.toLowerCase(), role: roleOf(e), name: accName(e).slice(0, 60), handle: secret(e) ? '' : handle(e), landmark: landmarkOf(e) });
  const d = describe(el);
  if (secret(el)) return { ok: false, code: 'SECRET', acted: false, element: { ...d, name: '' } };
  if (!visible(el)) return { ok: false, code: 'HIDDEN', acted: false, element: d };
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') return { ok: false, code: 'DISABLED', acted: false, element: d };
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const over = coveredBy(el);
  if (over) return { ok: false, code: 'COVERED', acted: false, element: d, coveredBy: { tag: over.tagName.toLowerCase(), role: roleOf(over), name: accName(over).slice(0, 60) } };

  const state = () => ({ url: location.href, title: document.title, text: (document.body ? document.body.innerText : '').length });
  const before = state();
  // The page is "settled" when nothing in it has changed for 150 ms (at most 1.5 s): then the state is read again.
  const settle = () => new Promise((done) => {
    let t = setTimeout(finish, 150); const cap = setTimeout(finish, 1500);
    const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(finish, 150); });
    mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    function finish() { clearTimeout(t); clearTimeout(cap); mo.disconnect(); done(); }
  });
  const done = async (extra) => { if (a.settle !== false) await settle(); const after = state(); return { ok: true, code: 'OK', acted: true, element: d, before, after, changed: before.url !== after.url || before.title !== after.title || before.text !== after.text, ...extra }; };

  if (a.kind === 'click' && el.tagName === 'INPUT' && el.type === 'file') return { ok: false, code: 'UNSUPPORTED', acted: false, element: d, why: 'a file input: a click cannot choose files', method: 'upload-tool' };
  if (a.kind === 'click') {
    const b = el.getBoundingClientRect(), o = { bubbles: true, cancelable: true, composed: true, view: window, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2, button: 0 };
    el.dispatchEvent(new PointerEvent('pointerdown', { ...o, pointerType: 'mouse', isPrimary: true })); el.dispatchEvent(new MouseEvent('mousedown', o));
    if (el.focus) el.focus();
    el.dispatchEvent(new PointerEvent('pointerup', { ...o, pointerType: 'mouse', isPrimary: true })); el.dispatchEvent(new MouseEvent('mouseup', o));
    el.click();
    return await done({});
  }
  if (a.kind === 'type') {
    if (!/^(INPUT|TEXTAREA)$/.test(el.tagName) || /^(checkbox|radio|button|submit|reset|file|image|range|color)$/.test(el.type || '')) return { ok: false, code: 'UNSUPPORTED', acted: false, element: d, why: el.isContentEditable ? 'a rich editor: it has no value to set, it needs key presses' : el.type === 'file' ? 'a file input: files are attached with the upload tool' : 'only text fields can be typed into this way', ...(el.isContentEditable ? { method: 'key-presses' } : el.type === 'file' ? { method: 'upload-tool' } : {}) };
    el.focus();
    const setter = Object.getOwnPropertyDescriptor(el.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, a.text); // the native setter, so a framework that watches the value (React and the like) notices the change
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    const kept = el.value === a.text;
    if (kept && a.submit) {
      // Enter: the key events first (a page may handle them itself); when none of them was cancelled and the field is in a form, submit it as Enter would.
      const key = (type) => el.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      const held = !key('keydown') | !key('keypress');
      if (!held && el.form && el.form.requestSubmit) { try { el.form.requestSubmit(); } catch { /* a form that refuses to submit */ } }
      key('keyup');
    }
    const r = await done({ typed: a.text.length, verified: kept, ...(a.submit ? { submitted: true } : {}) });
    return kept ? r : { ...r, ok: false, code: 'MISMATCH', why: 'the page changed the value after it was typed' };
  }
  if (a.kind === 'select') {
    if (el.tagName !== 'SELECT') return { ok: false, code: 'UNSUPPORTED', acted: false, element: d, why: 'only a select list can be chosen from this way' };
    const want = clean(a.option).toLowerCase();
    const opt = [...el.options].find((o) => o.value === a.option) || [...el.options].find((o) => clean(o.text).toLowerCase() === want);
    if (!opt) return { ok: false, code: 'NO_MATCH', acted: false, element: d, why: 'the list has no such option', options: [...el.options].slice(0, 8).map((o) => clean(o.text).slice(0, 40)) };
    if (opt.disabled) return { ok: false, code: 'DISABLED', acted: false, element: d, why: 'that option is disabled' };
    el.value = opt.value;
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    const kept = el.value === opt.value;
    const r = await done({ chose: clean(opt.text).slice(0, 60), verified: kept });
    return kept ? r : { ...r, ok: false, code: 'MISMATCH', why: 'the page changed the choice after it was made' };
  }
  return { ok: false, code: 'UNSUPPORTED', acted: false, element: d, why: 'unknown action' };
}

/** The action made safe: a known kind, bounded text. */
export function normalizeAction(a = {}) {
  const kind = String(a.kind || '');
  if (!KINDS.includes(kind)) throw new Error(`action.kind must be one of: ${KINDS.join(', ')}.`);
  const out = { kind };
  if (a.settle === false) out.settle = false;
  if (kind === 'type') { if (typeof a.text !== 'string') throw new Error('type needs text (a string).'); out.text = a.text.slice(0, MAX_TEXT); if (a.submit === true) out.submit = true; }
  if (kind === 'select') { if (a.option == null || String(a.option) === '') throw new Error('select needs option (the option text or value).'); out.option = String(a.option).slice(0, 200); }
  return out;
}

export const actScript = (a) => `(${actInPage.toString()})(${JSON.stringify(a)}, ${helpersSource})`;

/** Resolve, then act on exactly what was resolved. Returns the resolve answer untouched (acted:false) unless it was OK. */
export async function actElement(wc, bundle, action) {
  const o = normalize(bundle), a = normalizeAction(action);
  const r = await wc.executeJavaScript(resolveScript(o, { keep: true }));
  if (!r || !r.ok) return { ...(r || { ok: false, code: 'NO_MATCH' }), acted: false };
  let res;
  try { res = await wc.executeJavaScript(actScript(a)); }
  catch (e) {
    // A click or an Enter that loads another page takes the page away while the script still waits for it to settle: the browser then reports that the target navigated.
    // The action was done (that is why the page went), so it counts, as a change of page. Any other error is a real one.
    if ((a.kind === 'click' || a.submit) && /navigated or closed|context was destroyed|detached|Target closed|Frame was detached/i.test(String(e?.message || e))) return { via: r.via, grade: r.grade, ok: true, code: 'OK', acted: true, changed: true, navigated: true };
    throw e;
  }
  return { via: r.via, grade: r.grade, ...res };
}
