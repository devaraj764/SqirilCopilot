// Standing permissions: what the user has said Sqiril may do without asking again.
//   "Always allow" is saved in settings (permissions: ["kind|scope", ...]) and shows in the site's Permissions tab.
//   "Allow for this session" lives in memory and is gone when the app quits.
// A grant is for one kind of action on one scope: a site (spend, send, post, delete, upload, confirm), a connected
// service (api-read, api-write) or everything ('*': watch, reminder, lookup). Terminal commands keep their own rules (approvals.js).
// Passwords and card fields are not here: they are refused in code and cannot be allowed.
import * as settings from '../base/settings.js';
import { KINDS } from './permission-kinds.js';

export { KINDS };

/** Kinds that can never be allowed in advance (spending money): always asked, nothing is saved. */
export const isStrict = (kind) => !!KINDS[kind]?.strict;
export const SITE_KINDS = Object.keys(KINDS).filter((k) => KINDS[k].scope === 'site');

const WHAT = { 'spend money': 'spend', 'send something': 'send', 'post publicly': 'post', 'delete or cancel something': 'delete' };
/** The permission kind for what action-guard calls a risky action ('spend money' -> 'spend'). */
export const kindOfWhat = (what) => WHAT[what] || 'confirm';

/** "www.Amazon.com:443" -> "amazon.com". '*' for kinds that are not per site. */
export const scopeOf = (kind, s) => {
  if (KINDS[kind]?.scope === 'all') return '*';
  const t = String(s || '').toLowerCase().trim();
  return KINDS[kind]?.scope === 'connector' ? t.replace(/[^a-z0-9._-]/g, '') : t.replace(/:\d+$/, '').replace(/^www\./, '').replace(/[^a-z0-9.-]/g, '').replace(/^\.+|\.+$/g, '');
};

const session = new Set(); // "kind|scope", this run of the app only
let onChange = () => {};
export const setOnChange = (fn) => { onChange = typeof fn === 'function' ? fn : () => {}; };

const id = (kind, scope) => `${kind}|${scope}`;
const saved = () => (Array.isArray(settings.load().permissions) ? settings.load().permissions : []);
export const validEntry = (e) => { const [k, s] = String(e).split('|'); return typeof e === 'string' && !!KINDS[k] && !!s && s === scopeOf(k, s); };

/** 'always', 'session' or '' (ask) for this kind on this scope. */
export function allowedHow(kind, scope) {
  const sc = scopeOf(kind, scope);
  if (!KINDS[kind] || !sc || isStrict(kind)) return '';
  if (saved().includes(id(kind, sc))) return 'always';
  return session.has(id(kind, sc)) ? 'session' : '';
}

/** Remember a permission. how: 'always' (saved) or 'session' (memory only). Returns false if the kind or scope is not valid. */
export async function grant(kind, scope, how) {
  const sc = scopeOf(kind, scope);
  if (!KINDS[kind] || !sc || isStrict(kind)) return false;
  if (how === 'always') await settings.save({ permissions: [...new Set([...saved(), id(kind, sc)])] });
  else session.add(id(kind, sc));
  onChange();
  return true;
}

/** Back to asking, for this kind on this scope (both the saved and the session permission). */
export async function revoke(kind, scope) {
  const sc = scopeOf(kind, scope);
  session.delete(id(kind, sc));
  if (saved().includes(id(kind, sc))) await settings.save({ permissions: saved().filter((e) => e !== id(kind, sc)) });
  onChange();
}

/** Everything granted, optionally for one scope: [{ kind, scope, how }]. */
export function list(scope = '') {
  const sc = scope ? scopeOf('spend', scope) : '';
  const rows = [...saved().map((e) => [e, 'always']), ...[...session].filter((e) => !saved().includes(e)).map((e) => [e, 'session'])];
  return rows.map(([e, how]) => { const [kind, s] = e.split('|'); return { kind, scope: s, how }; }).filter((r) => KINDS[r.kind] && (!sc || r.scope === sc || r.scope === '*'));
}

export const kinds = () => Object.entries(KINDS).map(([kind, v]) => ({ kind, ...v }));
export const resetSession = () => { session.clear(); onChange(); };
