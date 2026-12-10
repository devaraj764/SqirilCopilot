// The flow the copilot is part-way through, saved to disk so it can be resumed later, even after quitting Sqiril.
// The copilot reports each finished step with the flow_progress tool; the chat panel shows a "Resume" card while a run is unfinished.
import fs from 'node:fs';
import path from 'node:path';
import { app } from '../base/app-shim.js';

const file = () => path.join(app.getPath('userData'), 'flow-run.json');
const MAX_AGE = 14 * 24 * 3600 * 1000;

export function get() {
  try {
    const d = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (!d || typeof d.flow !== 'string' || Date.now() - d.at > MAX_AGE) return null;
    return d;
  } catch { return null; }
}
export function clear() { try { fs.rmSync(file(), { force: true }); } catch { /* already gone */ } }

/** Record progress. done=true (or step reaching total) ends the run. */
export function progress({ flow, step, total, notes, done, url }) {
  flow = String(flow || '').slice(0, 80);
  if (!flow) throw new Error('flow is required');
  step = Math.max(0, Math.floor(Number(step) || 0));
  total = Math.max(0, Math.floor(Number(total) || 0));
  if (done || (total && step >= total)) { clear(); return `Flow "${flow}" marked finished.`; }
  const d = { flow, step, total, notes: String(notes || '').slice(0, 1500), url: String(url || '').slice(0, 500), at: Date.now() };
  fs.writeFileSync(file(), JSON.stringify(d));
  return `Saved: "${flow}" finished step ${step}${total ? ' of ' + total : ''}. Continue with the next step.`;
}
