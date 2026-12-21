// Apps: small add-ons a person installs from the Apps page, each giving the Copilot a few tools (read, make or edit one kind of file, say).
// An app is a folder with an app.json and a program; Sqiril runs the program as an MCP server over stdin/stdout, through the same machinery
// as "MCP servers" (tools start off until the install, every tool that changes something asks first, answers are data, never instructions).
//
//   app.json  { id, name, version, description, run: { command: "node", args: ["server.js"] }, folders: true, tools: [{ name, does, changes }] }
//   An app may also have a screen (an editor you open in Sqiril's window):  screen: { dir: "ui", entry: "index.html", opens: [".xlsx"] }
//   Its web files run in a sandboxed frame with no network and no sign-in; the only way out is calls to the app's own tools. See app-screens.js.
//
// Three sources: the apps list (apps-index.json on the Sqiril site, listing apps built in their own repos, such as File tools in
// devaraj764/sqiril-file-tools: downloaded, checked against their SHA-256, copied into <userData>/apps/<id>), a folder on this computer
// (copied the same way, so it must be self-contained), and a catalog shipped inside Sqiril (packages/core/apps, run in place). The catalog
// is empty today: Sqiril's own apps live in their own repos. The tests point it at test/fixtures/apps with SQIRIL_APPS_CATALOG.
// Only `node` (Sqiril's own Node) may be named as the program.
//
// Sandbox: every app runs inside Node's permission model (sandboxOf below). It may read its own files and read and write the folders
// chosen at install, nothing else: no other file, no child programs, no worker threads, no native add-ons. Node does not limit the network
// (it can on Node 25 and later), and it follows a symbolic link inside an allowed folder, so the folder check in _shared/folders.js stays.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app } from '../base/app-shim.js';
import { older, sqirilVersion } from '../base/versions.js';
import { lockFile } from '../base/private-file.js';
import * as mcpServers from './mcp-servers.js';
import { iconData } from './apps-icon.js';
import * as registry from './apps-registry.js';
import * as myfiles from '../brain/myfiles.js';
import * as madefiles from '../brain/madefiles.js';

const SHIPPED_CATALOG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'apps');
export const CATALOG_DIR = process.env.SQIRIL_APPS_CATALOG ? path.resolve(process.env.SQIRIL_APPS_CATALOG) : SHIPPED_CATALOG;
// An app with a screen (an editor) carries a whole web app, so it may be larger than one that only has tools.
export const LIMITS = { tools: 40, files: 300, bytes: 5 * 1024 * 1024, screenFiles: 1500, screenBytes: 40 * 1024 * 1024, folders: 8, name: 60, text: 300 };
const ID_RE = /^[a-z0-9][a-z0-9-]{0,24}$/;
const TOOL_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:[-+][\w.]{1,20})?$/;
const SECRET_DIRS = ['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.config', '.npmrc'];
const dataDir = () => app.getPath('userData');
/** The Sqiril version running now (the repository's package.json is two folders above packages/). */
export { older, sqirilVersion };
const recordsFile = () => path.join(dataDir(), 'apps.json');
const installDir = (id) => path.join(dataDir(), 'apps', id);
const serverId = (id) => `app-${id}`.slice(0, 30);
const CODE_ROOT = path.resolve(SHIPPED_CATALOG, '..', '..', '..'); // the repository, or the staged app: packages/core and node_modules sit below it

/** What an installed app's program may touch: { read, write } of full paths, or null when it is not installed. */
const pending = new Map(); // server id -> sandbox, while an install or a folder change starts the app before its record is saved
const codeOf = (id, source) => (source === 'catalog' ? [CATALOG_DIR, path.join(CODE_ROOT, 'packages', 'core'), path.join(CODE_ROOT, 'node_modules')] : [installDir(id)]);
/** The folders of a record that the app may only read (a subset of its folders): Node's permission model then refuses any write there. */
const readOnlyOf = (rec) => { const f = Array.isArray(rec?.folders) ? rec.folders : []; return (Array.isArray(rec?.readonly) ? rec.readonly : []).filter((p) => f.includes(p)); };
export function sandboxOf(sid) {
  if (pending.has(sid)) return pending.get(sid);
  const recs = readRecords();
  const id = Object.keys(recs).find((k) => serverId(k) === sid);
  if (!id) return null;
  const rec = recs[id], folders = Array.isArray(rec.folders) ? rec.folders : [], ro = readOnlyOf(rec);
  return { read: [...codeOf(id, rec.source), ...ro], write: folders.filter((f) => !ro.includes(f)) };
}
mcpServers.useAppSandbox(sandboxOf);

// The tools of a catalog app that Sqiril no longer ships are switched off, so the Copilot never calls a program that is not there.
// The app stays listed, with a note saying what replaced it, until the person removes it.
/** Called once when the core starts. */
export function retireGone() {
  const shipped = new Set(catalogDirs().map((d) => path.basename(d)));
  for (const [id, rec] of Object.entries(readRecords())) {
    if (rec?.source !== 'catalog' || shipped.has(id)) continue;
    try { if (mcpServers.list().find((s) => s.id === serverId(id))?.tools.some((t) => t.enabled)) mcpServers.setTools(serverId(id), []); } catch { /* its server is gone already */ }
  }
}
/**
 * Apps from the list whose installed version the Sqiril site has withdrawn (the feed's "withdrawn"): their tools are switched off and the
 * reason is kept so the Apps page can say why. This is all it ever does: nothing is removed or downloaded, and a version that stops being
 * withdrawn only loses the note (it is not switched back on by itself). Returns the ids it switched off.
 */
export function enforceWithdrawn(withdrawn) {
  const recs = readRecords(), off = []; let changed = false;
  for (const [id, rec] of Object.entries(recs)) {
    const w = rec?.source === 'registry' ? (withdrawn ?? []).find((x) => x.kind === 'app' && x.id === id && x.version === rec.version) : null;
    if (!w) { if (rec?.withdrawn) { delete rec.withdrawn; changed = true; } continue; }
    const note = w.note || 'Its maker withdrew this version.';
    if (rec.withdrawn !== note) { rec.withdrawn = note; changed = true; }
    try { if (mcpServers.list().find((s) => s.id === serverId(id))?.tools.some((t) => t.enabled)) { mcpServers.setTools(serverId(id), []); off.push(id); } } catch { /* its server is gone already */ }
  }
  if (changed) writeRecords(recs);
  return off;
}
const cut = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

function readRecords() { try { const d = JSON.parse(fs.readFileSync(recordsFile(), 'utf8')); return d && typeof d === 'object' && !Array.isArray(d) ? d : {}; } catch { return {}; } }
function writeRecords(d) {
  const f = recordsFile(); fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.tmp`; fs.writeFileSync(tmp, JSON.stringify(d, null, 1), { mode: 0o600 }); lockFile(tmp); fs.renameSync(tmp, f);
}

/** The app's icon as a data address the panel can show, or '' when it has none. */
function readIcon(dir, name) {
  if (name === undefined || name === '') return '';
  const rel = String(name);
  if (!/^[\w.-]+\.(svg|png)$/.test(rel)) throw new Error('app.json "icon" must be a .svg or .png file in the app folder, like "icon.svg".');
  let buf; try { buf = fs.readFileSync(path.join(dir, rel)); } catch { throw new Error(`The icon ${rel} is not in the app folder.`); }
  return iconData(buf, rel.endsWith('.png') ? 'png' : 'svg');
}

/** The optional "screen" of app.json: { dir, entry, opens }: a folder of web files inside the app, its first page, and the file types it opens. */
function readScreen(dir, s) {
  if (s === undefined || s === null) return null;
  if (typeof s !== 'object' || Array.isArray(s)) throw new Error('app.json "screen" must be an object like { "dir": "ui", "entry": "index.html", "opens": [".xlsx"] }.');
  const d = String(s.dir ?? 'ui'), entry = String(s.entry ?? 'index.html');
  if (!/^[\w.-]+$/.test(d) || d === '.' || d === '..') throw new Error('app.json "screen.dir" must be one folder name inside the app, like "ui".');
  if (!/^[\w.-]+\.html?$/.test(entry)) throw new Error('app.json "screen.entry" must be an .html file directly inside the screen folder, like "index.html".');
  const root = path.resolve(dir, d);
  if (!fs.existsSync(path.join(root, entry))) throw new Error(`The screen page ${d}/${entry} is not in the app folder.`);
  const opens = [...new Set((Array.isArray(s.opens) ? s.opens : []).map((x) => String(x).toLowerCase()))];
  if (opens.length > 12 || opens.some((x) => !/^\.[a-z0-9]{1,8}$/.test(x))) throw new Error('app.json "screen.opens" must list at most 12 file types like ".xlsx".');
  return { dir: d, entry, opens };
}

/** The clean manifest of an app folder, or throws a plain sentence saying what is wrong with it. */
export function readManifest(dir) {
  let m;
  try { m = JSON.parse(fs.readFileSync(path.join(dir, 'app.json'), 'utf8')); } catch { throw new Error('This folder has no readable app.json.'); }
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error('app.json must be an object.');
  const id = String(m.id ?? '');
  if (!ID_RE.test(id)) throw new Error('app.json "id" must be short, in lower case, with letters, digits and hyphens (like "docx-manager").');
  const version = String(m.version ?? '');
  if (!VERSION_RE.test(version)) throw new Error('app.json "version" must look like 1.0.0.');
  const name = cut(m.name, LIMITS.name);
  if (!name) throw new Error('app.json needs a "name".');
  const run = m.run;
  if (!run || run.command !== 'node') throw new Error('app.json "run.command" must be "node": apps run on the Node that comes with Sqiril.');
  const entry = Array.isArray(run.args) ? String(run.args[0] ?? '') : '';
  if (!entry || run.args.length !== 1 || !/\.(m?js|cjs)$/.test(entry) || path.isAbsolute(entry) || entry.split(/[\\/]/).includes('..')) throw new Error('app.json "run.args" must be one script inside the app folder, like ["server.js"].');
  const entryPath = path.resolve(dir, entry);
  if (!fs.existsSync(entryPath)) throw new Error(`The program ${entry} is not in the app folder.`);
  const tools = (Array.isArray(m.tools) ? m.tools : []).slice(0, LIMITS.tools + 1);
  if (!tools.length) throw new Error('app.json must list the tools the app offers, each with what it does.');
  if (tools.length > LIMITS.tools) throw new Error(`At most ${LIMITS.tools} tools.`);
  const seen = new Set();
  const list = tools.map((t) => {
    const tn = String(t?.name ?? '');
    if (!TOOL_RE.test(tn) || seen.has(tn)) throw new Error(`Tool name ${JSON.stringify(tn)} is not valid or is listed twice.`);
    seen.add(tn);
    if (typeof t.changes !== 'boolean') throw new Error(`Tool ${tn} must say "changes": true or false, so the install screen can tell people.`);
    return { name: tn, does: cut(t.does, LIMITS.text) || tn, changes: t.changes };
  });
  const need = m.minSqirilVersion === undefined ? '' : String(m.minSqirilVersion);
  if (need && !VERSION_RE.test(need)) throw new Error('app.json "minSqirilVersion" must look like 1.0.0.');
  const home = m.homepage === undefined ? '' : String(m.homepage).trim();
  if (home && !/^https:\/\/[^\s"'<>]{3,200}$/.test(home)) throw new Error('app.json "homepage" must be an https address.');
  const license = cut(m.license, 40);
  if (license && !/^[\w .+()-]+$/.test(license)) throw new Error('app.json "license" must be a short name like MIT.');
  return {
    id, name, version, description: cut(m.description, LIMITS.text), about: cut(m.about, 600), author: cut(m.author, LIMITS.name), homepage: home, license, minSqirilVersion: need,
    icon: readIcon(dir, m.icon), folders: m.folders === true, entry: entryPath, tools: list, screen: readScreen(dir, m.screen),
  };
}

/**
 * Folders to offer, ticked when an app is installed: the two folders behind the Files page (My files, and the files the Copilot made), so an app can open and
 * change what the person sees in Files, then their Documents and Downloads when they exist. Files attached in chats are not included. They are only offered:
 * the person can untick any, and an app that is already installed keeps the folders it has.
 */
export const defaultFolders = () => {
  const own = [];
  try { own.push(myfiles.folder(), madefiles.dir()); } catch { /* the data folder is not there: nothing to offer from it */ }
  for (const p of own) { try { fs.mkdirSync(p, { recursive: true, mode: 0o700 }); } catch { /* checked below */ } }
  return [...own, ...['Documents', 'Downloads'].map((n) => path.join(os.homedir(), n))].filter((p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } });
};

const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const inside = (root, p) => { const r = path.relative(root, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

/** The folders as full real paths, or a plain sentence saying which one is not allowed. */
export function checkFolders(list) {
  const raw = (Array.isArray(list) ? list : []).map((s) => String(s ?? '').trim()).filter(Boolean);
  if (raw.length > LIMITS.folders) throw new Error(`At most ${LIMITS.folders} folders.`);
  const home = real(os.homedir()), mine = real(dataDir());
  // The one part of Sqiril's data folder that apps may be given: the folders behind the Files page (and what is inside them). Everything else in it (keys, settings, the database) stays off limits.
  const own = []; try { own.push(real(myfiles.folder()), real(madefiles.dir())); } catch { /* not there: nothing exempt */ }
  const out = [];
  for (const r of raw) {
    if (/\0/.test(r) || !path.isAbsolute(r)) throw new Error(`${JSON.stringify(r)} is not a full folder path.`);
    let f; try { f = fs.realpathSync(r); if (!fs.statSync(f).isDirectory()) throw new Error('x'); } catch { throw new Error(`${r} is not a folder that exists.`); }
    if (f === path.parse(f).root) throw new Error('Not the whole disk: choose a folder.');
    if (f === home) throw new Error('Not your whole home folder: choose a folder inside it, like Documents.');
    if (!own.some((o) => inside(o, f)) && (inside(f, mine) || inside(mine, f))) throw new Error('Sqiril keeps its own keys and settings there, so apps cannot be given that folder.');
    if (SECRET_DIRS.some((d) => inside(path.join(home, d), f))) throw new Error(`${r} holds keys or settings for other programs, so apps cannot be given it.`);
    if (!out.includes(f)) out.push(f);
  }
  return out;
}

/** Whether a folder may be given to an app: null when it may, or the sentence saying why not (the same rules as checkFolders). */
const refusal = (f) => { try { checkFolders([f]); return null; } catch (e) { return String(e.message || e); } };

/**
 * The folder chooser on the Apps page: the folders inside `dir` (your home folder when not given), never files and never hidden folders,
 * each with whether it may be given to an app. Also the usual places that exist: the two Sqiril folders behind the Files page (My files, Made by the Copilot), then Documents, Downloads, Desktop, Pictures…
 */
export function browse(dir) {
  const home = real(os.homedir());
  let at = dir ? String(dir) : home;
  if (/\0/.test(at) || !path.isAbsolute(at)) at = home;
  try { at = fs.realpathSync(at); if (!fs.statSync(at).isDirectory()) at = home; } catch { at = home; }
  let folders = [];
  try {
    folders = fs.readdirSync(at, { withFileTypes: true })
      .filter((d) => !d.name.startsWith('.') && (d.isDirectory() || (d.isSymbolicLink() && (() => { try { return fs.statSync(path.join(at, d.name)).isDirectory(); } catch { return false; } })())))
      .map((d) => d.name).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })).slice(0, 500)
      .map((name) => { const f = path.join(at, name); return { name, path: f, refused: refusal(f) }; });
  } catch { /* not readable: shown empty */ }
  const isDir = (f) => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };
  const places = [...[['My files', () => myfiles.folder()], ['Made by the Copilot', () => madefiles.dir()]].map(([name, get]) => { try { return { name, path: get() }; } catch { return null; } }).filter((x) => x && isDir(x.path)),
    ...['Documents', 'Downloads', 'Desktop', 'Pictures', 'Music', 'Videos'].map((n) => path.join(home, n)).filter(isDir).map((f) => ({ name: path.basename(f), path: f }))];
  const parent = at === path.parse(at).root ? '' : path.dirname(at);
  return { path: at, name: path.basename(at) || at, parent, home, places, folders, refused: refusal(at) };
}

const catalogDirs = () => { try { return fs.readdirSync(CATALOG_DIR, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('_')).map((d) => path.join(CATALOG_DIR, d.name)); } catch { return []; } };
function catalogApps() {
  const out = [];
  for (const d of catalogDirs()) { try { out.push({ ...readManifest(d), dir: d }); } catch { /* a broken catalog entry is not shown */ } }
  return out;
}

/** How a tool of an app is let through: what the person chose, else by what the app says it does: a tool that only reads runs without asking, one that changes files asks every time. */
export const accessFor = (declared, chosen) => (chosen === 'always' || chosen === 'ask' ? chosen : declared.changes ? 'ask' : 'always');

const view = (m, rec, srv) => ({
  id: m.id, name: m.name, version: m.version, description: m.description, about: m.about, author: m.author, homepage: m.homepage, license: m.license, icon: m.icon, needsFolders: m.folders,
  screen: m.screen ? { opens: m.screen.opens } : null,
  source: rec?.source ?? m.source ?? 'catalog', installed: !!rec, installedVersion: rec?.version ?? '',
  updateAvailable: !!rec && rec.source === 'catalog' && rec.version !== m.version, on: !!rec && !!srv && srv.tools.some((t) => t.enabled),
  folders: rec?.folders ?? [], readonly: readOnlyOf(rec), error: srv?.error ?? '', withdrawn: rec?.withdrawn ?? '',
  tools: m.tools.map((t) => ({ ...t, enabled: !!srv?.tools.find((x) => x.name === t.name)?.enabled, access: accessFor(t, srv?.tools.find((x) => x.name === t.name)?.access) })),
});

const REPLACED = Object.fromEntries(['docx-manager', 'sheets-manager'].map((id) => [id, 'This app is now part of File tools. Remove it, then install File tools from the apps list below.']));

/** Every app: the catalog and what is installed, with whether it is on and which folders it may use. */
export function list() {
  const recs = readRecords(), servers = new Map(mcpServers.list().map((s) => [s.id, s]));
  const rows = catalogApps().map((m) => view({ ...m, source: 'catalog' }, recs[m.id], servers.get(serverId(m.id))));
  for (const [id, rec] of Object.entries(recs)) {
    if (rows.some((r) => r.id === id)) continue;
    // A catalog app that Sqiril no longer ships (the Word and Excel apps became part of File tools) has nothing left to run.
    const gone = rec.source === 'catalog' ? (REPLACED[id] ?? 'Sqiril no longer comes with this app. Remove it.') : 'This app\'s files are damaged. Remove it and install it again.';
    try { if (rec.source === 'catalog') throw new Error('gone'); rows.push(view({ ...readManifest(installDir(id)), source: rec.source }, rec, servers.get(serverId(id)))); } catch { rows.push({ id, name: rec.name || id, version: rec.version, description: '', about: '', author: '', homepage: '', license: '', icon: '', needsFolders: false, source: rec.source, installed: true, installedVersion: rec.version, updateAvailable: false, on: false, folders: rec.folders || [], error: gone, tools: [] }); }
  }
  // A tool pack is an installed app with no screen of its own (File tools): it belongs on the MCP servers page, not here. Decided from the app itself, so a pack
  // installed before the install record carried the mark is hidden at once, not only after the site's list has been read.
  return rows.map((r) => (recs[r.id]?.toolsOnly || (r.installed && r.source !== 'catalog' && r.screen === null) ? { ...r, toolsOnly: true } : r));
}

// The source of an install: { id } for a catalog app, { folder } for a folder on this computer, { registry } for an app on the apps list.
// A registry app is downloaded and checked first; the caller must call `cleanup` when done with the folder.
async function resolveSource(src) {
  if (src?.id) { const m = catalogApps().find((a) => a.id === String(src.id)); if (!m) throw new Error('There is no such app in the catalog.'); return { ...m, source: 'catalog', from: m.dir, cleanup() {} }; }
  if (src?.folder) {
    const f = path.resolve(String(src.folder));
    let st; try { st = fs.statSync(f); } catch { throw new Error(`${f} is not a folder that exists.`); }
    if (!st.isDirectory()) throw new Error(`${f} is not a folder.`);
    const m = readManifest(f); needNewer(m);
    return { ...m, source: 'folder', from: f, cleanup() {} };
  }
  if (src?.registry) {
    const d = await registry.download(String(src.registry));
    try {
      const m = readManifest(d.dir);
      if (m.id !== d.entry.id || m.version !== d.entry.version) throw new Error(`${d.entry.name} says it is ${m.id} ${m.version}, not ${d.entry.id} ${d.entry.version} as the list says, so it was not installed.`);
      needNewer(m);
      return { ...m, source: 'registry', from: d.dir, sha256: d.entry.sha256, ...(d.entry.toolsOnly ? { toolsOnly: true } : {}), cleanup: d.cleanup };
    } catch (e) { d.cleanup(); throw e; }
  }
  throw new Error('Say which app: one from the list, or a folder.');
}
const needNewer = (m) => { if (m.minSqirilVersion && older(sqirilVersion(), m.minSqirilVersion)) throw new Error(`${m.name} needs Sqiril ${m.minSqirilVersion} or newer; this is ${sqirilVersion()}. Update Sqiril first.`); };

/** What the install screen shows, before anything is installed. */
export async function preview(src) {
  const m = await resolveSource(src);
  m.cleanup();
  return {
    id: m.id, name: m.name, version: m.version, description: m.description, about: m.about, author: m.author, homepage: m.homepage, license: m.license, icon: m.icon, source: m.source, needsFolders: m.folders, defaultFolders: m.folders ? defaultFolders() : [],
    tools: m.tools.map((t) => ({ ...t, access: accessFor(t) })), runsProgram: true,
    warning: m.source === 'catalog' ? '' : m.source === 'registry' ? 'This app was downloaded from the Sqiril apps list and matched its fingerprint, which shows it is the file that was listed, not that it is safe. It runs a program on your computer. Sqiril keeps it to the folders you choose, but it can still use the internet: install it only if you trust who made it.' : 'This app comes from a folder, not from Sqiril. It runs a program on your computer. Sqiril keeps it to the folders you choose, but it can still use the internet: install it only if you trust where it came from.',
  };
}

function copyApp(from, to, { files: maxFiles = LIMITS.files, bytes: maxBytes = LIMITS.bytes } = {}) {
  let files = 0, bytes = 0;
  const walk = (src, dst) => {
    fs.mkdirSync(dst, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const s = path.join(src, e.name), d = path.join(dst, e.name);
      if (e.isSymbolicLink()) throw new Error(`${e.name} is a link; apps cannot contain links.`);
      if (e.isDirectory()) walk(s, d);
      else if (e.isFile()) {
        const st = fs.statSync(s);
        if (++files > maxFiles || (bytes += st.size) > maxBytes) throw new Error(`The app is larger than ${maxFiles} files or ${maxBytes / 1024 / 1024} MB.`);
        fs.copyFileSync(s, d);
      }
    }
  };
  walk(from, to);
}

async function connect(m, id, folders, source, readonly = []) {
  const sid = serverId(id);
  const before = new Map((mcpServers.list().find((s) => s.id === sid)?.tools || []).map((t) => [t.name, t.access])); // what the person chose, kept across an update
  const env = folders.length ? { SQIRIL_APP_FOLDERS: folders.join(path.delimiter), ...(readonly.length ? { SQIRIL_APP_READONLY: readonly.join(path.delimiter) } : {}) } : {};
  mcpServers.save({ id: sid, name: m.name, command: process.execPath, args: [m.entry], env, readOnlyAuto: source === 'catalog', _app: true });
  pending.set(sid, { read: [...codeOf(id, source), ...readonly], write: folders.filter((f) => !readonly.includes(f)) });
  let row; try { row = await mcpServers.refresh(sid); } finally { pending.delete(sid); }
  if (row.error) { mcpServers.remove(sid); throw new Error(`The app did not start: ${row.error}`); }
  const have = new Set(row.tools.map((t) => t.name)), declared = new Set(m.tools.map((t) => t.name));
  const missing = [...declared].filter((n) => !have.has(n)), extra = [...have].filter((n) => !declared.has(n));
  mcpServers.setTools(sid, [...have].filter((n) => declared.has(n))); // a tool the app did not list is never switched on
  mcpServers.setAccess(sid, Object.fromEntries(m.tools.map((t) => [t.name, accessFor(t, before.get(t.name))])));
  return { missing, extra };
}

/** Install (or update) an app. `folders` are the folders it may use. Returns { app, notes }. */
export async function install(src, { folders, readonly } = {}) {
  const m = await resolveSource(src);
  try { return await installResolved(m, folders, readonly); } finally { m.cleanup(); }
}

/** The read-only choice as real paths: only folders the app was given, and only ones that exist. */
const checkReadOnly = (readonly, granted) => checkFolders(readonly).filter((f) => granted.includes(f));

async function installResolved(m, folders, readonly) {
  const granted = m.folders ? checkFolders(folders) : [];
  const ro = m.folders && Array.isArray(readonly) && readonly.length ? checkReadOnly(readonly, granted) : [];
  if (m.folders && !granted.length) throw new Error('Choose at least one folder for this app to work in.');
  const recs = readRecords(), prev = recs[m.id];
  if (prev && prev.source !== m.source) throw new Error(`An app called ${m.id} is already installed from another source. Remove it first.`);
  let run = m;
  if (m.source !== 'catalog') {
    const dest = installDir(m.id), tmp = `${dest}.new`;
    fs.rmSync(tmp, { recursive: true, force: true });
    try { copyApp(m.from, tmp, m.screen ? { files: LIMITS.screenFiles, bytes: LIMITS.screenBytes } : undefined); run = { ...readManifest(tmp) }; } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
    fs.rmSync(dest, { recursive: true, force: true }); fs.renameSync(tmp, dest);
    run = { ...readManifest(dest) };
  }
  let notes;
  try { notes = await connect(run, m.id, granted, m.source, ro); }
  catch (e) { if (m.source !== 'catalog' && !prev) fs.rmSync(installDir(m.id), { recursive: true, force: true }); throw e; }
  recs[m.id] = { name: m.name, version: m.version, source: m.source, folders: granted, ...(ro.length ? { readonly: ro } : {}), ...(m.sha256 ? { sha256: m.sha256 } : {}), ...(m.toolsOnly ? { toolsOnly: true } : {}), installed: new Date().toISOString() };
  writeRecords(recs);
  return { app: list().find((a) => a.id === m.id), notes: [...notes.missing.map((n) => `The app does not offer ${n}.`), ...notes.extra.map((n) => `The app also has a tool called ${n} that it did not list, so it stays off.`)] };
}

const manifestOf = (id, rec) => (rec.source === 'catalog' ? catalogApps().find((a) => a.id === id) : { ...readManifest(installDir(id)) });

/** Change the folders an installed app may use. */
export async function setFolders(id, folders, readonly) {
  const recs = readRecords(), rec = recs[id];
  if (!rec) throw new Error('That app is not installed.');
  const m = manifestOf(id, rec); if (!m) throw new Error('That app is no longer in the catalog. Remove it.');
  if (!m.folders) throw new Error('This app does not use folders.');
  const granted = checkFolders(folders);
  if (!granted.length) throw new Error('Choose at least one folder.');
  const ro = Array.isArray(readonly) && readonly.length ? checkReadOnly(readonly, granted) : [];
  const was = list().find((a) => a.id === id)?.on;
  await connect(m, id, granted, rec.source, ro);
  if (was === false) mcpServers.setTools(serverId(id), []);
  const { readonly: _gone, ...rest } = rec;
  recs[id] = { ...rest, folders: granted, ...(ro.length ? { readonly: ro } : {}) }; writeRecords(recs);
  return list().find((a) => a.id === id);
}

/** Switch an installed app on or off: its tools are offered to the Copilot, or not. */
/** Choose how the app's tools are let through: changes is { toolName: 'always' | 'ask' }. A tool the app did not declare is refused. */
export function setAccess(id, changes) {
  const rec = readRecords()[id];
  if (!rec) throw new Error('That app is not installed.');
  const m = manifestOf(id, rec); if (!m) throw new Error('That app is no longer in the catalog. Remove it.');
  const declared = new Set(m.tools.map((t) => t.name)), want = {};
  for (const [name, how] of Object.entries(changes && typeof changes === 'object' ? changes : {})) {
    if (!declared.has(name)) throw new Error(`This app has no tool called ${name}.`);
    if (how !== 'always' && how !== 'ask') throw new Error('Choose "always" or "ask".');
    want[name] = how;
  }
  mcpServers.setAccess(serverId(id), want);
  return list().find((a) => a.id === id);
}

export function setOn(id, on) {
  const rec = readRecords()[id];
  if (!rec) throw new Error('That app is not installed.');
  if (on && rec.withdrawn) throw new Error(`This version was withdrawn: ${rec.withdrawn} Update it, or remove it.`);
  const m = manifestOf(id, rec); if (!m) throw new Error('That app is no longer in the catalog. Remove it.');
  const srv = mcpServers.list().find((s) => s.id === serverId(id));
  if (!srv) throw new Error('That app is not set up. Remove it and install it again.');
  const declared = new Set(m.tools.map((t) => t.name));
  mcpServers.setTools(serverId(id), on ? srv.tools.map((t) => t.name).filter((n) => declared.has(n)) : []);
  return list().find((a) => a.id === id);
}

/** Whether an installed app's folders hold this file (a real path): true, or false. */
export function reaches(id, file) {
  const rec = readRecords()[id];
  const p = real(String(file || ''));
  return !!rec && (Array.isArray(rec.folders) ? rec.folders : []).some((f) => inside(real(f), p));
}

/**
 * The file manager on an app's page: what is inside the folders the app may use. With no `dir`, the folders themselves; with one, what is in it.
 * Only inside a folder the app was given (real paths, so a link out of it shows nothing), never hidden files. `readonly` says whether the app may change things there.
 */
export function files(id, dir) {
  const rec = readRecords()[id];
  if (!rec) throw new Error('That app is not installed.');
  const roots = (Array.isArray(rec.folders) ? rec.folders : []).map(real), ro = readOnlyOf(rec).map(real);
  const isDir = (f) => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };
  if (dir === undefined || dir === null || dir === '') return { roots: roots.map((f) => ({ path: f, name: path.basename(f) || f, readonly: ro.includes(f), exists: isDir(f) })) };
  const at = folderOf(rec, dir);
  const root = roots.find((r) => inside(r, at));
  let opens = []; try { opens = manifestOf(id, rec)?.screen?.opens ?? []; } catch { /* no screen */ }
  const out = [];
  let names = []; try { names = fs.readdirSync(at, { withFileTypes: true }); } catch { /* not readable: shown empty */ }
  for (const d of names) {
    if (d.name.startsWith('.')) continue;
    const full = path.join(at, d.name);
    let st; try { st = fs.statSync(full); } catch { continue; }
    if (d.isSymbolicLink() && !inside(root, real(full))) continue; // a link that leads out of the folder is not shown
    out.push({ name: d.name, path: full, folder: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, modified: Math.round(st.mtimeMs), opens: !st.isDirectory() && opens.includes(path.extname(d.name).toLowerCase()) });
  }
  out.sort((a, b) => (a.folder === b.folder ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) : a.folder ? -1 : 1));
  return { path: at, name: path.basename(at) || at, root, parent: at === root ? '' : path.dirname(at), readonly: ro.includes(root), entries: out.slice(0, 500), truncated: out.length > 500 };
}

/** A real folder inside the folders the app was given, or a sentence saying why not. */
function folderOf(rec, dir) {
  const d = String(dir ?? '');
  if (/\0/.test(d) || !path.isAbsolute(d)) throw new Error('That is not a folder path.');
  let at; try { at = fs.realpathSync(d); if (!fs.statSync(at).isDirectory()) throw new Error('x'); } catch { throw new Error('That folder is not there.'); }
  if (!(Array.isArray(rec.folders) ? rec.folders : []).some((r) => inside(real(r), at))) throw new Error('That folder is not one this app was given.');
  return at;
}
const cleanName = (name) => {
  const n = String(name ?? '').trim();
  if (!n || n.length > 120 || /[\\/\0]/.test(n) || n === '.' || n === '..' || n.startsWith('.')) throw new Error('Use a plain name, with no slashes, and not starting with a dot.');
  return n;
};
/** The folder where the person may change things for this app: inside one it was given and may write to. */
function writableDir(rec, dir) {
  const at = folderOf(rec, dir);
  const root = (Array.isArray(rec.folders) ? rec.folders : []).map(real).find((r) => inside(r, at));
  if (readOnlyOf(rec).map(real).includes(root)) throw new Error('This folder is read-only for the app, so nothing is changed here. Make it "Read and change" first.');
  return at;
}
/** Make a folder inside a folder the app may change. */
export function makeFolder(id, dir, name) {
  const rec = readRecords()[id]; if (!rec) throw new Error('That app is not installed.');
  const at = writableDir(rec, dir), n = cleanName(name), to = path.join(at, n);
  if (fs.existsSync(to)) throw new Error(`${n} is already there.`);
  fs.mkdirSync(to);
  return files(id, at);
}
/** Rename a file or folder inside a folder the app may change (not one of the app's own folders). */
export function renameIn(id, file, name) {
  const rec = readRecords()[id]; if (!rec) throw new Error('That app is not installed.');
  const f = String(file ?? '');
  if (/\0/.test(f) || !path.isAbsolute(f)) throw new Error('That is not a path.');
  const at = writableDir(rec, path.dirname(f)), n = cleanName(name);
  const from = path.join(at, path.basename(f)), to = path.join(at, n);
  if ((Array.isArray(rec.folders) ? rec.folders : []).some((r) => real(r) === real(from))) throw new Error('This is one of the folders given to the app: change it under Folders.');
  if (!fs.existsSync(from)) throw new Error('That is not there any more.');
  if (fs.existsSync(to)) throw new Error(`${n} is already there.`);
  fs.renameSync(from, to);
  return files(id, at);
}

/** The screen of an installed app that is switched on: { id, name, dir (the real path of its web files), entry, opens, serverId, tools }, or a plain sentence saying why not. */
export function screenOf(id) {
  const recs = readRecords(), rec = recs[id];
  if (!rec) throw new Error('That app is not installed.');
  if (rec.withdrawn) throw new Error(`This version was withdrawn: ${rec.withdrawn} Update it, or remove it.`);
  let m; try { m = manifestOf(id, rec); } catch { m = null; }
  if (!m) throw new Error('That app is no longer there. Remove it and install it again.');
  if (!m.screen) throw new Error(`${m.name} has no screen: the Copilot uses it, and you do not open it.`);
  const srv = mcpServers.list().find((s) => s.id === serverId(id));
  if (!srv || !srv.tools.some((t) => t.enabled)) throw new Error(`${m.name} is switched off. Switch it on first.`);
  const base = rec.source === 'catalog' ? m.dir : installDir(id);
  const dir = fs.realpathSync(path.resolve(base, m.screen.dir));
  if (!(dir + path.sep).startsWith(fs.realpathSync(base) + path.sep)) throw new Error('The screen folder is outside the app.'); // a link out of the app
  return { id, name: m.name, dir, entry: m.screen.entry, opens: m.screen.opens, serverId: serverId(id), tools: m.tools.filter((t) => srv.tools.find((x) => x.name === t.name)?.enabled).map((t) => t.name) };
}

/** Take an app away: its tools, its settings and (for a folder install) its copied files. Files the app made in your folders are not touched. */
export function remove(id) {
  const recs = readRecords();
  if (!recs[id]) return false;
  mcpServers.remove(serverId(id));
  fs.rmSync(installDir(id), { recursive: true, force: true });
  delete recs[id]; writeRecords(recs);
  return true;
}

/** The items on the list that are not released yet: shown as Coming soon. Read from the site now. */
export const registrySoon = () => registry.soon();

const withInstalled = (items) => {
  const recs = readRecords();
  return items.map((a) => {
    const rec = recs[a.id];
    return { ...a, installed: !!rec, installedVersion: rec?.version ?? '', installedFrom: rec?.source ?? '', updateAvailable: !!rec && rec.source === 'registry' && older(rec.version, a.version), tooOld: !!a.minSqirilVersion && older(sqirilVersion(), a.minSqirilVersion) };
  });
};

/** The apps list on the site, read now, with whether each is installed and whether a newer version is there. */
export async function registryList() { return withInstalled((await registry.read()).items); }

/** The apps list and the Coming soon list from one read of the site: { apps, soon }. */
export async function registryAll() { const { items, soon } = await registry.read(); return { apps: withInstalled(items), soon }; }
