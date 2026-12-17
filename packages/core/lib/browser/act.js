// The acting verbs: click, type and select on ONE element found with resolve (resolve.js). Two steps, so a page that redraws in between is noticed:
//   1. resolve the bundle and hold the element it found;
//   2. act on that same element, after checking it is still in the page, still visible and not covered.
// Anything but OK from step 1 means nothing was done (acted:false) and the code says why. Step 2 can add STALE, HIDDEN, COVERED, DISABLED, UNSUPPORTED and MISMATCH.
// The answer always says what the page did: the address, the title and how much text changed, so a caller can check the step against what the map expects.
// These scripts write to the page (that is their job), so they are kept apart from the read-only helpers of dom-helpers.js.
// Policy is not decided here: whether a step needs the user's approval (it sends, buys, deletes) is the caller's call, made before it asks for the action.
import { helpersSource } from './dom-helpers.js';
import { normalize, resolveScript } from './resolve.js';

export const KINDS = ['click', 'type', 'select', 'check', 'hover', 'focus', 'scroll', 'box'];
export const SCROLL_TO = ['into-view', 'top', 'bottom', 'down', 'up'];
const MAX_TEXT = 5000;

// Runs inside the page (it is turned into source text, so it must not use anything from this file).
async function actInPage(a, H) {
  const { clean, secret, visible, roleOf, accName, handle, landmarkOf, coveredBy, deepAll } = H;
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
  // A click as a pointer does it: down, focus, up, click (the page's own handlers see the same events).
  const clickIt = (t = el) => {
    const b = t.getBoundingClientRect(), o = { bubbles: true, cancelable: true, composed: true, view: window, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2, button: 0 };
    t.dispatchEvent(new PointerEvent('pointerdown', { ...o, pointerType: 'mouse', isPrimary: true })); t.dispatchEvent(new MouseEvent('mousedown', o));
    if (t.focus) t.focus();
    t.dispatchEvent(new PointerEvent('pointerup', { ...o, pointerType: 'mouse', isPrimary: true })); t.dispatchEvent(new MouseEvent('mouseup', o));
    t.click();
  };
  if (a.kind === 'click') { clickIt(); return await done({}); }
  if (a.kind === 'focus') { if (el.focus) el.focus(); return await done({ focused: true }); }
  if (a.kind === 'box') {
    // Where the element is in the TOP page's view, also when it sits inside a frame (each frame's own offset is added): what a real mouse needs.
    const b = el.getBoundingClientRect(); let x = b.left, y = b.top, win = el.ownerDocument.defaultView;
    while (win && win !== win.top && win.frameElement) { const f = win.frameElement.getBoundingClientRect(); x += f.left; y += f.top; win = win.parent; }
    return { ok: true, code: 'OK', acted: false, element: d, box: { x, y, w: b.width, h: b.height }, view: { w: window.top.innerWidth, h: window.top.innerHeight } };
  }
  if (a.kind === 'hover') {
    // The pointer arrives over the element: what a menu or a tooltip waits for.
    const b = el.getBoundingClientRect(), o = { bubbles: true, cancelable: true, composed: true, view: window, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 };
    for (const t of ['pointerover', 'pointerenter', 'pointermove']) el.dispatchEvent(new PointerEvent(t, { ...o, pointerType: 'mouse', isPrimary: true }));
    for (const t of ['mouseover', 'mouseenter', 'mousemove']) el.dispatchEvent(new MouseEvent(t, o));
    return await done({ hovered: true });
  }
  if (a.kind === 'scroll') {
    // The element is in view already (every action does that). `to` moves what it holds when it scrolls by itself (a list, a chat, a panel).
    if (a.to === 'into-view') return await done({ scrolled: 'into-view' });
    const can = el.scrollHeight > el.clientHeight + 4;
    if (!can) return { ok: false, code: 'UNSUPPORTED', acted: false, element: d, why: 'this element does not scroll by itself' };
    const was = el.scrollTop;
    el.scrollTop = a.to === 'top' ? 0 : a.to === 'bottom' ? el.scrollHeight : a.to === 'up' ? Math.max(0, was - el.clientHeight * 0.8) : was + el.clientHeight * 0.8;
    el.dispatchEvent(new Event('scroll', { bubbles: false }));
    return await done({ scrolled: a.to, moved: el.scrollTop !== was });
  }
  if (a.kind === 'check') {
    // A checkbox, a radio button, or a switch built from a role (aria-checked). Already in the state asked for: nothing is clicked.
    const native = el.tagName === 'INPUT' && /^(checkbox|radio)$/.test(el.type), aria = !native && /^(checkbox|switch|radio|menuitemcheckbox|menuitemradio)$/.test(roleOf(el)) && el.hasAttribute('aria-checked');
    if (!native && !aria) return { ok: false, code: 'UNSUPPORTED', acted: false, element: d, why: 'only a checkbox, a radio button or a switch can be checked' };
    const on = () => (native ? el.checked : el.getAttribute('aria-checked') === 'true'), want = a.on !== false;
    if (on() === want) return await done({ already: true, checked: want, verified: true, acted: false });
    if (!want && native && el.type === 'radio') return { ok: false, code: 'UNSUPPORTED', acted: false, element: d, why: 'a radio button cannot be cleared; choose another one instead' };
    clickIt();
    await new Promise((r) => setTimeout(r, 40));
    const kept = on() === want, r = await done({ checked: on(), verified: kept });
    return kept ? r : { ...r, ok: false, code: 'MISMATCH', why: 'the page did not keep the state that was set' };
  }
  if (a.kind === 'type') {
    const isField = /^(INPUT|TEXTAREA)$/.test(el.tagName) && !/^(checkbox|radio|button|submit|reset|file|image|range|color)$/.test(el.type || '');
    const isEditor = !isField && /^(|true|plaintext-only)$/.test(el.getAttribute('contenteditable') ?? 'no');
    if (!isField && !isEditor) return { ok: false, code: 'UNSUPPORTED', acted: false, element: d, why: 'only a text field or an editor can be typed into' };
    el.focus();
    let kept;
    if (isField) {
      const setter = Object.getOwnPropertyDescriptor(el.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, 'value').set;
      setter.call(el, a.text); // the native setter, so a framework that watches the value (React and the like) notices the change
      el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
      kept = el.value === a.text;
    } else {
      // An editor (a mail, chat or post box) keeps its text in its own model, so the text goes in the order a keyboard does it: select what is there, send beforeinput (an editor
      // such as Lexical, Slate or Draft takes it over and cancels it), and only when nothing did, let the browser edit (insertText, which sends input; the plain DOM write is for a
      // tab nobody is looking at). Read back afterwards to check it stayed.
      const doc = el.ownerDocument, win = doc.defaultView || window; // the element's own place: a frame has its own selection
      const range = doc.createRange(); range.selectNodeContents(el); const sel = win.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      const type = a.text === '' ? 'deleteContentBackward' : 'insertText', data = a.text === '' ? null : a.text;
      const taken = !el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: type, data }));
      if (!taken) {
        let did = false; try { did = a.text === '' ? doc.execCommand('delete') : doc.execCommand('insertText', false, a.text); } catch { /* not allowed here */ }
        if (!did) { el.textContent = a.text; el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: type, data })); }
      }
      await new Promise((r) => setTimeout(r, 30)); // an editor draws its model on the next frame
      kept = clean(el.innerText || el.textContent) === clean(a.text);
    }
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
    const want = clean(a.option).toLowerCase();
    if (el.tagName !== 'SELECT') {
      // A dropdown made of other elements (a combobox, a menu button, a listbox): open it the way a person does, then click the option whose text is the one asked for.
      const opener = /^(combobox|listbox|menu)$/.test(roleOf(el)) || el.hasAttribute('aria-haspopup') || el.hasAttribute('aria-expanded'); // a plain text box or button is not a dropdown
      if (!opener) return { ok: false, code: 'UNSUPPORTED', acted: false, element: d, why: 'neither a select list nor a dropdown that opens' };
      const OPT = '[role=option],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=treeitem],[role=listitem],li';
      const optsNow = () => deepAll(OPT).filter((o) => visible(o) && !el.contains(o) && clean(o.innerText || o.getAttribute('aria-label')));
      if (el.getAttribute('aria-expanded') !== 'true') clickIt();
      let opts = []; for (let i = 0; i < 12 && !opts.length; i++) { await sleep(100); opts = optsNow(); } // the options are drawn a moment after the click
      const text = (o) => clean(o.innerText || o.getAttribute('aria-label')).toLowerCase();
      const opt = opts.find((o) => text(o) === want) || opts.find((o) => text(o).startsWith(want));
      if (!opt) return { ok: false, code: 'NO_MATCH', acted: false, element: d, why: opts.length ? 'the dropdown has no such option' : 'the dropdown showed no options', options: opts.slice(0, 8).map((o) => clean(o.innerText || o.getAttribute('aria-label')).slice(0, 40)) };
      if (opt.getAttribute('aria-disabled') === 'true') return { ok: false, code: 'DISABLED', acted: false, element: d, why: 'that option is disabled' };
      opt.scrollIntoView({ block: 'nearest' }); clickIt(opt);
      await sleep(80);
      const kept = clean(el.innerText || el.value || el.getAttribute('aria-label') || '').toLowerCase().includes(want) || el.getAttribute('aria-expanded') === 'false' || !optsNow().length;
      const r = await done({ chose: clean(opt.innerText || opt.getAttribute('aria-label')).slice(0, 60), verified: kept, custom: true });
      return kept ? r : { ...r, ok: false, code: 'MISMATCH', why: 'the dropdown still looks as it did after the choice' };
    }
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
  if (kind === 'check') out.on = a.on !== false;
  if (kind === 'scroll') { out.to = SCROLL_TO.includes(a.to) ? a.to : 'into-view'; }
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
