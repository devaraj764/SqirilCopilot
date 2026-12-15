// Is there a newer Sqiril Copilot on GitHub Releases? The core only tells; the user runs the command (a running program does not replace itself).
import fs from 'node:fs';
import path from 'node:path';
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
// Updating is the installer run again: it works the same on every system, with or without a Node.js of the user's own.
export const SITE = 'https://devaraj764.github.io/sqiril-copilot-site';
export function installerCommand(platform = process.platform) {
  return platform === 'win32' ? `irm ${SITE}/install.ps1 | iex` : `curl -fsSL ${SITE}/install.sh | sh`;
}
/** What the user types to update (the command runs the installer, then restarts it). */
export const updateCommand = () => 'sqiril-copilot update';

const state = { status: 'idle', current: PKG.version, latest: null, received: 0, total: 0, error: '', checked: 0, kind: 'github', canInstall: false, command: updateCommand() };
export const get = () => ({ ...state });

/** The newest release on GitHub. Null when there is none yet. */
async function newest() {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { signal: AbortSignal.timeout(10000), headers: { accept: 'application/vnd.github+json' } });
  if (r.status === 404) return null; // no release yet
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  const j = await r.json();
  if (!j?.tag_name) return null;
  return { version: String(j.tag_name).replace(/^v/, ''), name: j.name || `Sqiril Copilot ${j.tag_name}`, notes: String(j.body || ''), page: j.html_url || `https://github.com/${REPO}/releases` };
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
