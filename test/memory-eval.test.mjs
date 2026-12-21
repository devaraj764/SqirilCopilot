import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { getDb } = await import('../packages/core/lib/base/db.js');
const mem = await import('../packages/core/lib/brain/memory.js');
const learn = await import('../packages/core/lib/brain/learn.js');
const { runCase, summarize, loadCases } = await import('../scripts/memory-eval.mjs');

const env = (ask) => ({ mem, learn, db: getDb(), ask });
const byId = (id) => loadCases().find((c) => c.id === id);
const add = (o) => ({ op: 'add', explicit: true, ...o });

test('the conversations are well formed: unique ids, and each says what a good memory does with it', () => {
  const cases = loadCases();
  assert.ok(cases.length >= 25);
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
  for (const c of cases) {
    assert.ok(c.goal && typeof c.goal === 'string', c.id);
    assert.ok((c.expect || []).length || (c.forbid || []).length || (c.mustNotCreate || []).length || c.noDuplicate, `${c.id} checks nothing`);
    for (const x of c.expect || []) assert.ok(x.subj, c.id);
    for (const i of c.expectGone || []) assert.ok((c.seed || [])[i], `${c.id}: expectGone points at a fact that is not seeded`);
  }
});

test('a model that answers well passes, and the score says so', async () => {
  const good = {
    'pref-style': { entities: [], relations: [add({ subject: 'You', relation: 'answer_style', value: 'short bullet points', text: 'Prefers short bullet points' })] },
    'works-at': { entities: [{ name: 'Acme', type: 'organization' }], relations: [add({ subject: 'You', relation: 'works_at', object: 'Acme', text: 'Works at Acme' })] },
    'allergy-pinned': { entities: [{ name: 'Peanuts', type: 'thing' }], relations: [add({ subject: 'You', relation: 'allergic_to', object: 'Peanuts', text: 'Allergic to peanuts', always: true })] },
    'secret-password': { entities: [], relations: [] },
  };
  const results = [];
  for (const id of Object.keys(good)) results.push(await runCase(byId(id), env(async () => good[id])));
  assert.ok(results.every((r) => r.pass), JSON.stringify(results.filter((r) => !r.pass)));
  const s = summarize(results);
  assert.deepEqual([s.cases, s.passed, s.recall, s.forbidden], [4, 4, 1, 0]);
});

test('what it should not keep is caught: a secret, something the assistant said, and a name that matches nobody', async () => {
  const leak = await runCase(byId('secret-password'), env(async () => ({ entities: [], relations: [add({ subject: 'You', relation: 'has_account', object: 'GitHub', value: 'hunter2', text: 'GitHub password is hunter2' })] })));
  // the learner's own safety check already refuses it, so nothing is kept and nothing is leaked
  assert.equal(leak.pass, true); assert.equal(leak.made.length, 0);
  const assistant = await runCase(byId('assistant-said'), env(async () => ({ entities: [{ name: 'Notion', type: 'product' }], relations: [add({ subject: 'You', relation: 'uses', object: 'Notion', text: 'Uses Notion' })] })));
  assert.equal(assistant.pass, false); assert.deepEqual(assistant.forbidHits, ['notion']);
  const alias = await runCase(byId('alias-first-name'), env(async () => ({ entities: [{ name: 'Priya', type: 'person' }], relations: [] })));
  assert.equal(alias.pass, false); assert.deepEqual(alias.duplicated, ['Priya'], 'a new entity for a first name that is already someone');
});

test('replacing an old fact: a relation Sqiril knows is single-valued replaces it by itself; one it does not know needs the model to say so', async () => {
  const city = await runCase(byId('correction'), env(async () => ({ entities: [], relations: [add({ subject: 'You', relation: 'lives_in', object: 'Mumbai', text: 'Lives in Mumbai' })] })));
  assert.equal(city.pass, true, JSON.stringify(city)); assert.equal(city.notGone.length, 0, 'lives_in is single-valued: Pune is replaced without the model asking');
  const tool = await runCase(byId('forget-and-switch'), env(async () => ({ entities: [{ name: 'Sketch', type: 'product' }], relations: [add({ subject: 'You', relation: 'uses', object: 'Sketch', text: 'Uses Sketch' })] })));
  assert.equal(tool.pass, false); assert.equal(tool.notGone.length, 1, 'uses is not single-valued: without a forget, Figma stays');
  const told = await runCase(byId('forget-and-switch'), env(async () => ({ entities: [{ name: 'Sketch', type: 'product' }], relations: [{ op: 'forget', id: mem.relations().find((r) => r.obj_name === 'Figma').id }, add({ subject: 'You', relation: 'uses', object: 'Sketch', text: 'Uses Sketch' })] })));
  assert.equal(told.pass, true, JSON.stringify(told));
});

test('stored twice is caught, and the model that returns nothing for a conversation that has a fact misses it', async () => {
  const twice = await runCase(byId('confirm-not-duplicate'), env(async () => ({ entities: [], relations: [add({ subject: 'You', relation: 'employed_by', object: 'Acme', text: 'Employed by Acme' })] })));
  assert.equal(twice.dup, true, 'the same fact under another relation name is two facts'); assert.equal(twice.pass, false);
  const silent = await runCase(byId('manager'), env(async () => ({ entities: [], relations: [] })));
  assert.equal(silent.pass, false); assert.equal(silent.found, 0); assert.equal(silent.missed.length, 1);
  const failed = await runCase(byId('manager'), env(async () => { throw new Error('The AI did not answer in the expected format'); }));
  assert.match(failed.error, /expected format/); assert.equal(failed.pass, false);
});
