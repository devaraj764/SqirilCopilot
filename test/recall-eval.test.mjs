import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { getDb } = await import('../packages/core/lib/base/db.js');
const mem = await import('../packages/core/lib/brain/memory.js');
const { loadSet, buildWorld, runTask, summarize } = await import('../scripts/recall-eval.mjs');

const set = loadSet();

test('the recall tasks are well formed: unique ids, patterns that compile, and a limit on what is shown', () => {
  const ids = set.cases.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.length >= 25, `only ${ids.length} tasks`);
  for (const c of set.cases) {
    assert.ok(c.goal && Array.isArray(c.want) && Array.isArray(c.avoid) && Number.isInteger(c.maxShown), c.id);
    for (const p of [...c.want, ...c.avoid]) assert.doesNotThrow(() => new RegExp(p, 'i'), `${c.id}: ${p}`);
  }
});

test('the Brain it builds has replaced and expired facts out of use, and the rest in', () => {
  buildWorld(set.world, { mem, db: getDb() });
  const text = mem.relations({ limit: 5000 }).map((r) => r.text).join('\n');
  assert.match(text, /Works at Acme/);
  assert.match(text, /Lives in Pune/);
  assert.doesNotMatch(text, /Initech/);
  assert.doesNotMatch(text, /Mumbai/);
  assert.ok(mem.relations({ limit: 5000 }).length >= 45);
});

test('a task is scored on what was handed over: missing, should-not-be-there, and too many', async () => {
  const c = { id: 't', goal: 'g', want: ['aisle seat'], avoid: ['Bruno'], maxShown: 2 };
  const out = (lines) => ({ recall: async () => ({ block: lines.map((l) => `- ${l}`).join('\n') }) });
  assert.equal((await runTask(c, out(['Likes an aisle seat']))).pass, true);
  const miss = await runTask(c, out(['Likes tea']));
  assert.deepEqual(miss.missed, ['aisle seat']);
  const leak = await runTask(c, out(['Likes an aisle seat', 'Has a dog named Bruno']));
  assert.deepEqual(leak.leaked, ['Bruno']);
  const pile = await runTask(c, out(['Likes an aisle seat', 'a', 'b']));
  assert.equal(pile.tooMany, true);
  assert.equal(pile.pass, false);
  const s = summarize([await runTask(c, out(['Likes an aisle seat'])), miss]);
  assert.equal(s.passed, 1);
  assert.equal(s.found, 1);
  assert.equal(s.wanted, 2);
});

test('recall on the real Brain runs for every task without an error, and keeps pinned notes in', async () => {
  buildWorld(set.world, { mem, db: getDb() });
  for (const c of set.cases) {
    const r = await runTask(c, { recall: mem.recall });
    assert.ok(Number.isFinite(r.shown), c.id);
  }
  const quiet = await runTask(set.cases.find((c) => c.id === 'open-youtube'), { recall: mem.recall });
  assert.match(quiet.lines.join('\n'), /short bullet points/);
});
