import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { getDb } = await import('../packages/core/lib/base/db.js');
const timeline = await import('../packages/core/lib/base/timeline.js');

test('a run keeps what its tokens were made of and how many times the model was called, and the total stays the sum', () => {
  timeline.start('r1', { goal: 'goal', chat: 'chat', provider: 'claude-code' });
  const id = 'r1';
  assert.ok(getDb().prepare('SELECT 1 FROM task_runs WHERE id = ?').get(id), 'the run exists');
  timeline.usage(id, 114000, 0.07, { input: 900, output: 600, cacheRead: 100000, cacheWrite: 12500, turns: 4 });
  timeline.usage(id, 1000, 0.01, { input: 100, output: 100, cacheRead: 800, cacheWrite: 0, turns: 1 }); // a second call adds to it
  const r = getDb().prepare('SELECT tokens, cost, input, output, cache_read, cache_write, turns FROM task_runs WHERE id = ?').get(id);
  assert.equal(r.tokens, 115000);
  assert.equal(r.input + r.output + r.cache_read + r.cache_write, 115000);
  assert.equal(r.cache_read, 100800); assert.equal(r.cache_write, 12500); assert.equal(r.turns, 5);
  assert.ok(Math.abs(r.cost - 0.08) < 1e-9);
});

test('a call that reports only a total still counts, and bad numbers are ignored', () => {
  timeline.start('r2', { goal: 'goal', chat: 'chat', provider: 'codex' });
  timeline.usage('r2', 500, 0);
  timeline.usage('r2', 10, 0, { input: -5, output: 'x', turns: NaN });
  const r = getDb().prepare('SELECT tokens, input, output, turns FROM task_runs WHERE id = ?').get('r2');
  assert.equal(r.tokens, 510); assert.equal(r.input, 0); assert.equal(r.output, 0); assert.equal(r.turns, 0);
});
