// The apps list on the Sqiril site, and downloading an app from it.
//
//   <site>/apps-index.json   { "apps": [ { id, name, version, description, author, license, homepage, icon (data address), url, sha256, size, minSqirilVersion } ] }
//   <site>/download/apps/<id>-<version>.zip   the app (forwarded to its GitHub release): app.json and its files at the top, needing nothing installed
// <site> is SQIRIL_CLOUD_API, else the public Sqiril site. Each app's own repo publishes new versions there, so a new app needs no Sqiril release.
//
// Nothing is trusted because it came from the list: the zip must match the SHA-256 in the list (so it is what the list's publisher meant),
// stay under the size limits, have only plain file names that stay inside the app folder, and carry an app.json that says the same id and
// version. The SHA-256 proves the download is the listed file; it does not make the program safe. An app is still a program that runs as
// the user, so the install screen says so and every change it makes asks first.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzip } from '../brain/extract.js';
import { iconFromDataUrl } from './apps-icon.js';

/** The Sqiril site (Cloudflare) that serves the apps, guides and MCP servers lists and their downloads. */
export const DEFAULT_CLOUD_API = 'https://sqiril-copilot-site.akshara-sms.workers.dev';
export const LIMITS = { index: 1024 * 1024, zip: 5 * 1024 * 1024, unpacked: 20 * 1024 * 1024, files: 300, apps: 100, fetchMs: 30000 };
const ID_RE = /^[a-z0-9][a-z0-9-]{0,24}$/;
/** The kinds of item the Sqiril site lists: each has its own list (<plural>-index.json) and a file its zip must hold at the top. */
export const KINDS = {
  app: { plural: 'apps', label: 'app', idRe: ID_RE, top: 'app.json' },
  guide: { plural: 'guides', label: 'site guide', idRe: /^[a-z0-9][a-z0-9.-]{0,63}$/, top: 'site.json' },
  plugin: { plural: 'mcp-servers', label: 'MCP server', idRe: ID_RE, top: 'mcp-server.json' },
};
const kindOf = (k) => { const x = KINDS[k || 'app']; if (!x) throw new Error('There is no such kind of item.'); return x; };
const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:[-+][\w.]{1,20})?$/;
/** The kinds of file an app opens, like [".xlsx"]: only real extensions, lower case, no repeats, at most 12. */
const opensOf = (v) => (Array.isArray(v) ? [...new Set(v.map((x) => String(x).toLowerCase()).filter((x) => /^\.[a-z0-9]{1,8}$/.test(x)))].slice(0, 12) : []);
const cut = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

/** The Sqiril site's address: SQIRIL_CLOUD_API if set (https, or http on this computer, for tests and for people who run their own site), else the public one. */
export function cloudApi() {
  const raw = String(process.env.SQIRIL_CLOUD_API || '').trim() || DEFAULT_CLOUD_API;
  let u; try { u = new URL(raw); } catch { throw new Error('SQIRIL_CLOUD_API is not a web address.'); }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (u.username || u.password || u.search || u.hash || (u.protocol !== 'https:' && !(u.protocol === 'http:' && local))) throw new Error('The Sqiril site must be on an https address (http only on this computer).');
  if (!u.pathname.endsWith('/')) u.pathname += '/';
  return u.toString();
}

/** The address of a list on the Sqiril site: apps-index.json, guides-index.json or mcp-servers-index.json. */
export function indexUrl(kind = 'app') { return new URL(`${kindOf(kind).plural}-index.json`, cloudApi()).toString(); }

/** The bytes at a web address, up to `max`; throws a plain sentence on a failure or a larger file. */
async function getBytes(url, max, what) {
  let res;
  try { res = await fetch(url, { signal: AbortSignal.timeout(LIMITS.fetchMs), redirect: 'follow', headers: { 'user-agent': 'sqiril-copilot' } }); }
  catch { throw new Error(`Could not reach the apps list to get ${what}. Check your internet connection and try again.`); }
  if (res.status === 404) throw new Error(`${what[0].toUpperCase()}${what.slice(1)} is not published yet.`);
  if (!res.ok) throw new Error(`The apps list answered ${res.status} for ${what}.`);
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > max) throw new Error(`${what} is larger than ${Math.round(max / 1024)} KB, so it was not downloaded.`);
  const chunks = []; let n = 0;
  for await (const c of res.body) { n += c.length; if (n > max) throw new Error(`${what} is larger than ${Math.round(max / 1024)} KB, so it was not downloaded.`); chunks.push(c); }
  return Buffer.concat(chunks);
}

/** An MCP server's `server` from the list, kept to what it can hold: { url } (https) or { command, args }, with no environment values. null if it is neither. The
 *  full rules (no shell, no loader variables) are applied when it is previewed or added (catalog.js). */
function serverOf(v) {
  if (!v || typeof v !== 'object') return null;
  if (typeof v.url === 'string' && !v.command) return /^https:\/\/[^\s"'<>]{3,300}$/.test(v.url.trim()) ? { url: v.url.trim() } : null;
  if (typeof v.command !== 'string' || !v.command.trim() || v.command.length > 200) return null;
  const args = Array.isArray(v.args) ? v.args.slice(0, 20).map((a) => String(a).slice(0, 300)) : [];
  return { command: v.command.trim(), args };
}

/** The list's entries, cleaned: anything malformed is left out. A returned `url` always lies on the same site as the list. An MCP server that is only a pointer
 *  carries its `server` instead of a download (no url, sha256 or size). */
export function cleanIndex(raw, base, kind = 'app') {
  const K = kindOf(kind), out = [], seen = new Set();
  for (const e of (Array.isArray(raw?.[K.plural]) ? raw[K.plural] : []).slice(0, LIMITS.apps)) {
    try {
      const id = String(e?.id ?? ''), version = String(e?.version ?? '');
      if (!K.idRe.test(id) || !VERSION_RE.test(version) || seen.has(id)) continue;
      const server = kind === 'plugin' && e?.server !== undefined ? serverOf(e.server) : null;
      if (kind === 'plugin' && e?.server !== undefined && !server) continue;
      const sha256 = server ? '' : String(e?.sha256 ?? '').toLowerCase();
      if (!server && !/^[0-9a-f]{64}$/.test(sha256)) continue;
      const url = server ? new URL(base) : new URL(String(e?.url ?? ''), base);
      if (!server && (url.host !== new URL(base).host || url.protocol !== new URL(base).protocol || url.username || url.password)) continue;
      const size = server ? 0 : Number(e?.size) || 0;
      if (size < 0 || size > LIMITS.zip) continue;
      let icon = ''; try { icon = e.icon ? iconFromDataUrl(e.icon) : ''; } catch { icon = ''; }
      const home = String(e?.homepage ?? '').trim();
      seen.add(id);
      out.push({ id, name: cut(e?.name, 60) || id, version, description: cut(e?.description, 300), author: cut(e?.author, 60), license: cut(e?.license, 40), homepage: /^https:\/\/[^\s"'<>]{3,200}$/.test(home) ? home : '', icon, ...(server ? { server } : { url: url.toString() }), sha256, size, minSqirilVersion: VERSION_RE.test(String(e?.minSqirilVersion ?? '')) ? String(e.minSqirilVersion) : '', ...(e?.toolsOnly === true ? { toolsOnly: true } : {}), ...(opensOf(e?.opens).length ? { opens: opensOf(e.opens) } : {}) });
    } catch { /* a malformed entry is left out */ }
  }
  return out;
}

/** The items listed as Coming soon (no release yet), cleaned: a name, a description and an icon (only a real SVG or PNG data address), and a repository address only when it is https. */
export function cleanSoon(raw, kind = 'app') {
  const K = kindOf(kind), out = [], seen = new Set();
  for (const e of (Array.isArray(raw?.soon) ? raw.soon : []).slice(0, LIMITS.apps)) {
    const id = String(e?.id ?? '');
    if (!K.idRe.test(id) || seen.has(id)) continue;
    const home = String(e?.homepage ?? '').trim();
    seen.add(id);
    let icon = ''; try { icon = e?.icon ? iconFromDataUrl(e.icon) : ''; } catch { icon = ''; }
    out.push({ id, name: cut(e?.name, 60) || id, description: cut(e?.description, 300), author: cut(e?.author, 60), icon, homepage: /^https:\/\/[^\s"'<>]{3,200}$/.test(home) ? home : '', ...(opensOf(e?.opens).length ? { opens: opensOf(e.opens) } : {}) });
  }
  return out;
}

// Nothing of a list is kept between reads: every read asks the site, so what is shown is what is published now, never an old copy (and a site that
// cannot be reached is an error to show, not a list from before). Reads made at the same moment share one request, so a page that wants the list
// twice (the apps and the coming soon) asks once.
const inflight = new Map();

/** One kind's list as the site has it right now: { items, soon }. Throws a plain sentence when the site cannot be read. */
export function read({ kind = 'app' } = {}) {
  const K = kindOf(kind), url = indexUrl(kind), key = `${kind} ${url}`;
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    const what = `the ${K.plural === 'apps' ? 'apps' : K.label + 's'} list`;
    const buf = await getBytes(url, LIMITS.index, what);
    let json; try { json = JSON.parse(buf.toString('utf8')); } catch { throw new Error(`The ${what.slice(4)} is not readable.`); }
    return { items: cleanIndex(json, url, kind), soon: cleanSoon(json, kind) };
  })().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/** Every item of one kind (apps by default) on its list, read now. */
export async function list({ kind = 'app' } = {}) { return (await read({ kind })).items; }

/** The items of one kind that are listed but not released yet, read now. */
export async function soon({ kind = 'app' } = {}) { return (await read({ kind })).soon; }

/** A name inside a zip that is safe to write: plain, relative, no "..", no backslash, no hidden control characters. */
const safeName = (n) => n.length > 0 && n.length <= 200 && !n.endsWith('/') && !/[\\\0-\x1f]/.test(n) && !n.startsWith('/') && !/^[A-Za-z]:/.test(n) && !n.split('/').some((p) => p === '' || p === '.' || p === '..');

/** Download one item (an app by default) into a new folder in the temp area. Returns { dir, entry, cleanup }. Throws a plain sentence if any check fails. */
export async function download(id, { kind = 'app' } = {}) {
  const K = kindOf(kind);
  const entry = (await list({ kind })).find((a) => a.id === id);
  if (!entry) throw new Error(`That ${K.label} is not on the ${K.label}s list.`);
  const zip = await getBytes(entry.url, LIMITS.zip, `${entry.name} ${entry.version}`);
  const sha = crypto.createHash('sha256').update(zip).digest('hex');
  if (sha !== entry.sha256) throw new Error(`${entry.name} did not match the fingerprint on the apps list, so it was not installed. Try again later; if it keeps happening the list or the file has been changed.`);
  const files = unzip(zip, (n) => !n.endsWith('/')), names = Object.keys(files); // a folder entry in the zip is just a folder: skipped
  if (!names.length) throw new Error(`${entry.name} is not a readable zip file.`);
  if (names.length > LIMITS.files) throw new Error(`${entry.name} has more than ${LIMITS.files} files.`);
  let total = 0;
  for (const n of names) {
    if (!safeName(n)) throw new Error(`${entry.name} contains a file name that is not allowed (${JSON.stringify(n.slice(0, 60))}), so it was not installed.`);
    if (!files[n]) throw new Error(`${entry.name} has a damaged file.`);
    total += files[n].length;
  }
  if (total > LIMITS.unpacked) throw new Error(`${entry.name} is larger than ${LIMITS.unpacked / 1024 / 1024} MB once unpacked.`);
  if (!files[K.top]) throw new Error(`${entry.name} has no ${K.top} at the top of the zip.`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), kind === 'app' ? 'sqiril-app-' : 'sqiril-item-'));
  const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
  try {
    for (const n of names) { const f = path.join(dir, ...n.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, files[n]); }
  } catch (e) { cleanup(); throw e; }
  return { dir, entry, cleanup };
}
