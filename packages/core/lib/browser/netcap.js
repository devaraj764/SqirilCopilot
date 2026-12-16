// The network tab for the Copilot: what the page asked its server for, and what the server answered, per tab.
//
// The extension reports every request of a tab Sqiril controls (apps/extension/netbody.js) and, for data requests (XHR / fetch
// answered with text), the response body too. This keeps them in memory only (never on disk), a few hundred requests and a few
// megabytes of bodies per tab, and read_network lists them or reads one body. Secrets are hidden before anything reaches the model:
// keys such as password, token, secret, authorization, cookie and card numbers, JWT-looking strings, and ?token= in addresses.
// What a server sends is untrusted text, so it is defanged and wrapped like page text.
import { defang } from '../safety/action-guard.js';

const MAX_ENTRIES = 300, MAX_TAB_BYTES = 4 * 1024 * 1024, MAX_TOTAL_BYTES = 12 * 1024 * 1024, KEEP_MS = 15 * 60 * 1000;
export const DEFAULT_CHARS = 6000, MAX_CHARS_OUT = 30000;

const tabs = new Map(); // tab id -> { n, nav, list: [entry], byId: Map, bytes }
const tabOf = (id) => { let t = tabs.get(id); if (!t) { t = { n: 0, nav: 0, list: [], byId: new Map(), bytes: 0 }; tabs.set(id, t); } return t; };
const sizeOf = (e) => (e.body ? e.body.length : 0);
const drop = (t, e) => { t.bytes -= sizeOf(e); t.byId.delete(e.id); };

// ---- secrets ----
const SECRET_KEY = /(pass(word|wd|phrase)?|secret|token|authorization|api[-_]?key|apikey|cookie|session[-_]?(id|key|token)|csrf|xsrf|jwt|bearer|credential|private[-_]?key|client[-_]?secret|card[-_]?(number|no|num)|cvv|cvc|iban|ssn)/i;
const NUMERIC_SECRET = /(pass|secret|cvv|cvc|^pin$|[_-]pin$|^otp$|card)/i;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi;
const maskText = (s) => String(s).replace(JWT, '***jwt***').replace(BEARER, '$1 ***');
const URL_SECRET = /(token|secret|passw|auth|session|jwt|api[-_]?key|key|code|sig|signature|credential)/i;
export function safeUrl(u) {
  try { const x = new URL(u); for (const [k] of [...x.searchParams]) if (URL_SECRET.test(k)) x.searchParams.set(k, '***'); return x.toString().replace(/%2A%2A%2A/g, '***'); } catch { return maskText(String(u).slice(0, 300)); }
}
/** A copy of a parsed JSON value with secret-looking values hidden (the key decides; strings are also scanned for tokens). */
export function redact(v, key = '') {
  if (Array.isArray(v)) return v.map((x) => redact(x, key));
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = redact(x, k); return o; }
  if (typeof v === 'string') return SECRET_KEY.test(key) && v ? '***' : maskText(v);
  if (typeof v === 'number' && NUMERIC_SECRET.test(key)) return '***';
  return v;
}

// ---- events from the extension ----
/** One event: { tabId, k: 'req' | 'res' | 'done' | 'fail' | 'body' | 'nav', id, ... }. Anything else is ignored. */
export function feed(m) {
  if (!m || m.tabId == null) return;
  const t = tabOf(m.tabId);
  if (m.k === 'nav') { t.nav++; return; }
  if (m.k === 'req') {
    const e = { n: ++t.n, id: m.id, nav: t.nav, t: Date.now(), method: String(m.method || 'GET'), url: safeUrl(m.url), type: String(m.type || 'other').toLowerCase(), status: null, done: false };
    const old = t.byId.get(m.id); if (old) { t.list.splice(t.list.indexOf(old), 1); drop(t, old); } // a redirect reuses the id: the latest hop wins
    t.list.push(e); t.byId.set(m.id, e);
    const cut = Date.now() - KEEP_MS;
    while (t.list.length > MAX_ENTRIES || (t.list[0] && t.list[0].t < cut)) drop(t, t.list.shift());
    return;
  }
  const e = t.byId.get(m.id);
  if (!e) return;
  if (m.k === 'res') { e.status = m.status; e.cached = !!m.cached; e.mime = String(m.mime || '').split(';')[0].toLowerCase(); }
  else if (m.k === 'done') { e.done = true; e.ms = Date.now() - e.t; e.size = m.size; }
  else if (m.k === 'fail') { if (m.canceled) { t.list.splice(t.list.indexOf(e), 1); drop(t, e); return; } e.done = true; e.status = 0; e.error = String(m.error || 'failed'); e.ms = Date.now() - e.t; }
  else if (m.k === 'body') {
    if (e.body) t.bytes -= e.body.length;
    e.body = String(m.text || ''); e.truncated = !!m.truncated; t.bytes += e.body.length;
    // over the caps: the oldest bodies go first (the request stays listed)
    const total = () => [...tabs.values()].reduce((s, x) => s + x.bytes, 0);
    for (const x of t.list) { if (t.bytes <= MAX_TAB_BYTES) break; if (x !== e && x.body) { t.bytes -= x.body.length; delete x.body; } }
    if (total() > MAX_TOTAL_BYTES) for (const o of tabs.values()) for (const x of o.list) { if (total() <= MAX_TOTAL_BYTES) break; if (x !== e && x.body) { o.bytes -= x.body.length; delete x.body; } }
  }
}
export const forget = (tabId) => { tabs.delete(tabId); };
export const reset = () => { tabs.clear(); };
export const entries = (tabId) => tabs.get(tabId)?.list || [];

// ---- reading ----
const kb = (n) => (n == null ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const num = (v, d, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(Number(v)) ? Math.floor(Number(v)) : d));

/** "data.rows.0.name", "items.*.id": walk a parsed value. A number steps into an array, * maps over one. Returns undefined when it is not there. */
export function pick(v, path) {
  let cur = [v], multi = false;
  for (const seg of String(path || '').split('.').filter(Boolean)) {
    const next = [];
    for (const x of cur) {
      if (seg === '*') { if (Array.isArray(x)) { multi = true; next.push(...x); } }
      else if (Array.isArray(x) && /^\d+$/.test(seg)) { if (seg in x) next.push(x[Number(seg)]); }
      else if (x && typeof x === 'object' && Object.prototype.hasOwnProperty.call(x, seg)) next.push(x[seg]);
    }
    cur = next;
    if (!cur.length) return undefined;
  }
  return multi ? cur : cur[0];
}
/** A short sketch of a value's shape: {rows: array(50) of {no, customer, amount}, total: number}. */
export function outline(v, depth = 3) {
  if (Array.isArray(v)) return `array(${v.length})` + (v.length && depth > 0 && v[0] && typeof v[0] === 'object' && !Array.isArray(v[0]) ? ` of ${outline(v[0], depth - 1)}` : v.length ? ` of ${v[0] === null ? 'null' : Array.isArray(v[0]) ? 'array' : typeof v[0]}` : '');
  if (v && typeof v === 'object') {
    const keys = Object.keys(v);
    if (depth <= 0) return `{${keys.slice(0, 8).join(', ')}${keys.length > 8 ? ', …' : ''}}`;
    return `{${keys.slice(0, 14).map((k) => `${k}: ${v[k] && typeof v[k] === 'object' ? outline(v[k], depth - 1) : v[k] === null ? 'null' : typeof v[k]}`).join(', ')}${keys.length > 14 ? `, … +${keys.length - 14}` : ''}}`;
  }
  return v === null ? 'null' : typeof v;
}
const q = (s) => defang(String(s)).replace(/"/g, '%22');

function describe(e, home) {
  const u = e.url.startsWith(home) && home ? e.url.slice(home.length) || '/' : e.url;
  const bits = [e.type, e.mime, e.size ? kb(e.size) : ''].filter(Boolean).join(', ');
  const st = e.error ? `failed: ${e.error}` : e.status == null ? 'pending…' : `${e.status}${e.cached ? ' (cache)' : ''}`;
  return `#${e.n} ${e.method} ${defang(u.length > 200 ? u.slice(0, 197) + '…' : u)} → ${st}${bits ? ` [${bits}]` : ''}${e.body ? ` · body ${kb(e.body.length)}${e.truncated ? ' (cut)' : ''}` : ''}`;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The tool. wc: the page's controller ({ tabId, getURL() }). Read-only. */
export async function readNetwork(wc, i = {}) {
  const tabId = wc.tabId, t = tabs.get(tabId);
  const waitMs = num(i.wait_ms, 0, 0, 5000);
  if (waitMs) for (let spent = 0; spent < waitMs && (tabs.get(tabId)?.list || []).some((e) => !e.done); spent += 150) await wait(150);
  const now = tabs.get(tabId) || t;
  if (!now || !now.list.length) return 'No requests have been recorded for this tab yet. They are recorded while Sqiril controls the tab: navigate to the page (or reload it, or click the thing that loads the data) and call read_network again.';
  const home = (() => { try { return new URL(wc.getURL()).origin; } catch { return ''; } })();

  if (i.id != null) {
    const e = now.list.find((x) => x.n === Number(i.id));
    if (!e) return `No request #${i.id} in this tab's log (it holds the latest ${MAX_ENTRIES}). List them first with read_network.`;
    if (e.body == null) return `Request #${e.n} ${e.method} ${defang(e.url.slice(0, 200))} → ${e.status ?? 'pending'} has no stored body: ${e.status == null ? 'it has not answered yet (use wait_ms)' : e.error ? 'it failed' : e.size > 1_000_000 ? 'it is larger than 1 MB' : !/^(xhr|fetch)$/.test(e.type) ? `it is a ${e.type} request (only XHR and fetch answers are kept)` : /^(image|font|audio|video)\//.test(e.mime || '') || /octet-stream|zip|pdf/.test(e.mime || '') ? `it is ${e.mime}, not text` : 'it was made before Sqiril took control of the tab, or was evicted. Reload the page and call read_network again'}.`;
    let val, isJson = false;
    try { val = JSON.parse(e.body); isJson = true; } catch { val = e.body; }
    let shown = val, note = '';
    if (isJson && i.path) { shown = pick(val, i.path); if (shown === undefined) return `The path "${String(i.path).slice(0, 80)}" is not in request #${e.n}'s answer. Its shape: ${outline(val)}`; }
    const text = isJson
      ? (Array.isArray(shown) && shown.length > 1 ? shown.map((x, n) => `[${n}] ${JSON.stringify(redact(x))}`).join('\n') : JSON.stringify(redact(shown)))
      : maskText(String(shown));
    const offset = num(i.offset, 0, 0, text.length), max = num(i.max_chars, DEFAULT_CHARS, 200, MAX_CHARS_OUT);
    let end = Math.min(text.length, offset + max);
    if (end < text.length) { const nl = text.lastIndexOf('\n', end); if (nl > offset + max / 2) end = nl; note = `\n[chars ${offset}-${end} of ${text.length}. Call again with offset=${end}${isJson && !i.path ? ', or path= to read just one part' : ''}.]`; }
    const head = `<network_response request="#${e.n}" method="${e.method}" url="${q(e.url.slice(0, 300))}" status="${e.status}" type="${q(e.mime || e.type)}"${i.path ? ` path="${q(i.path)}"` : ''}${e.truncated ? ' cut="the body was longer than 300000 characters"' : ''}>`;
    const sketch = isJson && offset === 0 ? `Shape: ${defang(outline(shown))}\n` : '';
    return `${head}\n${sketch}${defang(text.slice(offset, end))}${note}\n</network_response>`;
  }

  // the list
  const types = String(i.type || 'xhr,fetch').toLowerCase().split(/[,\s]+/).filter(Boolean), allTypes = types.includes('all');
  const st = String(i.status || '').toLowerCase(), m = String(i.method || '').toUpperCase(), needle = String(i.contains || '').toLowerCase(), uc = String(i.url_contains || '').toLowerCase();
  const ok = (e) => (i.all_pages || e.nav === now.nav) && (allTypes || types.includes(e.type)) && (!m || e.method === m) && (!uc || e.url.toLowerCase().includes(uc))
    && (!st || (st === 'failed' ? e.status >= 400 || e.status === 0 : /^\dxx$/.test(st) ? String(e.status).startsWith(st[0]) : e.status === Number(st)))
    && (!needle || e.url.toLowerCase().includes(needle) || (e.body && e.body.toLowerCase().includes(needle)));
  const all = now.list.filter(ok), limit = num(i.limit, 30, 1, 200), rows = all.slice(-limit);
  const pending = all.filter((e) => !e.done).length;
  const lines = rows.map((e) => {
    let s = describe(e, home);
    if (needle && e.body) { const at = e.body.toLowerCase().indexOf(needle); if (at >= 0) s += `\n    match: …${defang(maskText(e.body.slice(Math.max(0, at - 40), at + needle.length + 60)).replace(/\s+/g, ' '))}…`; }
    return s;
  });
  const none = !rows.length ? `\nNo ${allTypes ? '' : types.join('/') + ' '}requests match${needle ? ` "${q(needle)}"` : ''}${i.all_pages ? '' : ' on this page'}. ${!allTypes && !i.all_pages ? 'Try type:"all" or all_pages:true. ' : ''}Requests are only recorded while Sqiril controls the tab: reload the page and call again.` : '';
  return `<network_log page="${q((() => { try { return wc.getURL(); } catch { return ''; } })().slice(0, 200))}" shown="${rows.length} of ${all.length}"${allTypes ? '' : ` types="${types.join(',')}"`}>\n${lines.join('\n')}${none}\n</network_log>` +
    (pending ? `\n${pending} request${pending === 1 ? ' is' : 's are'} still loading: call again with wait_ms=3000 to let ${pending === 1 ? 'it' : 'them'} finish.` : '') +
    (rows.some((e) => e.body) ? '\nRead one answer with id=<number>. Add path="data.rows" to read just that part (a number steps into an array, * maps over it), offset to continue, contains="text" to find the request whose answer has that text.' : '');
}
