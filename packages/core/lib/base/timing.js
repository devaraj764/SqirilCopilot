// Optional timing of the agent's tool calls, to see where a run's time goes: in the tool itself, or between calls (the model thinking,
// plus the agent program's own overhead). Off unless the file "timing.on" exists in the data folder: touch ~/.sqiril-copilot/timing.on
// It writes the tool name and milliseconds only, never arguments or page text, one JSON line per call, to timing.jsonl.
import fs from 'node:fs';
import path from 'node:path';
import { app } from './app-shim.js';

const dir = () => app.getPath('userData');
const KEEP = 2000;
const IDLE = 120000; // a longer pause than this is the person being away, not the agent thinking

/** Only short names with a number or a true/false, so nothing but timing can ever be written. */
const plain = (o) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([k, v]) => /^[a-zA-Z]{1,16}$/.test(k) && (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)))).slice(0, 8));

export const timingOn = () => { try { return fs.existsSync(path.join(dir(), 'timing.on')); } catch { return false; } };

/** Wraps one tool call. `state` is kept by the caller between calls: { lastEnd }. `extra`, if given, is asked after the call for more numbers
 *  to write on the same line (for a page load: how long it loaded and how long it then took to settle); only plain numbers and true/false are kept. */
export async function timed(state, name, run, extra) {
  if (!timingOn()) return run();
  const start = Date.now();
  const gap = state.lastEnd && start - state.lastEnd < IDLE ? start - state.lastEnd : null;
  let ok = true;
  try { return await run(); } catch (e) { ok = false; throw e; } finally {
    const end = Date.now();
    state.lastEnd = end;
    let more; try { more = extra?.(); } catch { /* the extra numbers are optional: the line is still written */ }
    try {
      const f = path.join(dir(), 'timing.jsonl');
      fs.appendFileSync(f, JSON.stringify({ tool: name, toolMs: end - start, gapMs: gap, ok, at: end, ...plain(more) }) + '\n');
      if (Math.random() < 0.02) { const l = fs.readFileSync(f, 'utf8').trim().split('\n'); if (l.length > KEEP) fs.writeFileSync(f, l.slice(-KEEP).join('\n') + '\n'); }
    } catch { /* timing must never break a run */ }
  }
}

/** Summary of timing.jsonl: per tool count and median/p90 of tool time, and the overall median/p90 of the gap between calls. */
export function summarize(lines) {
  const q = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  const by = {}, gaps = [];
  for (const e of lines) { (by[e.tool] ||= []).push(e.toolMs); if (e.gapMs != null) gaps.push(e.gapMs); }
  const tools = Object.entries(by).map(([tool, a]) => ({ tool, n: a.length, medianMs: q(a, 0.5), p90Ms: q(a, 0.9), totalMs: a.reduce((x, y) => x + y, 0) })).sort((a, b) => b.totalMs - a.totalMs);
  const toolTotal = tools.reduce((x, t) => x + t.totalMs, 0), gapTotal = gaps.reduce((x, y) => x + y, 0);
  // Page loads: how the time of a navigate split, from the lines that carry it (see PageTools.takeReadyStats).
  const loads = lines.filter((e) => typeof e.loadMs === 'number');
  const pageLoads = loads.length ? {
    n: loads.length, medianLoadMs: q(loads.map((e) => e.loadMs), 0.5), medianSettleMs: q(loads.map((e) => e.settleMs ?? 0), 0.5), p90SettleMs: q(loads.map((e) => e.settleMs ?? 0), 0.9),
    cappedShare: loads.filter((e) => e.capped).length / loads.length, indicatorShare: loads.filter((e) => e.graceMs > 0).length / loads.length,
  } : null;
  return { calls: lines.length, tools, pageLoads, gap: { n: gaps.length, medianMs: q(gaps, 0.5), p90Ms: q(gaps, 0.9), totalMs: gapTotal }, shareInTools: toolTotal + gapTotal ? toolTotal / (toolTotal + gapTotal) : null };
}
