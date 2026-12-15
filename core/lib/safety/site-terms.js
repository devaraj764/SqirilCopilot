// Looks up, once per site, whether the site says anything against automated use: robots.txt that asks every automated visitor to stay out, and
// sentences in its Terms page that forbid bots, scraping or automation. Plain text matching on this computer, no AI; nothing about you is sent
// (two ordinary page requests to the site you are already on). Results are kept for 14 days. A found sentence is a hint, not legal advice.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const FILE = path.join(process.env.SQIRIL_HOME || path.join(os.homedir(), '.sqiril-copilot'), 'site-terms.json');
const TTL = 14 * 24 * 3600_000;
const memo = new Map();   // host -> result
const flying = new Map(); // host -> promise
let loaded = false;
const load = () => { if (loaded) return; loaded = true; try { for (const [h, r] of Object.entries(JSON.parse(fs.readFileSync(FILE, 'utf8')))) memo.set(h, r); } catch { /* none yet */ } };
const save = () => { try { fs.mkdirSync(path.dirname(FILE), { recursive: true, mode: 0o700 }); fs.writeFileSync(FILE, JSON.stringify(Object.fromEntries([...memo].slice(-300))), { mode: 0o600 }); } catch { /* best effort */ } };

/** Only public web sites: never a local address, an IP, or an internal name (a request to those could reach something private). */
export const publicHost = (h) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(h) && !/\.(local|localhost|internal|lan|home|corp|test)$/i.test(h) && !/^\d+(\.\d+){3}$/.test(h);

async function get(url, max = 600_000) {
  try {
    const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(5000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; SqirilCopilot site-rules check)', accept: 'text/html,text/plain' } });
    if (!r.ok) return null;
    const u = new URL(r.url);
    if (u.protocol !== 'https:' || !publicHost(u.hostname)) return null; // a redirect to somewhere private or insecure is not followed into
    return { url: r.url, text: (await r.text()).slice(0, max) };
  } catch { return null; }
}

/** robots.txt: does the group for every visitor (or for an AI assistant's browsing agent) disallow the whole site? */
export function robotsSays(txt) {
  let agents = [], blocked = false, hit = '';
  for (const raw of String(txt || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) { if (!line) agents = []; continue; }
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'user-agent') { if (blocked === 'seen') agents = []; agents.push(v.toLowerCase()); continue; }
    if (k === 'disallow' && v === '/' && agents.some((a) => a === '*' || /^(chatgpt-user|claude-user|claude-web|perplexity-user)$/.test(a))) { blocked = true; hit = agents.find((a) => a === '*' || /user|web/.test(a)); }
  }
  return blocked ? `robots.txt asks automated visitors (${hit === '*' ? 'all of them' : hit}) not to visit this site.` : '';
}

const FORBID = /(prohibit|not (be )?(permitted|allowed)|may not|must not|shall not|forbid|do not|don't|agree not|without (our |its )?(prior |express |written |express written )*(consent|permission|authori[sz]ation))/i;
const AUTO = /\b(bots?|robots?|spiders?|scrap(e|er|ing)|crawl(er|ing|s)?|automated (means|methods|tools|access|systems?|software|scripts?)|automation|macros?)\b/i;
/** Up to two sentences of a Terms page that forbid automated use. */
export function termsSay(html) {
  const text = String(html || '').replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&quot;|&ldquo;|&rdquo;|&#34;/g, '"').replace(/&#39;|&#x27;|&rsquo;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const out = [];
  for (const s of text.split(/(?<=[.;:])\s+(?=[A-Z(“"])/)) {
    if (s.length < 25 || s.length > 420) continue;
    if (AUTO.test(s) && FORBID.test(s)) { out.push(s.trim()); if (out.length === 2) break; }
  }
  return out;
}

const PATHS = ['/about/terms.of.use', '/site/terms', '/en/terms', '/terms', '/terms-of-service', '/terms-of-use', '/tos', '/legal/terms', '/legal/terms-of-service', '/user-agreement', '/policies/terms', '/legal', '/terms-and-conditions', '/conditions-of-use'];

async function termsLink(wc, host) {
  try {
    const href = await wc.executeJavaScript(`(() => { const re = /(terms|user agreement|conditions of use|legal)/i; for (const a of document.querySelectorAll('a[href]')) { if (re.test((a.textContent || '').trim()) && (a.textContent || '').length < 40) return a.href; } return ''; })()`);
    const u = new URL(String(href || ''));
    if (u.protocol === 'https:' && (u.hostname === host || u.hostname.endsWith('.' + host) || host.endsWith('.' + u.hostname.replace(/^www\./, '')))) return u.href;
  } catch { /* no link, or no page */ }
  return '';
}

/** What the site says about automation: { host, at, signals: [{ kind, text, url }] }. wc is optional: with the page, its own Terms link is used. */
export function check(host, wc) {
  load();
  host = String(host || '').toLowerCase().replace(/^www\./, '');
  const hit = memo.get(host);
  if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit);
  if (!publicHost(host)) return Promise.resolve({ host, at: Date.now(), signals: [] });
  if (flying.has(host)) return flying.get(host);
  const p = (async () => {
    const signals = [], t0 = Date.now();
    const robots = await get(`https://${host}/robots.txt`, 200_000);
    const r = robots && !/<html/i.test(robots.text) ? robotsSays(robots.text) : '';
    if (r) signals.push({ kind: 'robots', text: r, url: robots.url });
    const first = wc ? await termsLink(wc, host) : '';
    for (const url of [first, ...PATHS.map((x) => `https://${host}${x}`)].filter(Boolean)) {
      if (Date.now() - t0 > 12_000) break; // a slow site is not worth more waiting
      const t = await get(url);
      if (!t || !/<html/i.test(t.text)) continue;
      const found = termsSay(t.text);
      if (found.length || /terms|agreement|conditions/i.test(t.text.slice(0, 4000))) { for (const s of found) signals.push({ kind: 'terms', text: s, url: t.url }); break; }
    }
    const res = { host, at: Date.now(), signals };
    memo.set(host, res); save();
    return res;
  })().finally(() => flying.delete(host));
  flying.set(host, p);
  return p;
}
/** The remembered result, without any request. */
export const peek = (host) => { load(); const h = memo.get(String(host || '').toLowerCase().replace(/^www\./, '')); return h && Date.now() - h.at < TTL ? h : null; };
