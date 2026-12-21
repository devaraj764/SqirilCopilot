// Token and cost tracking. Every AI call reports {input, output, cacheRead, cacheWrite, cost?}; totals are kept per day in sqiril.db.
// Cost: Claude Code reports its own. For the API it is estimated from the price table below ($ per million tokens; cache writes at the 5-minute rate).
// Models missing from the table show tokens only.
import { getDb } from './db.js';

const PRICES = {
  'claude-fable-5-2': { in: 8, out: 40, read: 0.2, write: 10 },
  'claude-opus-5-5': { in: 4, out: 20, read: 0.2, write: 5 },
  'claude-sonnet-5-5': { in: 2, out: 10, read: 0.1, write: 2.5 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5, read: 0.01, write: 0.125 },
};

export function estimate(model, u) {
  const p = PRICES[model];
  if (!p) return null;
  return ((u.input || 0) * p.in + (u.output || 0) * p.out + (u.cacheRead || 0) * p.read + (u.cacheWrite || 0) * p.write) / 1e6;
}

/** Fix the shape (numbers only) of a usage report. */
export function clean(u) {
  const n = (v) => (Number.isFinite(+v) && +v > 0 ? Math.round(+v) : 0);
  return { input: n(u?.input), output: n(u?.output), cacheRead: n(u?.cacheRead), cacheWrite: n(u?.cacheWrite), cost: Number.isFinite(+u?.cost) && +u.cost > 0 ? +u.cost : null };
}

export function record(provider, model, raw) {
  const u = clean(raw);
  if (!u.input && !u.output && !u.cacheRead && !u.cacheWrite) return;
  const day = new Date().toISOString().slice(0, 10);
  getDb().prepare(`INSERT INTO usage(day, provider, model, input, output, cache_read, cache_write, cost, priced) VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(day, provider, model) DO UPDATE SET input = input + excluded.input, output = output + excluded.output, cache_read = cache_read + excluded.cache_read,
      cache_write = cache_write + excluded.cache_write, cost = cost + excluded.cost, priced = priced + excluded.priced`)
    .run(day, provider, String(model || '').slice(0, 80), u.input, u.output, u.cacheRead, u.cacheWrite, u.cost ?? 0, u.cost == null ? 0 : u.input + u.output + u.cacheRead + u.cacheWrite);
}

/** Totals for today, the last 7 days, the last 30 days, and a per-model breakdown for 30 days. */
export function summary() {
  const db = getDb();
  const since = (d) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
  const q = (from) => db.prepare('SELECT COALESCE(SUM(input),0) i, COALESCE(SUM(output),0) o, COALESCE(SUM(cache_read),0) r, COALESCE(SUM(cache_write),0) w, COALESCE(SUM(cost),0) c, COALESCE(SUM(priced),0) p FROM usage WHERE day >= ?').get(from);
  const shape = (r) => ({ input: r.i, output: r.o, cached: r.r + r.w, costed: r.i + r.o + r.w, total: r.i + r.o + r.r + r.w, cost: r.c, partial: r.p < r.i + r.o + r.r + r.w }); // partial: some tokens have no price
  const models = db.prepare('SELECT provider, model, SUM(input + output + cache_read + cache_write) AS tokens, SUM(input + output + cache_write) AS costed, SUM(cost) AS cost FROM usage WHERE day >= ? GROUP BY provider, model ORDER BY tokens DESC').all(since(29));
  return { today: shape(q(since(0))), week: shape(q(since(6))), month: shape(q(since(29))), models };
}

export const reset = () => { getDb().exec('DELETE FROM usage'); };
