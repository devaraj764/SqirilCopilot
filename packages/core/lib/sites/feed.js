// The feed: small things Sqiril reads from the Sqiril site (<site>/feed.json) so they can change without a new Sqiril release.
//   notices      short messages for everyone (an outage, a security note), each limited to Sqiril versions and ending on a date
//   headsUp      sites whose rules limit automation: a note shown to the person, nothing is blocked
//   tryAsking    the example requests shown at setup
//   withdrawn    released versions that must not be used: an installed one is switched off, with the reason shown
// It is data and nothing else: no address in it is followed, nothing in it is run, and the only thing it can do to what you installed is
// switch it off. Everything read is cleaned first (lengths, shapes, https links). Sqiril keeps the last good copy on disk, and ships one
// of its own (feed-default.json), so a missing or broken feed changes nothing.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app } from '../base/app-shim.js';
import { older, sqirilVersion } from '../base/versions.js';
import { cloudApi } from './apps-registry.js';

export const LIMITS = { bytes: 256 * 1024, notices: 10, headsUp: 60, hosts: 12, tryAsking: 6, withdrawn: 200, fetchMs: 15000, everyMs: 60 * 60 * 1000 };
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const HOST_RE = /^[a-z0-9][a-z0-9.-]{0,98}[a-z0-9]$/;
const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:[-+][\w.]{1,20})?$/;
const HTTPS_RE = /^https:\/\/[^\s"'<>]{3,300}$/;
const KINDS = ['app', 'guide', 'plugin'];
const cut = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);

/** Clean what a feed says. Anything malformed is left out; a missing part is an empty list, never an error. */
export function clean(raw) {
  const out = { notices: [], headsUp: [], tryAsking: [], withdrawn: [] };
  const seen = new Set();
  for (const n of list(raw?.notices, LIMITS.notices)) {
    const id = String(n?.id ?? ''), text = cut(n?.text, 300);
    if (!ID_RE.test(id) || !text || seen.has(id)) continue;
    seen.add(id);
    const until = Date.parse(String(n?.until ?? ''));
    out.notices.push({
      id, text, level: n?.level === 'warn' ? 'warn' : 'info', url: HTTPS_RE.test(String(n?.url ?? '')) ? String(n.url) : '',
      ...(VERSION_RE.test(String(n?.minSqiril ?? '')) ? { minSqiril: String(n.minSqiril) } : {}),
      ...(VERSION_RE.test(String(n?.maxSqiril ?? '')) ? { maxSqiril: String(n.maxSqiril) } : {}),
      ...(Number.isFinite(until) ? { until: new Date(until).toISOString() } : {}),
    });
  }
  for (const h of list(raw?.headsUp, LIMITS.headsUp)) {
    const hosts = list(h?.hosts, LIMITS.hosts).map((x) => String(x).toLowerCase()).filter((x) => HOST_RE.test(x));
    const name = cut(h?.name, 60), note = cut(h?.note, 500);
    if (!hosts.length || !name || !note) continue;
    out.headsUp.push({ hosts, name, note, url: HTTPS_RE.test(String(h?.url ?? '')) ? String(h.url) : '' });
  }
  for (const t of list(raw?.tryAsking, LIMITS.tryAsking)) { const s = cut(t, 120); if (s) out.tryAsking.push(s); }
  for (const w of list(raw?.withdrawn, LIMITS.withdrawn)) {
    const kind = String(w?.kind ?? ''), id = String(w?.id ?? ''), version = String(w?.version ?? '');
    if (!KINDS.includes(kind) || !/^[a-z0-9][a-z0-9.-]{0,63}$/.test(id) || !VERSION_RE.test(version)) continue;
    out.withdrawn.push({ kind, id, version, note: cut(w?.note, 200) });
  }
  return out;
}

const DEFAULT = clean(JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'feed-default.json'), 'utf8')));
const cacheFile = () => path.join(app.getPath('userData'), 'feed.json');
let current = DEFAULT, fetchedAt = 0;
const listeners = new Set();

/** The feed in use: the last good one from the site, else the copy Sqiril ships. */
export const get = () => current;
/** Notices to show now: for this Sqiril version, not past their end date. */
export function notices(now = Date.now()) {
  const v = sqirilVersion();
  return current.notices.filter((n) => (!n.until || Date.parse(n.until) > now) && (!n.minSqiril || !older(v, n.minSqiril)) && (!n.maxSqiril || !older(n.maxSqiril, v)));
}
/** Called with the feed each time a new one is taken in (and once at start). */
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const take = (feed) => { current = feed; for (const fn of listeners) { try { fn(feed); } catch { /* a listener's failure never stops the feed */ } } };

/** Read the copy kept on disk, if there is one. */
export function loadCache() {
  try { const f = clean(JSON.parse(fs.readFileSync(cacheFile(), 'utf8'))); take(f); return true; } catch { return false; }
}

/** Ask the site for the feed. A failure of any kind keeps what is in use. Returns true when a new feed was taken in. */
export async function refresh() {
  let res;
  for (let attempt = 0; attempt < 2 && !res; attempt++) { // once more after a network error: a kept-open connection the site has since closed fails the first time
    try { res = await fetch(new URL('feed.json', cloudApi()), { signal: AbortSignal.timeout(LIMITS.fetchMs), redirect: 'follow', headers: { 'user-agent': 'sqiril-copilot' } }); } catch { /* try again, then give up */ }
  }
  if (!res?.ok) return false;
  let text;
  try {
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > LIMITS.bytes) return false;
    const chunks = []; let n = 0;
    for await (const c of res.body) { n += c.length; if (n > LIMITS.bytes) return false; chunks.push(c); }
    text = Buffer.concat(chunks).toString('utf8');
  } catch { return false; }
  let raw; try { raw = JSON.parse(text); } catch { return false; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== 1) return false; // a feed from a newer format is ignored, not guessed at
  const f = clean(raw);
  fetchedAt = Date.now();
  try { const file = cacheFile(); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(`${file}.tmp`, JSON.stringify(f), { mode: 0o600 }); fs.renameSync(`${file}.tmp`, file); } catch { /* the copy on disk is a convenience */ }
  take(f);
  return true;
}

let timer = null;
/** At startup: the copy on disk now, then the site's feed, then again every hour. */
export function start() {
  loadCache();
  void refresh();
  if (!timer) { timer = setInterval(() => { void refresh(); }, LIMITS.everyMs); timer.unref?.(); }
}
export const lastFetched = () => fetchedAt;
