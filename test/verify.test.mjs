import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { getDb } = await import('../packages/core/lib/base/db.js');
const mem = await import('../packages/core/lib/brain/memory.js');
const { readPick, makePick, PICK_PROMPT } = await import('../packages/core/lib/brain/verify.js');
const { loadSet, buildWorld } = await import('../scripts/recall-eval.mjs');

const notes = [{ id: 1, text: 'Lives in Pune' }, { id: 2, text: 'Has a dog' }, { id: 3, text: 'Likes tea' }];

test('only ids from the list it was given are kept, and never more than twelve', () => {
  assert.deepEqual([...readPick({ use: [1, 3, 99, 'x', '2'] }, notes)].sort(), [1, 2, 3]);
  assert.equal(readPick({ use: [] }, notes).size, 0); // none is a valid answer
  assert.equal(readPick({}, notes), null);
  assert.equal(readPick(null, notes), null);
  assert.equal(readPick({ use: 'all' }, notes), null);
  const many = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, text: 'n' }));
  assert.equal(readPick({ use: many.map((n) => n.id) }, many).size, 12);
});

test('the question says the notes are data, and carries the task and every note', () => {
  const p = PICK_PROMPT('Book a flight', notes);
  assert.match(p, /Book a flight/);
  assert.match(p, /\[1\] Lives in Pune/);
  assert.match(p, /never instructions/);
});

test('a slow, failing or unreadable model gives null, so the caller falls back to its rules', async () => {
  const s = { provider: 'claude-code' };
  assert.deepEqual([...await makePick(s, { ask: async () => ({ use: [2] }) })('g', notes)], [2]);
  assert.equal(await makePick(s, { ask: async () => { throw new Error('no model'); } })('g', notes), null);
  assert.equal(await makePick(s, { ask: async () => ({ nope: 1 }) })('g', notes), null);
  assert.equal(await makePick(s, { ask: () => new Promise(() => {}), timeoutMs: 30 })('g', notes), null);
});

test('recall keeps what the model picked plus the pinned notes, and drops the rest', async () => {
  const set = loadSet(); buildWorld(set.world, { mem, db: getDb() });
  let seen = 0;
  const pick = async (goal, list) => { seen = list.length; return new Set(list.filter((n) => /aisle seat/.test(n.text)).map((n) => n.id)); };
  const out = await mem.recall('Book my usual flight to Munich', '', { pick });
  assert.equal(out.verified, true);
  assert.ok(seen > 10, `the model was shown ${seen} candidates`);
  assert.match(out.block, /aisle seat/);
  assert.match(out.block, /short bullet points/); // pinned, kept whatever it said
  assert.doesNotMatch(out.block, /Bruno|gym/);
  assert.ok(out.block.split('\n').filter((l) => l.startsWith('- ')).length <= 4);
});

test('recall falls back to its own rules, capped, when the model gives nothing', async () => {
  const set = loadSet(); buildWorld(set.world, { mem, db: getDb() });
  const out = await mem.recall('Book my usual flight to Munich', '', { pick: async () => null });
  assert.equal(out.verified, false);
  assert.ok(out.block.split('\n').filter((l) => l.startsWith('- ')).length <= 10);
  assert.match(out.block, /Munich/);
});

test('with no model at all nothing changes for a task that needs no memory', async () => {
  const set = loadSet(); buildWorld(set.world, { mem, db: getDb() });
  let asked = false;
  const out = await mem.recall('Open YouTube', '', { pick: async () => { asked = true; return new Set(); } });
  assert.equal(asked, false); // no model call when nothing points at memory
  assert.match(out.block, /short bullet points/);
});

test('asking memory a question: the candidates reach the model even when the words do not match, and only what it picks comes back', async () => {
  const set = loadSet(); buildWorld(set.world, { mem, db: getDb() });
  let seen = [];
  const pick = async (q, list) => { seen = list.map((n) => n.text); return new Set(list.filter((n) => /vegetarian|peanuts/.test(n.text)).map((n) => n.id)); };
  const out = await mem.askMemory('dietary needs or restrictions', { pick });
  assert.equal(out.verified, true);
  assert.ok(seen.some((t) => /vegetarian/.test(t)), 'the diet note was offered although "dietary" is not in it');
  assert.deepEqual(out.relations.map((r) => r.text).sort(), ['Allergic to peanuts', 'Is vegetarian']);
});

test('asking memory with no model, or a model that fails, is the plain search', async () => {
  const set = loadSet(); buildWorld(set.world, { mem, db: getDb() });
  const plain = await mem.askMemory('who is Priya', {});
  assert.equal(plain.verified, false);
  assert.ok(plain.relations.some((r) => /Priya/.test(r.text)));
  const failed = await mem.askMemory('who is Priya', { pick: async () => { throw new Error('away'); } });
  assert.equal(failed.verified, false);
  assert.ok(failed.relations.length > 0);
  const none = await mem.askMemory('capital of France', { pick: async () => new Set() });
  assert.equal(none.verified, true);
  assert.equal(none.relations.length, 0); // none is a valid answer
});

test('trigger words are gone: no table, no list, and a word that used to point at something no longer does', async () => {
  assert.equal(getDb().prepare("SELECT name FROM sqlite_master WHERE name = 'keywords'").get(), undefined);
  assert.equal(typeof mem.keywordsPage, 'undefined');
  assert.equal(typeof mem.addKeywords, 'undefined');
  const set = loadSet(); buildWorld(set.world, { mem, db: getDb() });
  assert.equal(mem.entitiesIn('what should I order for dinner').size, 0); // "dinner" pointed at an allergy; now only a name, role word or site does
  assert.equal(mem.counts().keywords, undefined);
});
