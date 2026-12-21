// The run timeline: what each task did, in order, so a person can see where time went and why a task ended, and the health page can
// count what fails. One row per task in task_runs, its events in task_events. Only the newest 300 tasks are kept.
// Secrets never reach here: tool inputs are summarised the way the chat shows them, and a private question's answer is not stored.
import { getDb } from './db.js';

const KEEP = 300;
const TEXT_MAX = 1500;
const seqs = new Map(); // task id -> next event number
const clip = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX);

export function start(id, { goal = '', chat = '', provider = '' } = {}) {
  const db = getDb();
  db.prepare('INSERT OR REPLACE INTO task_runs (id, chat, goal, provider, started) VALUES (?, ?, ?, ?, ?)').run(id, String(chat), clip(goal), String(provider), Date.now());
  seqs.set(id, 0);
  const old = db.prepare('SELECT id FROM task_runs ORDER BY started DESC LIMIT -1 OFFSET ?').all(KEEP).map((r) => r.id);
  for (const o of old) { db.prepare('DELETE FROM task_events WHERE task = ?').run(o); db.prepare('DELETE FROM task_runs WHERE id = ?').run(o); }
}

/** One event. kind: state | action | tool | thinking | status | card | answer | msg | final | error | file | plan. */
export function add(id, kind, text = '', { ms = 0, ok = true } = {}) {
  if (!id || !seqs.has(id)) return;
  const n = seqs.get(id); seqs.set(id, n + 1);
  const db = getDb();
  db.prepare('INSERT INTO task_events (task, seq, at, kind, text, ms, ok) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, n, Date.now(), String(kind), clip(text), Math.max(0, Math.round(ms)), ok ? 1 : 0);
  if (kind === 'tool') db.prepare('UPDATE task_runs SET steps = steps + 1, failed = failed + ? WHERE id = ?').run(ok ? 0 : 1, id);
}

/** Add what one AI call used to the run. `parts` is optional: {input, output, cacheRead, cacheWrite, turns}, kept so the run shows what its tokens were. */
export function usage(id, tokens = 0, cost = 0, parts = {}) {
  if (!id) return;
  const n = (v) => Math.max(0, Math.round(Number(v)) || 0);
  getDb().prepare('UPDATE task_runs SET tokens = tokens + ?, cost = cost + ?, input = input + ?, output = output + ?, cache_read = cache_read + ?, cache_write = cache_write + ?, turns = turns + ? WHERE id = ?')
    .run(n(tokens), Number(cost) || 0, n(parts.input), n(parts.output), n(parts.cacheRead), n(parts.cacheWrite), n(parts.turns), id);
}

export function end(id, state, reason = '') {
  if (!id) return;
  getDb().prepare('UPDATE task_runs SET ended = ?, state = ?, reason = ? WHERE id = ?').run(Date.now(), String(state), clip(reason).slice(0, 300), id);
  seqs.delete(id);
}

/** A task's run and its events, or null. */
export function get(id) {
  const db = getDb();
  const run = db.prepare('SELECT * FROM task_runs WHERE id = ?').get(String(id));
  if (!run) return null;
  return { run: { ...run }, events: db.prepare('SELECT seq, at, kind, text, ms, ok FROM task_events WHERE task = ? ORDER BY seq').all(String(id)).map((e) => ({ ...e, ok: !!e.ok })) };
}

/** The newest tasks, with how each ended: for the health page. */
export function recent(limit = 50) {
  return getDb().prepare('SELECT id, goal, started, ended, state, reason, steps, failed, tokens, cost FROM task_runs ORDER BY started DESC LIMIT ?').all(Math.max(1, Math.min(Number(limit) || 50, 300))).map((r) => ({ ...r }));
}

/** How the recent tasks ended, counted, and the slowest tools: what fails most. */
export function summary(days = 7) {
  const db = getDb(), since = Date.now() - days * 86400000;
  const ends = db.prepare('SELECT state, COUNT(*) AS n FROM task_runs WHERE started >= ? GROUP BY state').all(since).map((r) => ({ ...r }));
  const reasons = db.prepare("SELECT reason, COUNT(*) AS n FROM task_runs WHERE started >= ? AND state = 'not_done' AND reason <> '' GROUP BY reason ORDER BY n DESC LIMIT 8").all(since).map((r) => ({ ...r }));
  const tools = db.prepare("SELECT substr(text, 1, instr(text || ' ', ' ') - 1) AS tool, COUNT(*) AS n, SUM(1 - ok) AS failed, CAST(AVG(ms) AS INTEGER) AS avg_ms FROM task_events e JOIN task_runs r ON r.id = e.task WHERE e.kind = 'tool' AND r.started >= ? GROUP BY tool ORDER BY avg_ms DESC LIMIT 10").all(since).map((r) => ({ ...r }));
  return { days, ends, reasons, tools };
}
