// Developer tools for the copilot: what the page logged, which requests it made, what it stores.
// (The markdown test runner is not part of Sqiril Copilot yet.) The extension streams the page's debugger events
// (console, network, navigation) to the core, which keeps a short log per tab; the three tools below read it.
const SECRET = /(token|secret|passw|auth|session|jwt|api[-_]?key|key|code|sig)/i;
const safeUrl = (u) => { try { const x = new URL(u); for (const [k] of [...x.searchParams]) if (SECRET.test(k)) x.searchParams.set(k, '***'); return x.toString().replace(/%2A%2A%2A/g, '***').slice(0, 300); } catch { return String(u).slice(0, 300); } };
export const isDevHost = (h) => /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/i.test(h) || /\.(localhost|local|test)$/i.test(h);
const trunc = (v, n = 200) => { v = String(v ?? ''); return v.length > n ? v.slice(0, n) + `… (${v.length} chars)` : v; };
const mask = (v) => `*** (${String(v ?? '').length} chars)`;
const hostOf = (wc) => { try { return new URL(wc.getURL()).hostname; } catch { return ''; } };

const logs = new Map(); // tab id -> { nav, console: [], net: [], pend: Map }
const logOf = (id) => { let l = logs.get(id); if (!l) logs.set(id, (l = { nav: 0, console: [], net: [], pend: new Map() })); return l; };
/** One compact event from the extension: { tabId, k: 'console' | 'req' | 'res' | 'done' | 'fail' | 'nav', ... }. */
export function feed(m) {
  const l = logOf(m.tabId);
  if (m.k === 'nav') { l.nav++; return; }
  if (m.k === 'console') { l.console.push({ nav: l.nav, t: Date.now(), level: m.level, msg: String(m.text).slice(0, 500) }); if (l.console.length > 300) l.console.shift(); return; }
  if (m.k === 'req') { l.pend.set(m.id, { nav: l.nav, t: Date.now(), method: m.method, url: safeUrl(m.url), type: String(m.type || 'other'), status: null }); if (l.pend.size > 300) l.pend.delete(l.pend.keys().next().value); return; }
  const e = l.pend.get(m.id);
  if (!e) return;
  if (m.k === 'res') { e.status = m.status; e.cached = !!m.cached; return; }
  if (m.k === 'done' || m.k === 'fail') {
    l.pend.delete(m.id);
    if (m.k === 'fail') { if (m.canceled) return; e.status = 0; e.error = m.error; }
    e.ms = Date.now() - e.t;
    l.net.push(e); if (l.net.length > 500) l.net.shift();
  }
}

export const TEST_TOOLS = [
  { name: 'console_log', description: 'What the active page logged to its console (errors, warnings, info) since the page tab was opened or since test_run last reset it. Use it after an action to see whether the page complained. Newest last.', input_schema: { type: 'object', properties: { level: { type: 'string', enum: ['error', 'warn', 'info', 'log', 'all'], description: 'default all' }, contains: { type: 'string' }, limit: { type: 'integer', description: 'default 30' }, clear: { type: 'boolean', description: 'forget the log after reading' }, all_pages: { type: 'boolean', description: 'include earlier page loads in this tab (default: only the current one)' } } } },
  { name: 'network_log', description: 'The requests the active tab made: method, address, status, type and how long each took. Use it to check that a click sent the right request, to find failed ones (status 0 means the request never completed), or to spot a request sent twice. Query secrets in addresses are hidden. Newest last.', input_schema: { type: 'object', properties: { url_contains: { type: 'string' }, method: { type: 'string' }, status: { type: 'string', description: 'a code (500), a class (4xx, 5xx), or "failed" for 400+ and network errors' }, type: { type: 'string', description: 'xhr, fetch-like calls are "xhr"; also mainFrame, script, stylesheet, image, font' }, limit: { type: 'integer', description: 'default 40' }, clear: { type: 'boolean' }, all_pages: { type: 'boolean', description: 'include earlier page loads in this tab (default: only the current one)' } } } },
  { name: 'storage', description: 'What the active site keeps in the browser: localStorage, sessionStorage and cookies (names, flags secure/httpOnly/sameSite, expiry). On local development hosts (localhost, 127.0.0.1, *.local, *.test) values are shown; on any other site cookie values and secret-looking keys (token, session, password...) are hidden so they do not end up in a conversation.', input_schema: { type: 'object', properties: { kind: { type: 'string', enum: ['local', 'session', 'cookies', 'all'], description: 'default all' }, key: { type: 'string', description: 'only this key or cookie name' } } } },
];

async function webStorage(wc, kind) { // kind: localStorage | sessionStorage
  return wc.executeJavaScript(`(() => { try { const s = window.${kind}; const o = {}; for (const k of Object.keys(s).slice(0, 80)) o[k] = s.getItem(k); return o; } catch (e) { return {}; } })()`);
}
const cookiesOf = async (wc) => (await wc.cmd('Network.getCookies', { urls: [wc.getURL()] })).cookies || [];

const when = (t0, t) => `+${((t - t0) / 1000).toFixed(1)}s`;
export async function runDevTool(name, i, page) {
  if (page.isPrivate) throw new Error('The active tab is private, so nothing is read from it.');
  const wc = page.wc, log = logOf(wc.tabId);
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
      parts.push(`cookies for ${host} (${cs.length}):\n` + (cs.length ? cs.map((c) => `  ${c.name} = ${dev ? trunc(c.value) : mask(c.value)}  [${[c.secure ? 'secure' : 'not secure', c.httpOnly ? 'httpOnly' : 'script-readable', c.sameSite && c.sameSite !== 'unspecified' ? 'sameSite=' + c.sameSite : 'no sameSite', c.session ? 'session' : 'expires ' + new Date(c.expires * 1000).toISOString().slice(0, 10)].join(', ')}]`).join('\n') : '  none'));
    }
    return `${host}${dev ? ' (local dev host: values shown)' : ' (values of cookies and secret-looking keys hidden)'}\n` + parts.join('\n');
  }
  throw new Error(`Unknown tool ${name}`);
}

export const isTestTool = (name) => ['console_log', 'network_log', 'storage'].includes(name);
export const runTestTool = async (name, i, page) => {
  if (isTestTool(name)) return runDevTool(name, i, page);
  throw new Error(`${name} is not available in Sqiril Copilot yet.`);
};
