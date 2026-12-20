// This Sqiril's version, and comparing versions. Small and on its own so any part of the core can use it without pulling in the apps code.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const sqirilVersion = () => { try { return String(JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'package.json'), 'utf8')).version || '0.0.0'); } catch { return '0.0.0'; } };
const triple = (v) => String(v).split(/[-+]/)[0].split('.').map((n) => Number(n) || 0);
/** True when version `a` is older than `b` (three numbers; a pre-release tag is ignored). */
export const older = (a, b) => { const x = triple(a), y = triple(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); return false; };
