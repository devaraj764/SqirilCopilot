// Optional timing of the agent's tool calls, to see where a run's time goes: in the tool itself, or between calls (the model thinking,
// plus the agent program's own overhead). Off unless the file "timing.on" exists in the data folder: touch ~/.sqiril-copilot/timing.on
// It writes the tool name and milliseconds only, never arguments or page text, one JSON line per call, to timing.jsonl.
import fs from 'node:fs';
import path from 'node:path';
import { app } from './app-shim.js';

const dir = () => app.getPath('userData');
const KEEP = 2000;
const IDLE = 120000; // a longer pause than this is the person being away, not the agent thinking

export const timingOn = () => { try { return fs.existsSync(path.join(dir(), 'timing.on')); } catch { return false; } };

/** Wraps one tool call. `state` is kept by the caller between calls: { lastEnd }. */
export async function timed(state, name, run) {
  if (!timingOn()) return run();
  const start = Date.now();
  const gap = state.lastEnd && start - state.lastEnd < IDLE ? start - state.lastEnd : null;
  let ok = true;
  try { return await run(); } catch (e) { ok = false; throw e; } finally {
    const end = Date.now();
    state.lastEnd = end;
    try {
      const f = path.join(dir(), 'timing.jsonl');
      fs.appendFileSync(f, JSON.stringify({ tool: name, toolMs: end - start, gapMs: gap, ok, at: end }) + '\n');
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
  return { calls: lines.length, tools, gap: { n: gaps.length, medianMs: q(gaps, 0.5), p90Ms: q(gaps, 0.9), totalMs: gapTotal }, shareInTools: toolTotal + gapTotal ? toolTotal / (toolTotal + gapTotal) : null };
}
