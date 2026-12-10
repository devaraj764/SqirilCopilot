// Which operating system a piece of site knowledge is written for, and URL patterns (globs). Pure helpers, no I/O.
// "https://*.amazon.com/*" -> RegExp. "*." in the host also matches the bare domain.
export function globToRe(g) {
  const esc = String(g).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\\\.\*/g, '\\.*');
  const withSub = esc.replace('://*\\.', '://(?:.*\\.)?');
  return new RegExp('^' + withSub.replace(/\*/g, '.*') + '$', 'i');
}
/**
 * Per-system steps. A flow (or guide) may contain blocks like
 *   ::: windows
 *   dir "%USERPROFILE%\\Downloads"
 *   :::
 * Names: windows, mac (macos, darwin), linux, unix (= mac + linux). Only the blocks for this system are kept, the rest is dropped.
 */
export function forOs(text, platform = process.platform) {
  const me = platform === 'win32' ? ['windows'] : platform === 'darwin' ? ['mac', 'macos', 'darwin', 'unix'] : ['linux', 'unix'];
  const out = [];
  let keep = true, inBlock = false;
  for (const line of String(text || '').split('\n')) {
    const open = /^:::\s*([a-z]+)\s*$/i.exec(line.trim());
    if (open && !inBlock) { inBlock = true; keep = me.includes(open[1].toLowerCase()); continue; }
    if (inBlock && line.trim() === ':::') { inBlock = false; keep = true; continue; }
    if (keep) out.push(line);
  }
  return out.join('\n');
}
export const OS_KEYS = { windows: ['windows'], mac: ['mac', 'macos', 'darwin', 'unix'], linux: ['linux', 'unix'] };
export const OS_LABEL = { windows: 'Windows', mac: 'macOS', linux: 'Linux' };
export const thisOs = (platform = process.platform) => (platform === 'win32' ? 'windows' : platform === 'darwin' ? 'mac' : 'linux');
/** What the ::: blocks in a text cover: { blocks, unknown[], unclosed, covers: {windows, mac, linux} }. Mirrors forOs. */
export function osInfo(text) {
  const known = new Set(Object.values(OS_KEYS).flat());
  const names = new Set(), unknown = [];
  let inBlock = false;
  for (const line of String(text || '').split('\n')) {
    const open = /^:::\s*([a-z]+)\s*$/i.exec(line.trim());
    if (open && !inBlock) { inBlock = true; const n = open[1].toLowerCase(); if (known.has(n)) names.add(n); else unknown.push(open[1]); }
    else if (inBlock && line.trim() === ':::') inBlock = false;
  }
  const covers = {};
  for (const k of Object.keys(OS_KEYS)) covers[k] = OS_KEYS[k].some((n) => names.has(n));
  return { blocks: names.size + unknown.length, unknown, unclosed: inBlock, covers };
}
/** "windows, mac" / ["linux"] -> { list: ['windows','mac'], bad: [unknown names] }. "unix" = mac + linux; empty = every system. */
export function parsePlatforms(v) {
  const items = (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
  const list = new Set(), bad = [];
  for (const x of items) {
    if (x === 'all' || x === 'any') { Object.keys(OS_KEYS).forEach((k) => list.add(k)); continue; }
    if (x === 'unix') { list.add('mac'); list.add('linux'); continue; }
    const k = Object.keys(OS_KEYS).find((o) => OS_KEYS[o].includes(x));
    if (k) list.add(k); else bad.push(x);
  }
  return { list: [...list], bad };
}
