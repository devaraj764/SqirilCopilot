// resolve: find ONE element from a locator bundle (what a saved map step holds) and answer with a typed code, not a sentence.
// Read-only: it never clicks, types or scrolls, and a password or card field is answered as SECRET with no handle and no value.
// The bundle is tried from the steadiest identifier to the weakest: test id, id, role + name, link address, text. The first that finds anything decides.
// Every script runs in the page as fixed text with the bundle as data; the helpers come from dom-helpers.js.
import { defang } from '../safety/action-guard.js';
import { helpersSource } from './dom-helpers.js';

/** What a step can come back with. resolve itself returns the first seven and TIMEOUT. The acting verbs (act.js) add STALE (found, then replaced before it was used), UNSUPPORTED (that kind of element cannot be acted on this way) and MISMATCH (acted, but the page did not keep the value). */
export const CODES = ['OK', 'NO_MATCH', 'AMBIGUOUS', 'HIDDEN', 'COVERED', 'DISABLED', 'SECRET', 'STALE', 'TIMEOUT', 'UNSUPPORTED', 'MISMATCH'];
export const MAX_WAIT = 8000;

// Runs inside the page (it is turned into source text, so it must not use anything from this file).
async function resolveInPage(o, H) {
  const { clean, secret, visible, handle, roleOf, accName, landmarkOf, coveredBy, deepRoots, deepAll } = H;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const lc = (s) => clean(s).toLowerCase();
  const lit = (s) => String(s).replace(/["\\]/g, '');
  const describe = (e) => ({ tag: e.tagName.toLowerCase(), role: roleOf(e), name: accName(e).slice(0, 60), handle: secret(e) ? '' : handle(e), landmark: landmarkOf(e) });

  // One attempt: the candidates from the steadiest identifier that finds any, with the grade of that identifier.
  const find = () => {
    const out = [];
    const take = (list, via, grade) => { const l = [...list]; if (l.length) { out.push({ via, grade, list: l }); return true; } return false; };
    const roots = deepRoots(); // the page, open shadow roots and same-origin frames: found by the same locators
    const q = (sel) => deepAll(sel, roots);
    if (o.testid) for (const a of ['data-testid', 'data-test', 'data-cy', 'data-qa']) if (take(q(`[${a}="${lit(o.testid)}"]`), 'testid', 'A')) break;
    if (!out.length && o.id) take(q(`[id="${lit(o.id)}"]`), 'id', 'A');
    if (!out.length && (o.role || o.name)) {
      const want = o.name != null ? lc(o.name) : '';
      const pool = q('a,button,input,select,textarea,summary,canvas,iframe,video,[aria-label],h1,h2,h3,h4,h5,h6,img,ul,ol,li,nav,main,table,form,dialog,[role],[tabindex],[contenteditable=true],[contenteditable=""],[contenteditable=plaintext-only]');
      const hits = [];
      for (const e of pool) {
        if (o.role && roleOf(e) !== o.role) continue;
        if (want && lc(accName(e)) !== want) continue;
        hits.push(e);
      }
      take(hits, 'role+name', 'B');
    }
    if (!out.length && o.href) take([...q('a[href]')].filter((a) => { try { const u = new URL(a.href, location.href); return u.pathname + u.search === o.href || u.pathname + u.search + u.hash === o.href || u.href === o.href; } catch { return false; } }), 'href', 'B');
    if (!out.length && o.text) take([...q('a,button,summary,label,h1,h2,h3,h4,h5,h6,li,td,th,span,p,div')].filter((e) => !e.children.length && lc(e.innerText) === lc(o.text)), 'text', 'C');
    return out[0] || { via: '', grade: '', list: [] };
  };

  let picked = null; // the one element that was found, held for the acting verbs when asked (o.keep)
  const attempt = () => {
    picked = null;
    const f = find();
    const found = f.list;
    if (!found.length) return { ok: false, code: 'NO_MATCH', via: '', grade: '', count: 0 };
    let shown = found.filter(visible);
    if (!shown.length) return { ok: false, code: 'HIDDEN', via: f.via, grade: f.grade, count: found.length, element: describe(found[0]) };
    // Narrow what is still several: by the region it sits in, then by its place among them.
    if (shown.length > 1 && o.landmark) shown = shown.filter((e) => lc(landmarkOf(e)).startsWith(lc(o.landmark)));
    if (shown.length > 1 && Number.isInteger(o.nth)) shown = shown[o.nth] ? [shown[o.nth]] : [];
    if (!shown.length) return { ok: false, code: 'NO_MATCH', via: f.via, grade: f.grade, count: 0 };
    if (shown.length > 1) return { ok: false, code: 'AMBIGUOUS', via: f.via, grade: f.grade, count: shown.length, candidates: shown.slice(0, 5).map(describe) };
    const e = shown[0];
    if (secret(e)) return { ok: false, code: 'SECRET', via: f.via, grade: f.grade, count: 1, element: { tag: e.tagName.toLowerCase(), role: roleOf(e), name: '', handle: '', landmark: landmarkOf(e) } };
    const d = describe(e);
    if (e.disabled || e.getAttribute('aria-disabled') === 'true') return { ok: false, code: 'DISABLED', via: f.via, grade: f.grade, count: 1, element: d };
    const over = coveredBy(e);
    if (over) return { ok: false, code: 'COVERED', via: f.via, grade: f.grade, count: 1, element: d, coveredBy: describe(over) };
    picked = e;
    return { ok: true, code: 'OK', via: f.via, grade: f.grade, count: 1, element: d };
  };

  // Not there yet: pages that draw late get up to `wait` ms, looking again every 100 ms. Only "nothing found" and "found but hidden" are worth waiting for.
  const end = Date.now() + Math.max(0, Math.min(o.wait || 0, o.maxWait));
  let r = attempt();
  while (!r.ok && (r.code === 'NO_MATCH' || r.code === 'HIDDEN') && Date.now() < end) { await sleep(100); r = attempt(); }
  if (!r.ok && r.code === 'NO_MATCH' && o.wait > 0) r.code = 'TIMEOUT';
  if (o.keep) window.__sqiril_found = r.ok ? picked : null; // only the acting verbs ask for this; a plain resolve leaves the page alone
  return { ...r, url: location.href, waited: o.wait > 0 };
}

/** The bundle made safe: only known keys, short strings, a bounded wait. */
export function normalize(b = {}) {
  const str = (v, n = 200) => (v == null ? '' : String(v).slice(0, n));
  const o = { maxWait: MAX_WAIT };
  for (const k of ['testid', 'id', 'role', 'name', 'landmark', 'href', 'text']) if (b[k] != null && str(b[k]) !== '') o[k] = str(b[k]);
  if (Number.isInteger(b.nth) && b.nth >= 0 && b.nth < 100) o.nth = b.nth;
  o.wait = Math.min(MAX_WAIT, Math.max(0, Number.isFinite(Number(b.wait)) ? Math.floor(Number(b.wait)) : 0));
  if (!['testid', 'id', 'role', 'name', 'href', 'text'].some((k) => o[k] != null)) throw new Error('resolve needs at least one of: testid, id, role, name, href, text.');
  return o;
}

export const resolveScript = (o, { keep = false } = {}) => `(${resolveInPage.toString()})(${JSON.stringify(keep ? { ...o, keep: true } : o)}, ${helpersSource})`;

/** The answer as one line the model or a log can read; page text is defanged because the page wrote it. */
export function format(r) {
  if (!r) return 'resolve: no answer from the page.';
  const q = (s) => defang(String(s == null ? '' : s)).replace(/"/g, '%22');
  const el = (e) => (e ? `${e.role || e.tag}${e.name ? ` "${q(e.name)}"` : ''}${e.handle ? ` ${q(e.handle)}` : ''}${e.landmark ? ` in ${q(e.landmark)}` : ''}` : '');
  const head = `${r.code}${r.via ? ` via ${r.via} (grade ${r.grade})` : ''}`;
  if (r.code === 'AMBIGUOUS') return `${head}: ${r.count} match. Say which, or narrow it with landmark or nth. Candidates: ${(r.candidates || []).map((c, i) => `${i}: ${el(c)}`).join('; ')}`;
  if (r.code === 'COVERED') return `${head}: ${el(r.element)} is under ${el(r.coveredBy)}`;
  if (r.code === 'SECRET') return `${head}: that is a password or card field. Sqiril never reads or types it; ask the user.`;
  return r.element ? `${head}: ${el(r.element)}` : head + (r.code === 'TIMEOUT' ? ': nothing matched within the wait' : '');
}

/** The verb: resolve a locator bundle on the page `wc` shows. Read-only. */
export async function resolveElement(wc, bundle) {
  const o = normalize(bundle);
  return await wc.executeJavaScript(resolveScript(o));
}
