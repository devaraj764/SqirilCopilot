import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A brain with thousands of things in it: pages, counts and the site grouping must stay exact, and must never hand back everything at once.
process.env.SQIRIL_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-paging-'));
const { getDb } = await import('../packages/core/lib/base/db.js');
const kb = await import('../packages/core/lib/brain/knowledge.js');
const mem = await import('../packages/core/lib/brain/memory.js');
const { createRpc } = await import('../packages/core/rpc.js');

const db = getDb();
const now = Date.now();
db.exec('BEGIN');
const put = db.prepare("INSERT INTO knowledge(kind, title, url, content, created, summary, source) VALUES(?, ?, ?, ?, ?, '', 'test')");
for (let i = 0; i < 2500; i++) put.run('episode', `task ${i}`, '', `Did thing ${i}`, now - i * 1000);
for (let i = 0; i < 130; i++) put.run('doc', `doc ${i}`, '', `text ${i}`, now - i * 1000);
for (let i = 0; i < 12; i++) put.run('data', `data ${i}`, '', `rows ${i}`, now - i * 1000);
// Sites: 600 hosts with one tip each, one with a port and "www.", and some with a query and a fragment.
for (let i = 0; i < 600; i++) put.run('skill', `tip ${i}`, `https://site${i}.example.com/path/${i}?x=1#top`, `How site${i} works`, now - i * 2000);
put.run('page', 'Shop', 'HTTP://WWW.Shop.Example.com:8080/a/b', 'page body', now + 5000);
put.run('skill', 'Shop tip one', 'https://shop.example.com/', 'Search is at the top', now + 4000);
put.run('skill', 'Shop tip two', 'https://shop.example.com/cart', 'Checkout is on the right', now + 3000);
put.run('skill', 'Shop tip three', 'https://shop.example.com/x', 'Old', now + 2000);
put.run('skill', 'No address', '', 'ignored by sites', now);
db.exec('COMMIT');

for (let i = 0; i < 300; i++) mem.entity(`Person ${i}`, 'person');
for (let i = 0; i < 40; i++) mem.entity(`Acme ${i}`, 'organization');
for (let i = 0; i < 250; i++) mem.relate({ subj: mem.entity(`Person ${i}`, 'person'), pred: 'works_at', obj: `Acme ${i % 40}`, objType: 'organization', text: `Person ${i} works at Acme ${i % 40}` });
mem.addKeywords(mem.entity('Person 1', 'person'), ['alpha', 'beta', 'gamma'], 'ai');
mem.addKeywords(mem.entity('Person 2', 'person'), ['alpha'], 'ai');

test('tasks come a page at a time, newest first, with the total', () => {
  const a = kb.page({ tab: 'tasks', offset: 0, limit: 50 }), b = kb.page({ tab: 'tasks', offset: 50, limit: 50 });
  assert.equal(a.total, 2500);
  assert.equal(a.rows.length, 50); assert.equal(b.rows.length, 50);
  assert.equal(a.rows[0].title, 'task 0');
  assert.equal(b.rows[0].title, 'task 50');
  assert.equal(new Set([...a.rows, ...b.rows].map((r) => r.id)).size, 100, 'no row twice');
  const last = kb.page({ tab: 'tasks', offset: 2450, limit: 50 });
  assert.equal(last.rows.length, 50); assert.equal(last.rows.at(-1).title, 'task 2499', 'the last page reaches the very end, past the old 1000-row cap');
  assert.equal(kb.page({ tab: 'tasks', offset: 2500, limit: 50 }).rows.length, 0);
});

test('a page is never larger than 200, whatever is asked', () => {
  assert.equal(kb.page({ tab: 'tasks', limit: 100000 }).rows.length, 200);
  assert.equal(kb.page({ tab: 'tasks', limit: 0 }).rows.length, 50);
  assert.equal(kb.page({ tab: 'tasks', offset: -5, limit: 3 }).rows[0].title, 'task 0');
  assert.deepEqual(kb.page({ tab: 'nonsense' }), { rows: [], total: 0 });
});

test('documents include data, and the counts agree with the pages', () => {
  const d = kb.page({ tab: 'docs', limit: 200 });
  assert.equal(d.total, 142);
  const c = kb.counts();
  assert.equal(c.tasks, 2500); assert.equal(c.docs, 142); assert.equal(c.sites, 601);
});

test('sites are grouped by host without the scheme, port, www or path, newest first, and paged', () => {
  const first = kb.sites({ limit: 5 });
  assert.equal(first.total, 601);
  assert.equal(first.rows[0].host, 'shop.example.com', 'WWW. and :8080 and the upper case all fold into one site');
  assert.equal(first.rows[0].count, 4);
  assert.equal(first.rows[0].tips, 3); assert.equal(first.rows[0].pages, 1); assert.equal(first.rows[0].other, 0);
  assert.equal(first.rows[0].notes.length, 2, 'the two newest tips are the summary');
  assert.match(first.rows[0].notes[0], /Search is at the top/);
  assert.equal(first.rows[1].host, 'site0.example.com');
  const all = new Set(); for (let o = 0; o < 601; o += 200) for (const r of kb.sites({ offset: o, limit: 200 }).rows) all.add(r.host);
  assert.equal(all.size, 601);
  assert.ok(![...all].includes(''), 'an item with no address is not a site');
});

test('one site lists its items, and forgetting a site removes exactly those', () => {
  const s = kb.siteItems('www.SHOP.example.com');
  assert.equal(s.total, 4); assert.equal(s.rows.length, 4);
  assert.equal(kb.forgetSite('shop.example.com'), 4);
  assert.equal(kb.siteItems('shop.example.com').total, 0);
  assert.equal(kb.counts().sites, 600);
  assert.equal(kb.counts().tasks, 2500, 'nothing else was touched');
});

test('entities page by type with their own counts, You excluded', () => {
  const people = mem.entitiesPage({ type: 'person', limit: 50 });
  assert.ok(people.total >= 300);
  assert.equal(people.rows.length, 50);
  assert.ok(people.rows.every((e) => e.type === 'person' && e.id !== mem.YOU));
  assert.ok(people.rows.some((e) => e.relations >= 1), 'each row carries its relation count');
  const orgs = mem.entitiesPage({ type: 'organization', limit: 200 });
  assert.equal(orgs.total, 40);
  assert.equal(mem.entitiesPage({ type: 'not-a-type', limit: 1 }).total, mem.counts().entities, 'an unknown type means all');
  const ids = new Set(); for (let o = 0; o < people.total; o += 100) for (const e of mem.entitiesPage({ type: 'person', offset: o, limit: 100 }).rows) ids.add(e.id);
  assert.equal(ids.size, people.total, 'paging through reaches every person exactly once');
});

test('facts and keywords page, and the counts add up', () => {
  const r = mem.relationsPage({ limit: 100 });
  assert.equal(r.total, 250); assert.equal(r.rows.length, 100);
  assert.ok(r.rows.every((x) => x.subj_name && x.text));
  assert.equal(mem.relationsPage({ offset: 200, limit: 100 }).rows.length, 50);
  const k = mem.keywordsPage({ limit: 10 });
  assert.equal(k.total, 3);
  assert.deepEqual(k.rows.map((x) => x.word), ['alpha', 'beta', 'gamma']);
  assert.equal(k.rows[0].entities.length, 2);
  const c = mem.counts();
  assert.equal(c.relations, 250); assert.equal(c.keywords, 3);
  assert.equal(c.byType.organization, 40);
  assert.equal(c.entities, Object.values(c.byType).reduce((a, b) => a + b, 0));
});

test('the rpc channels answer, and the change counter moves only when something is written', async () => {
  const rpc = createRpc({ runner: { run: async () => ({}) }, push: () => {} });
  const a = await rpc('brain:rev', []);
  assert.equal(await rpc('brain:rev', []), a, 'reading changes nothing');
  assert.equal((await rpc('brain:counts', [])).tasks, 2500);
  assert.equal((await rpc('kb:page', [{ tab: 'tasks', limit: 7 }])).rows.length, 7);
  mem.entity('Someone new', 'person');
  assert.notEqual(await rpc('brain:rev', []), a, 'a write moves it');
});

test('lists can be ordered, and an unknown order falls back instead of reaching the SQL', () => {
  const t = (sort) => kb.page({ tab: 'tasks', sort, limit: 3 }).rows.map((r) => r.title);
  assert.deepEqual(t('newest'), ['task 0', 'task 1', 'task 2']);
  assert.deepEqual(t('oldest'), ['task 2499', 'task 2498', 'task 2497']);
  assert.deepEqual(t("newest; DROP TABLE knowledge"), ['task 0', 'task 1', 'task 2'], 'an unknown name is the default');
  assert.equal(kb.counts().tasks, 2500, 'and nothing was dropped');
  assert.equal(kb.page({ tab: 'docs', sort: 'name', limit: 1 }).rows[0].title, 'data 0');
  db.prepare("UPDATE knowledge SET use_count = 9 WHERE title = 'doc 77'").run();
  assert.equal(kb.page({ tab: 'docs', sort: 'used', limit: 1 }).rows[0].title, 'doc 77');
  assert.equal(kb.sites({ sort: 'name', limit: 1 }).rows[0].host, 'site0.example.com');
  assert.equal(kb.sites({ sort: 'recent', limit: 1 }).rows[0].host, 'site0.example.com');
  // entities
  const e = (sort) => mem.entitiesPage({ sort, limit: 2 }).rows.map((x) => x.name);
  assert.equal(e('name')[0], 'Acme 0');
  const names = mem.entitiesPage({ sort: 'name', limit: 200 }).rows.map((x) => x.name.toLowerCase());
  assert.ok(names.length > 100 && names.every((n, k) => k === 0 || names[k - 1] <= n), 'case-insensitive A to Z');
  db.prepare("UPDATE entities SET use_count = 50 WHERE name = 'Person 9'").run();
  assert.equal(e('used')[0], 'Person 9');
  assert.equal(mem.entitiesPage({ sort: 'oldest', limit: 1 }).rows.length, 1);
  assert.deepEqual(mem.entitiesPage({ sort: 'nonsense', limit: 3 }).rows.map((x) => x.id), mem.entitiesPage({ limit: 3 }).rows.map((x) => x.id));
  // facts
  const rid = db.prepare("SELECT id FROM relations WHERE text = 'Person 100 works at Acme 20'").get().id;
  db.prepare('UPDATE relations SET use_count = 30, pinned = 1 WHERE id = ?').run(rid);
  assert.equal(mem.relationsPage({ sort: 'used', limit: 1 }).rows[0].id, rid);
  assert.equal(mem.relationsPage({ sort: 'pinned', limit: 1 }).rows[0].id, rid);
  assert.ok(mem.relationsPage({ sort: 'oldest', limit: 1 }).rows[0].created <= mem.relationsPage({ sort: 'recent', limit: 1 }).rows[0].created);
  // keywords: a word on three entities comes first when ordered by links, last when alphabetical
  for (const n of ['Person 3', 'Person 4', 'Person 5']) mem.addKeywords(mem.entity(n, 'person'), ['zulu'], 'ai');
  assert.deepEqual(mem.keywordsPage({ sort: 'linked', limit: 2 }).rows.map((x) => x.word), ['zulu', 'alpha']);
  assert.deepEqual(mem.keywordsPage({ limit: 4 }).rows.map((x) => x.word), ['alpha', 'beta', 'gamma', 'zulu']);
  assert.equal(mem.keywordsPage({ sort: 'linked', limit: 1 }).rows[0].entities.length, 3);
});

test('a list can be narrowed by what was typed, across the whole list and not only the loaded rows', () => {
  const t = kb.page({ tab: 'tasks', q: 'thing 24', limit: 200 });
  assert.equal(t.total, 111, 'thing 24, 240-249 and 2400-2499');
  assert.equal(t.rows.length, 111); assert.ok(t.rows.every((r) => /thing 24/.test(r.preview)));
  assert.equal(kb.page({ tab: 'tasks', q: 'THING 24' }).total, 111, 'case does not matter');
  assert.equal(kb.page({ tab: 'tasks', q: '  ' }).total, 2500, 'blank means everything');
  assert.equal(kb.page({ tab: 'tasks', q: '%' }).total, 0, 'a % is a letter, not a wildcard');
  assert.equal(kb.page({ tab: 'tasks', q: "x' OR '1'='1" }).total, 0);
  assert.equal(kb.page({ tab: 'docs', q: 'doc 7', limit: 50 }).total, 11);
  assert.equal(kb.page({ tab: 'tasks', q: 'thing 24', offset: 100, limit: 50 }).rows.length, 11, 'paging works inside the narrowed list');
  assert.equal(kb.sites({ q: 'site12', limit: 50 }).total, 11);
  assert.ok(kb.sites({ q: 'site12', limit: 50 }).rows.every((r) => r.host.includes('site12')));
  assert.equal(mem.entitiesPage({ q: 'acme 3', limit: 50 }).total, 11);
  assert.equal(mem.entitiesPage({ type: 'organization', q: 'acme 3', limit: 50 }).total, 11);
  assert.equal(mem.entitiesPage({ type: 'person', q: 'acme 3', limit: 50 }).total, 0, 'the type still applies');
  assert.equal(mem.relationsPage({ q: 'works at acme 7', limit: 50 }).total, 7);
  assert.equal(mem.keywordsPage({ q: 'alp', limit: 5 }).total, 1);
  assert.deepEqual(mem.keywordsPage({ q: 'alp', limit: 5 }).rows.map((x) => x.word), ['alpha']);
  assert.equal(mem.keywordsPage({ q: 'alp', sort: 'linked', limit: 5 }).rows.length, 1);
});

test('a page is quick even with thousands of rows', () => {
  const t = performance.now();
  kb.page({ tab: 'tasks', offset: 1200, limit: 50 }); mem.entitiesPage({ limit: 50 }); mem.relationsPage({ limit: 50 }); kb.sites({ limit: 50 }); kb.counts(); mem.counts();
  assert.ok(performance.now() - t < 1500, `took ${Math.round(performance.now() - t)} ms`);
});
