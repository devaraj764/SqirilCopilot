// Is there a newer Sqiril Copilot on npm? The core only tells; the user runs the command (a running program does not replace itself).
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

// A beta build follows the "beta" tag, a normal build the "latest" tag.
const TAG = /-/.test(PKG.version) ? 'beta' : 'latest';
const state = { status: 'idle', current: PKG.version, latest: null, received: 0, total: 0, error: '', checked: 0, kind: 'npm', canInstall: false, command: `npm install -g ${PKG.name}@${TAG}` };
export const get = () => ({ ...state });

export async function check() {
  state.status = 'checking'; state.error = '';
  try {
    const r = await fetch(`https://registry.npmjs.org/${PKG.name.replace("/", "%2F")}/${TAG}`, { signal: AbortSignal.timeout(10000), headers: { accept: 'application/json' } });
    if (r.status === 404) { state.status = 'none'; state.latest = null; }
    else if (!r.ok) throw new Error(`npm answered ${r.status}`);
    else {
      const j = await r.json();
      state.latest = { version: j.version, name: `${PKG.name} ${j.version}`, notes: String(j.description || ''), page: `https://www.npmjs.com/package/${PKG.name}`, asset: null };
      state.status = compareVersions(j.version, PKG.version) > 0 ? 'available' : 'none';
    }
  } catch (e) { state.status = 'error'; state.error = String(e.message || e); }
  state.checked = Date.now();
  return get();
}
