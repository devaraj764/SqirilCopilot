// Is the Chrome extension Chrome has loaded the one this app ships? A loaded (unpacked) extension never updates by itself, so the app compares.
//   protocol: a whole number the extension reports (ext.info). Raise MAX_PROTOCOL when the extension gains a feature the core relies on, and
//             MIN_PROTOCOL only when an old extension can no longer work with this core. An extension that reports none is protocol 0.
//   version:  the extension's manifest version. Bump it whenever anything in extension/ changes, so the app can tell people to reload it.
import fs from 'node:fs';
import path from 'node:path';

export const MIN_PROTOCOL = 0;
export const MAX_PROTOCOL = 1;

const nums = (v) => String(v || '').split('.').map((n) => parseInt(n, 10) || 0);
export function compare(a, b) {
  const x = nums(a), y = nums(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

/** The version of the extension folder this app ships ('' if it cannot be read). */
export function bundledVersion(dir) {
  try { return String(JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).version || ''); } catch { return ''; }
}

/**
 * info: what ext.info answered ({ version, protocol }), or null when the extension is too old to answer it.
 * state: 'ok' | 'update' (works, a newer one is shipped) | 'incompatible' (reload it, it cannot work with this core) | 'newer' (the extension is ahead of this app: update the app)
 */
export function verdict(info, bundled) {
  if (!info) return { state: 'incompatible', loaded: '', bundled, protocol: 0, detail: 'It is too old to report its version.' };
  const protocol = Number.isInteger(info.protocol) ? info.protocol : 0;
  const loaded = String(info.version || '');
  if (protocol < MIN_PROTOCOL) return { state: 'incompatible', loaded, bundled, protocol, detail: 'It no longer works with this version of the app.' };
  if (protocol > MAX_PROTOCOL) return { state: 'newer', loaded, bundled, protocol, detail: 'The extension is newer than this app. Update the app.' };
  if (bundled && compare(loaded, bundled) < 0) return { state: 'update', loaded, bundled, protocol, detail: 'A newer extension came with this app.' };
  return { state: 'ok', loaded, bundled, protocol, detail: '' };
}
