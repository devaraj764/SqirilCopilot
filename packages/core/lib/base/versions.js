// This Sqiril's version, and comparing versions. Small and on its own so any part of the core can use it without pulling in the apps code.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// For a build that is ahead of its last release (a dev run with the next release's features): SQIRIL_VERSION in .env says which version it stands for, so
// apps that need it can be tried. Only a version-looking value counts; it is used only to compare against apps' and notices' minimums.
const VERSION_ENV = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:[-+][\w.]{1,20})?$/;
export const sqirilVersion = () => {
  const set = process.env.SQIRIL_VERSION;
  if (set && VERSION_ENV.test(set)) return set;
  try { return String(JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'package.json'), 'utf8')).version || '0.0.0'); } catch { return '0.0.0'; }
};
const triple = (v) => String(v).split(/[-+]/)[0].split('.').map((n) => Number(n) || 0);
const tag = (v) => { const m = /^[^-+]*-([^+]*)/.exec(String(v)); return m ? m[1].split('.') : []; };
/** Pre-release tags compared the way semver does: numbers as numbers, a number before a word, a shorter list before a longer one that starts the same. */
const tagOlder = (x, y) => {
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] === y[i]) continue;
    const nx = /^\d+$/.test(x[i]), ny = /^\d+$/.test(y[i]);
    if (nx && ny) return Number(x[i]) < Number(y[i]);
    if (nx !== ny) return nx; // a number is older than a word
    return x[i] < y[i];
  }
  return x.length < y.length;
};
/**
 * True when version `a` is older than `b`: the three numbers first. When they are equal, a pre-release tag counts only if BOTH versions have one
 * (0.1.0-beta.3 is older than 0.1.0-beta.4); otherwise the tag is ignored, so a Sqiril on 0.1.0-beta.3 still meets an app that asks for 0.1.0
 * (a beta of a version is taken as that version, the way these minimums have always been read), and 0.1.0 is not older than 0.1.0-beta.4.
 */
export const older = (a, b) => {
  const x = triple(a), y = triple(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  const tx = tag(a), ty = tag(b);
  return tx.length > 0 && ty.length > 0 && tagOlder(tx, ty);
};
