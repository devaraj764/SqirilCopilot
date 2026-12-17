// The folders an app may touch. Sqiril puts the folders the user allowed when installing in SQIRIL_APP_FOLDERS (separated like PATH is);
// an app that uses this helper can only open files inside them. Symlinks are resolved first, so a link inside an allowed folder cannot
// lead out of it. This is how the apps shipped with Sqiril behave; it is not a sandbox for other people's programs.
import fs from 'node:fs';
import path from 'node:path';

const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
export const allowed = () => String(process.env.SQIRIL_APP_FOLDERS || '').split(path.delimiter).map((s) => s.trim()).filter(Boolean).map(real);

const within = (root, file) => { const r = path.relative(root, file); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

/** The full path for a file the user named, or throws a plain sentence when it is outside every allowed folder. `mustExist: false` is for a file about to be made. */
export function resolveInside(raw, { mustExist = true } = {}) {
  const p = String(raw ?? '').trim();
  if (!p || /\0/.test(p)) throw new Error('Give the full path of the file.');
  const roots = allowed();
  if (!roots.length) throw new Error('No folder was allowed for this app. Open Apps in Sqiril, press Change next to the app, and choose a folder.');
  const full = path.resolve(p);
  const target = mustExist ? real(full) : path.join(real(path.dirname(full)), path.basename(full));
  if (mustExist && !fs.existsSync(target)) throw new Error(`There is no file at ${full}.`);
  if (!roots.some((r) => within(r, target))) throw new Error(`${full} is outside the folders you allowed for this app (${roots.join(', ')}).`);
  return target;
}
