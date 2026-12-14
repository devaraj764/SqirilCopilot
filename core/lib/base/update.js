// Is there a newer Sqiril Copilot (on GitHub Releases, or npm if GitHub cannot be asked)? The core only tells; the user runs the command (a running program does not replace itself).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const PKG = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'package.json'), 'utf8'));
export const version = () => PKG.version;

/** "0.2.1" -> [0, 2, 1] (a pre-release tag sorts below the same number without one). */
const parse = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-(.+))?/.exec(String(v || '')); return m ? { n: [+m[1], +m[2], +m[3]], pre: m[4] || '' } : null; };
export function compareVersions(a, b) {
  const x = parse(a), y = parse(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] - y.n[i];
  return x.pre === y.pre ? 0 : !x.pre ? 1 : !y.pre ? -1 : x.pre < y.pre ? -1 : 1;
}

const REPO = 'devaraj764/SqirilCopilot';
export const RELEASE_FILE = `https://github.com/${REPO}/releases/latest/download/sqiril-copilot.tgz`;
// On npm, a beta build follows the "beta" tag, a normal build the "latest" tag.
const TAG = /-/.test(PKG.version) ? 'beta' : 'latest';
// Installed with the one-line installer? Then Node.js is its own private copy and there may be no npm on the user's PATH, so the
// update command is the installer again. Installed by hand with npm, it is the npm command.
const SITE = 'https://devaraj764.github.io/sqiril-copilot-site';
export function updateCommand(execPath = process.execPath, platform = process.platform) {
  const win = platform === 'win32';
  const mine = win ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Sqiril', 'node') : path.join(os.homedir(), '.sqiril-copilot', 'node');
  const norm = (p) => path.resolve(p).toLowerCase();
  const own = norm(execPath).startsWith(norm(mine) + path.sep);
  if (!own) return `npm install -g ${RELEASE_FILE}`;
  return win ? `irm ${SITE}/install.ps1 | iex` : `curl -fsSL ${SITE}/install.sh | sh`;
}

const state = { status: 'idle', current: PKG.version, latest: null, received: 0, total: 0, error: '', checked: 0, kind: 'npm', canInstall: false, command: updateCommand() };
export const get = () => ({ ...state });

const asJson = async (url) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(10000), headers: { accept: 'application/json' } });
  return { status: r.status, ok: r.ok, json: r.ok ? await r.json() : null };
};
/** The newest release: GitHub first (what the installer uses), npm if GitHub cannot be asked. Null when there is none. */
async function newest() {
  try {
    const g = await asJson(`https://api.github.com/repos/${REPO}/releases/latest`);
    if (g.ok && g.json?.tag_name) return { version: String(g.json.tag_name).replace(/^v/, ''), name: g.json.name || `${PKG.name} ${g.json.tag_name}`, notes: String(g.json.body || ''), page: g.json.html_url || `https://github.com/${REPO}/releases` };
    if (g.status === 404) return null; // no release yet
  } catch { /* offline or rate-limited: try npm */ }
  const n = await asJson(`https://registry.npmjs.org/${PKG.name.replace('/', '%2F')}/${TAG}`);
  if (n.status === 404) return null;
  if (!n.ok) throw new Error(`npm answered ${n.status}`);
  return { version: n.json.version, name: `${PKG.name} ${n.json.version}`, notes: String(n.json.description || ''), page: `https://www.npmjs.com/package/${PKG.name}` };
}

export async function check() {
  state.status = 'checking'; state.error = '';
  try {
    const n = await newest();
    if (!n) { state.status = 'none'; state.latest = null; }
    else {
      state.latest = { ...n, asset: null };
      state.status = compareVersions(n.version, PKG.version) > 0 ? 'available' : 'none';
    }
  } catch (e) { state.status = 'error'; state.error = String(e.message || e); }
  state.checked = Date.now();
  return get();
}
