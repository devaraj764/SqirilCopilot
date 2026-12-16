import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const mem = await import('../packages/core/lib/brain/memory.js');
const texts = () => mem.relations({}).map((r) => r.text);

test('a newer one-value fact replaces the older one even when the AI did not say so, and the old one stays as history', () => {
  const a = mem.relate({ pred: 'lives_in', value: 'Berlin', text: 'Lives in Berlin' });
  const b = mem.relate({ pred: 'lives_in', value: 'Lisbon', text: 'Lives in Lisbon' });
  assert.ok(texts().includes('Lives in Lisbon'));
  assert.ok(!texts().includes('Lives in Berlin'));
  assert.equal(mem.getRelation(a).superseded_by, b);
  assert.deepEqual(mem.relationHistory(b).map((h) => h.text), ['Lives in Berlin']);
});

test('a fact that can have many values is not replaced', () => {
  mem.relate({ pred: 'likes', value: 'tea', text: 'Likes tea' });
  mem.relate({ pred: 'likes', value: 'jazz', text: 'Likes jazz' });
  assert.ok(texts().includes('Likes tea') && texts().includes('Likes jazz'));
});

test('a pinned old value is not replaced: both show up as a conflict until the user picks one', () => {
  const old = mem.relate({ pred: 'works_at', value: 'Acme', text: 'Works at Acme', pinned: 1 });
  const now = mem.relate({ pred: 'works_at', value: 'Globex', text: 'Works at Globex' });
  const c = mem.conflicts().find((g) => g[0].pred === 'works_at');
  assert.deepEqual(c.map((r) => r.id).sort(), [old, now].sort());
  assert.equal(mem.keepOnly(now), 1);
  assert.equal(mem.conflicts().some((g) => g[0].pred === 'works_at'), false);
  assert.ok(texts().includes('Works at Globex') && !texts().includes('Works at Acme'));
});

test('a set-aside memory is kept but not used, and comes back with one call or when said again', () => {
  const id = mem.relate({ pred: 'likes', value: 'opera', text: 'Likes opera' });
  mem.shelveRelation(id, true);
  assert.ok(!texts().includes('Likes opera'), 'not in what is used');
  assert.equal(mem.shelved().some((r) => r.id === id), true, 'but still listed as set aside');
  mem.shelveRelation(id, false);
  assert.ok(texts().includes('Likes opera'));
  mem.shelveRelation(id, true);
  assert.equal(mem.relate({ pred: 'likes', value: 'opera', text: 'Likes opera' }), id, 'saying it again brings the same memory back');
  assert.ok(texts().includes('Likes opera'));
});

test('everything about one entity can be set aside and brought back; pinned ones and "You" are left alone', () => {
  mem.relate({ pred: 'works_at', obj: 'Initech', objType: 'organization', text: 'Works at Initech' });
  mem.relate({ subj: 'Initech', pred: 'based_in', obj: 'Austin', objType: 'place', text: 'Initech is based in Austin' });
  const eid = mem.findEntity('Initech');
  assert.equal(mem.shelveEntity(eid, true), 2);
  assert.ok(!texts().some((t) => /Initech/.test(t)));
  assert.equal(mem.shelveEntity(eid, false), 2);
  assert.ok(texts().some((t) => /Initech/.test(t)));
  assert.throws(() => mem.shelveEntity(mem.YOU, true));
});

test('earlier tasks and pages about something set aside are not recalled, until it is brought back', async () => {
  const kb = await import('../packages/core/lib/brain/knowledge.js');
  mem.relate({ pred: 'worked_at', obj: 'Hooli', objType: 'organization', text: 'Used to work at Hooli' });
  const k = kb.add({ kind: 'episode', title: 'Hooli quarterly report', content: 'Made the Hooli quarterly report for the finance team', source: 'task' });
  mem.link(k, ['Hooli']);
  const asked = 'continue my Hooli quarterly report like last time';
  const has = async () => { const r = await mem.recall(asked); return /Hooli/.test(r.block); };
  assert.equal(await has(), true, 'used before it is set aside');
  mem.shelveEntity(mem.findEntity('Hooli'), true);
  assert.equal(await has(), false, 'neither the fact nor the linked task is used');
  assert.equal(mem.entitiesIn(asked).has(mem.findEntity('Hooli')), false, 'and its name no longer points to it');
  const id = mem.shelved().find((r) => /Hooli/.test(r.text)).id;
  mem.shelveRelation(id, false);
  assert.equal(await has(), true, 'bringing one memory back brings the entity back');
});

test('a single saved page can be set aside: it is not found by search or recall, still listed, and comes back', async () => {
  const kb = await import('../packages/core/lib/brain/knowledge.js');
  const id = kb.add({ kind: 'doc', title: 'Zanzibar travel notes', content: 'Ferry times and hotels for the Zanzibar trip', source: 'user' });
  const found = async () => (await kb.search('zanzibar ferry hotels', 5)).some((r) => r.id === id);
  assert.equal(await found(), true);
  kb.shelve(id, true);
  assert.equal(await found(), false, 'search (and so the AI search tool) skips it');
  assert.equal(/Zanzibar/.test((await mem.recall('what were my zanzibar ferry hotels notes')).block), false, 'recall skips it');
  assert.equal(kb.list().find((r) => r.id === id).shelved, 1, 'but it is still listed, marked as set aside');
  kb.shelve(id, false);
  assert.equal(await found(), true);
});

test('the Brain search box does not find a set-aside entity', async () => {
  mem.relate({ pred: 'visited', obj: 'Narnia', objType: 'place', text: 'Visited Narnia' });
  const eid = mem.findEntity('Narnia');
  assert.ok((await mem.search('narnia')).entities.some((e) => e.id === eid));
  mem.shelveEntity(eid, true);
  assert.equal((await mem.search('narnia')).entities.some((e) => e.id === eid), false);
});
