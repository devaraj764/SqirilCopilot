// Knowledge a website publishes about itself at https://<site>/.well-known/sqiril.json (see site-file.js for the format).
// Read only when the Copilot works on that site (not on every page you visit), at most once a day per site, without your cookies,
// and kept in <userData>/site-packs/.published/<host>.json. Setting "siteGuides" switches it off; a site can be switched off on its own.
import { app } from '../base/app-shim.js';
import fs from 'node:fs';
import path from 'node:path';
import { parseSiteFile, parseWantedFile, isDevHost, isPackUrl, WELL_KNOWN, WELL_KNOWN_MD } from './site-file.js';
import { operationFromInput, operationMarkdown as operationMarkdownOf, mergeGuideText } from './site-guide.js';
import { packsRoot } from './site-packs.js';
import { load as loadSettings } from '../base/settings.js';

const DAY = 24 * 3600 * 1000, MAX_BYTES = 512 * 1024;
export const STALE_DAYS = 30; // a file whose tests last ran longer ago than this is marked out of date
// Kept inside site-packs (a folder whose name starts with a dot is not a pack). Files from the old site-guides folder are moved here once.
const dir = () => {
  const d = path.join(packsRoot(), '.published'), old = path.join(app.getPath('userData'), 'site-guides');
  try { if (fs.existsSync(old)) { fs.mkdirSync(d, { recursive: true }); for (const f of fs.readdirSync(old)) { if (!fs.existsSync(path.join(d, f))) fs.renameSync(path.join(old, f), path.join(d, f)); } fs.rmSync(old, { recursive: true, force: true }); } } catch { /* the old files are ignored */ }
  return d;
};
const keyOf = (host) => String(host || '').toLowerCase().replace(/^www\./, '').replace(/[^a-z0-9.-]/g, '');
const fileOf = (host) => path.join(dir(), keyOf(host) + '.json');
const mem = new Map(); // host key -> entry { host, fetched, pack?, problems?, error?, off? }
const inflight = new Map();

function entry(host) {
  const k = keyOf(host);
  if (mem.has(k)) return mem.get(k);
  let e = null;
  try { e = JSON.parse(fs.readFileSync(fileOf(k), 'utf8')); } catch { /* not fetched yet */ }
  mem.set(k, e);
  return e;
}
function store(host, e) {
  const k = keyOf(host);
  mem.set(k, e);
  try { fs.mkdirSync(dir(), { recursive: true }); fs.writeFileSync(fileOf(k), JSON.stringify(e)); } catch { /* memory only */ }
}

const enabled = () => loadSettings().siteGuides !== false;
const hostOfUrl = (url) => { try { const u = new URL(url); return u.protocol === 'https:' && !isDevHost(u.hostname) ? u.hostname : ''; } catch { return ''; } };

async function fetchText(host, file, accept) {
  const r = await fetch(`https://${host}${file}`, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { accept } });
  if (r.status !== 200) return null;
  const len = Number(r.headers.get('content-length') || 0);
  if (len > MAX_BYTES) throw new Error('the file is too large');
  const text = await r.text();
  if (text.length > MAX_BYTES) throw new Error('the file is too large');
  return text;
}

/** Both files a site may publish: sqiril.json (its own flows) and sqiril.md (the tasks it wants flows for, and where its docs are). */
async function fetchFile(host) {
  const [json, md] = await Promise.all([fetchText(host, WELL_KNOWN, 'application/json'), fetchText(host, WELL_KNOWN_MD, 'text/markdown, text/plain')]);
  const out = {};
  if (json != null) { try { const r = parseSiteFile(json, host); out.pack = r.pack; out.problems = r.problems; } catch (err) { out.problems = [`sqiril.json: ${String(err.message || err)}`]; } } // a bad json file does not hide a good guide
  if (md != null) { const w = parseWantedFile(md, host); out.wanted = { guide: w.guide, tasks: w.tasks, problems: w.problems }; }
  if (!out.pack && !out.wanted && !out.problems) out.missing = true;
  return out;
}

/**
 * Fetch the site's file when it was not fetched in the last day (a missing file is remembered for a day too). Waits at most `wait`
 * ms; the fetch carries on in the background either way. Never throws.
 */
export async function refresh(url, wait = 2500) {
  const host = hostOfUrl(url);
  if (!host || !isPackUrl(url) || !enabled()) return;
  const e = entry(host);
  if (e && (e.off || Date.now() - (e.fetched || 0) < DAY)) return;
  const k = keyOf(host);
  if (!inflight.has(k)) {
    inflight.set(k, (async () => {
      try {
        const r = await fetchFile(host);
        store(host, { host, fetched: Date.now(), ...(r.missing ? {} : { ...(r.pack ? { pack: r.pack } : {}), ...(r.problems ? { problems: r.problems } : {}), ...(r.wanted ? { wanted: r.wanted } : {}) }) });
      } catch (err) {
        store(host, { host, fetched: Date.now(), error: String(err.message || err).slice(0, 200), ...(e?.pack ? { pack: e.pack } : {}), ...(e?.wanted ? { wanted: e.wanted } : {}) });
      } finally { inflight.delete(k); }
    })());
  }
  await Promise.race([inflight.get(k), new Promise((r) => setTimeout(r, wait))]);
}

const daysSince = (iso) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / DAY) : null);

/**
 * A flow a site published, as an operation of its guide (the site's own flows are how-tos, and a guide is where how-tos live now):
 * the numbered lines are the steps, its inputs are the {placeholders}, its checks are what the page shows when it worked.
 * Returns null when it does not fit the format (more than 12 steps, no steps).
 */
function flowAsOperation(f) {
  const steps = String(f.body || '').split('\n').map((l) => /^\s*\d+[.)]\s+(.*\S)/.exec(l)).filter(Boolean).map((m) => m[1]);
  try { return operationFromInput({ name: f.name, use_when: f.description, inputs: (f.inputs || []).map((n) => ({ name: n })), steps, done_when: (f.checks || []).join('; ') }); } catch { return null; }
}
const guideWithFlows = (guide, flows) => {
  let out = String(guide || '');
  for (const f of flows || []) { const op = flowAsOperation(f); if (op) out = mergeGuideText(out, `## Operations\n\n${operationMarkdownOf(op)}`, { overwrite: false }); }
  return out;
};

/** The site's own knowledge for this address, as a site knowledge pack (its published flows are operations in the guide), or null. */
export function packFor(url) {
  const host = hostOfUrl(url);
  if (!host || !isPackUrl(url) || !enabled()) return null;
  const e = entry(host);
  if (!e?.pack || e.off) return null;
  const p = e.pack, age = daysSince(p.checked);
  const stale = age == null || age > STALE_DAYS;
  return {
    id: p.id, name: p.name, description: p.description, matches: p.matches, guide: guideWithFlows(p.guide, p.flows), platforms: { list: [], bad: [] }, shortcuts: [],
    owner: keyOf(host), checked: p.checked, stale,
    flows: [],
  };
}

/** What the Site knowledge page shows: every site whose file was fetched. */
export function list() {
  let names = [];
  try { names = fs.readdirSync(dir()).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)); } catch { /* none yet */ }
  return names.map((k) => entry(k)).filter((e) => e?.pack || e?.wanted || e?.off).map((e) => ({
    host: keyOf(e.host), name: e.pack?.name || keyOf(e.host), wanted: (e.wanted?.tasks || []).length, operations: (e.pack?.flows || []).map((f) => ({ name: f.name, description: f.description })), // the flows a site published are listed as the operations they become in the guide
    hasGuide: !!e.pack?.guide, checked: e.pack?.checked || '', tests: e.pack?.tests || null, fetched: e.fetched || 0, off: !!e.off, problems: [...(e.problems || []), ...(e.wanted?.problems || [])], error: e.error || '',
  })).sort((a, b) => a.host.localeCompare(b.host));
}

/** Switch one site's published knowledge off (kept off, never fetched again) or on (fetched again next time). */
export function setOff(host, off) {
  const e = entry(host);
  if (!e && !off) return;
  store(host, { ...(e || { host }), off: !!off, fetched: off ? e?.fetched || 0 : 0 });
}

/** What the site's discovery guide (sqiril.md) says for this address: { host, guide, tasks, problems } or null. Switched off with the site. */
export function wantedFor(url) {
  const host = hostOfUrl(url);
  if (!host || !isPackUrl(url) || !enabled()) return null;
  const e = entry(host);
  if (!e?.wanted || e.off) return null;
  return { host: keyOf(host), guide: e.wanted.guide || '', tasks: e.wanted.tasks || [], problems: e.wanted.problems || [] };
}
