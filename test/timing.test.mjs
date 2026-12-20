import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-timing-'));
process.env.SQIRIL_DATA = dir; // before the module loads, so nothing touches the real data folder
const { timed, summarize, timingOn } = await import('../packages/core/lib/base/timing.js');
const marker = path.join(dir, 'timing.on'), log = path.join(dir, 'timing.jsonl');
const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);

test('timing is off by default: the call runs and nothing is written', async () => {
  assert.equal(timingOn(), false);
  assert.equal(await timed({ lastEnd: 0 }, 'click', async () => 'done'), 'done');
  assert.equal(fs.existsSync(log), false);
});

test('with the marker file it records the tool name and milliseconds, and the gap since the last call', async () => {
  fs.writeFileSync(marker, '');
  const state = { lastEnd: 0 };
  await timed(state, 'navigate', async () => { await new Promise((r) => setTimeout(r, 20)); });
  await new Promise((r) => setTimeout(r, 30));
  await timed(state, 'click', async () => {});
  const [a, b] = lines();
  assert.equal(a.tool, 'navigate'); assert.ok(a.toolMs >= 15); assert.equal(a.gapMs, null); // the first call has no gap
  assert.equal(b.tool, 'click'); assert.ok(b.gapMs >= 25);
  assert.deepEqual(Object.keys(a).sort(), ['at', 'gapMs', 'ok', 'tool', 'toolMs']); // never arguments or page text
});

test('a failing tool is logged as failed and the error still reaches the caller', async () => {
  await assert.rejects(timed({ lastEnd: 0 }, 'type', async () => { throw new Error('boom'); }), /boom/);
  assert.equal(lines().at(-1).ok, false);
});

test('a long pause is the person being away, not the agent thinking, so it gives no gap', async () => {
  await timed({ lastEnd: Date.now() - 10 * 60 * 1000 }, 'click', async () => {});
  assert.equal(lines().at(-1).gapMs, null);
});

test('the summary splits time between the tools and the gaps between them', () => {
  const s = summarize([
    { tool: 'click', toolMs: 100, gapMs: null }, { tool: 'click', toolMs: 300, gapMs: 3000 }, { tool: 'navigate', toolMs: 1000, gapMs: 5000 },
  ]);
  assert.equal(s.calls, 3);
  assert.equal(s.tools[0].tool, 'navigate'); // largest total first
  assert.equal(s.gap.n, 2); assert.equal(s.gap.totalMs, 8000);
  assert.ok(Math.abs(s.shareInTools - 1400 / 9400) < 1e-9);
});

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('extra numbers can ride on the same line (how a page load split into loading and settling), and nothing but numbers and true/false is ever written', async () => {
  await timed({ lastEnd: 0 }, 'navigate', async () => 'ok', () => ({ loadMs: 1200, settleMs: 640, graceMs: 0, capped: false, url: 'https://secret.example/page', text: 'page text', nested: { a: 1 }, 'bad key!': 5, nan: NaN }))
  const e = lines().at(-1)
  assert.deepEqual(Object.keys(e).sort(), ['at', 'capped', 'gapMs', 'graceMs', 'loadMs', 'ok', 'settleMs', 'tool', 'toolMs'])
  assert.equal(e.loadMs, 1200); assert.equal(e.capped, false)
  assert.ok(!JSON.stringify(e).includes('secret.example') && !JSON.stringify(e).includes('page text'))
  await timed({ lastEnd: 0 }, 'click', async () => 'ok', () => { throw new Error('a failing extra never breaks a run') })
  assert.equal(lines().at(-1).tool, 'click', 'the line is still written, without the extra numbers')
})

test('the summary splits page loads into loading and settling, and says how often a load hit its limit or waited on a loading indicator', async () => {
  const { summarize } = await import('../packages/core/lib/base/timing.js')
  const rows = [
    { tool: 'navigate', toolMs: 1500, loadMs: 800, settleMs: 700, graceMs: 0, capped: false },
    { tool: 'navigate', toolMs: 5200, loadMs: 1200, settleMs: 4000, graceMs: 2500, capped: false },
    { tool: 'navigate', toolMs: 11000, loadMs: 900, settleMs: 10100, graceMs: 0, capped: true },
    { tool: 'navigate', toolMs: 900 },                       // an older line, with no split
    { tool: 'click', toolMs: 300 },
  ]
  const s = summarize(rows)
  assert.deepEqual(s.pageLoads, { n: 3, medianLoadMs: 900, medianSettleMs: 4000, p90SettleMs: 10100, cappedShare: 1 / 3, indicatorShare: 1 / 3 })
  assert.equal(summarize([{ tool: 'click', toolMs: 1 }]).pageLoads, null)
})
