// Problem reports: the core keeps a short list of its own crashes and errors on this computer (problems.json), with personal
// details taken out (problem-check.js). Nothing is uploaded: the control panel shows the list, and "Report on GitHub" opens a
// prefilled issue the user reads and submits.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app } from './app-shim.js';
import { add, entry, issueUrl } from './problem-check.js';
import { version } from './update.js';

const REPO = 'devaraj764/SqirilCopilot';
const file = () => path.join(app.getPath('userData'), 'problems.json');
let cache = null;

export function list() {
  if (cache) return cache;
  try { const v = JSON.parse(fs.readFileSync(file(), 'utf8')); cache = Array.isArray(v) ? v : []; } catch { cache = []; }
  return cache;
}
const write = () => { try { fs.writeFileSync(file(), JSON.stringify(cache)); } catch { /* disk full or read-only: keep it in memory */ } };

export function record(kind, message, stack = '') {
  try { cache = add(list(), entry(kind, message, stack, os.homedir())); write(); } catch { /* never let reporting itself throw */ }
}
export const clear = () => { cache = []; write(); };

const system = () => `${{ linux: 'Linux', darwin: 'macOS', win32: 'Windows' }[process.platform] || process.platform} ${os.release()} ${process.arch}`;
export const view = () => ({ problems: list(), version: version(), os: system() });
export const reportUrl = (note) => issueUrl(REPO, { version: version(), os: system(), problems: list(), note });

let installed = false;
/** Record what the core itself trips over (not the pages it works on). Only the command-line program calls this. */
export function install() {
  if (installed) return;
  installed = true;
  process.on('uncaughtException', (err) => { console.error(err); record('Error in Sqiril Copilot', err?.message || String(err), err?.stack || ''); });
  process.on('unhandledRejection', (err) => { console.error('Unhandled rejection:', err); record('Unhandled rejection', err?.message || String(err), err?.stack || ''); });
}
