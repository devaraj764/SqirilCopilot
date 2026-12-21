import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { getDb } = await import('../packages/core/lib/base/db.js');
const mem = await import('../packages/core/lib/brain/memory.js');
const lay = await import('../apps/panel/src/lib/graph-layout.ts');

const reset = () => getDb().exec('DELETE FROM relations; DELETE FROM entities WHERE id <> 1; DELETE FROM keywords; DELETE FROM mentions;');
const ids = (g) => g.nodes.map((n) => n.name).sort();

test('graph(): You and the entities with the most going on, and only the relations that join two of them', () => {
  reset();
  mem.relate({ pred: 'works_at', obj: 'Acme', objType: 'organization', text: 'Works at Acme' });
  mem.relate({ pred: 'manager', obj: 'Priya Nair', objType: 'person', text: 'Priya is the manager' });
  mem.relate({ subj: 'Priya Nair', pred: 'works_at', obj: 'Acme', text: 'Priya works at Acme' });
  mem.relate({ pred: 'answer_style', value: 'short answers', text: 'Prefers short answers' });
  mem.entity('Lonely', 'thing');
  const g = mem.graph();
  assert.deepEqual(ids(g), ['Acme', 'Lonely', 'Priya Nair', 'You']);
  assert.equal(g.nodes[0].name, 'You', 'You comes first'); assert.equal(g.total, 4); assert.equal(g.shown, 4);
  assert.equal(g.edges.length, 3, 'a fact that is only a value is not an edge');
  assert.equal(g.nodes.find((n) => n.name === 'You').facts, 1, 'but it is counted on its entity');
  assert.equal(g.nodes.find((n) => n.name === 'Acme').relations, 2);
  const e = g.edges.find((x) => x.text === 'Works at Acme');
  assert.deepEqual([e.source, e.target, e.pred, e.kind], [1, g.nodes.find((n) => n.name === 'Acme').id, 'works_at', 'user']);
});

test('graph(): a replaced or forgotten relation is not drawn, and the cap keeps the busiest', () => {
  reset();
  const old = mem.relate({ pred: 'lives_in', obj: 'Pune', text: 'Lives in Pune', single: true });
  mem.relate({ pred: 'lives_in', obj: 'Mumbai', text: 'Lives in Mumbai', single: true });
  let g = mem.graph();
  assert.deepEqual(g.edges.map((x) => x.text), ['Lives in Mumbai'], 'Pune was replaced, so only Mumbai is drawn');
  assert.ok(old);
  reset();
  for (let i = 0; i < 40; i++) mem.entity(`Idle ${i}`, 'thing');
  for (const n of ['Acme', 'Beta']) mem.relate({ pred: 'knows', obj: n, text: `Knows ${n}` });
  g = mem.graph({ limit: 20 });
  assert.equal(g.shown, 20); assert.equal(g.total, 43);
  assert.ok(g.nodes.some((n) => n.name === 'Acme') && g.nodes.some((n) => n.name === 'Beta') && g.nodes[0].name === 'You', 'the ones with relations are kept when the rest is cut');
  assert.ok(g.edges.length === 2);
});

test('graph(): a search finds entities by name or alias and brings their neighbours', () => {
  reset();
  mem.relate({ subj: 'Ravi Kumar', pred: 'works_at', obj: 'Acme', text: 'Ravi works at Acme' });
  mem.relate({ pred: 'uses', obj: 'Figma', text: 'Uses Figma' });
  const g = mem.graph({ q: 'ravi' });
  assert.deepEqual(ids(g), ['Acme', 'Ravi Kumar']);
  assert.equal(g.edges.length, 1);
  assert.deepEqual(mem.graph({ q: 'nobody-here' }).nodes, []);
  assert.deepEqual(mem.graph({ q: 'nobody-here' }).edges, []);
});

const ring = (n) => {
  const nodes = Array.from({ length: n }, (_, i) => ({ id: i, x: 0, y: 0, vx: 0, vy: 0, r: i === 0 ? 18 : 8, pin: false }));
  lay.seed(n).forEach((p, i) => { nodes[i].x = p.x; nodes[i].y = p.y; });
  const links = nodes.slice(1).map((b, i) => ({ a: nodes[i % 5], b })); // a few hubs with many leaves
  return { nodes, links };
};

test('layout: settles without NaN, never leaves two nodes overlapping, and is the same every time', () => {
  const run = () => { const g = ring(60); lay.settle(g.nodes, g.links); return g.nodes; };
  const a = run(), b = run();
  assert.ok(a.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
  assert.deepEqual(a.map((p) => [p.x, p.y]), b.map((p) => [p.x, p.y]), 'same graph, same picture');
  let worst = Infinity;
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) worst = Math.min(worst, Math.hypot(a[i].x - a[j].x, a[i].y - a[j].y) - (a[i].r + a[j].r));
  assert.ok(worst > -2, `nodes overlap by ${-worst}`);
});

test('layout: linked nodes end up closer than unlinked ones, and two nodes on the same spot are split', () => {
  const g = ring(40); lay.settle(g.nodes, g.links);
  const linked = new Set(g.links.map((l) => `${l.a.id}-${l.b.id}`));
  let lSum = 0, lN = 0, uSum = 0, uN = 0;
  for (let i = 0; i < 40; i++) for (let j = i + 1; j < 40; j++) { const d = Math.hypot(g.nodes[i].x - g.nodes[j].x, g.nodes[i].y - g.nodes[j].y); if (linked.has(`${i}-${j}`) || linked.has(`${j}-${i}`)) { lSum += d; lN++; } else { uSum += d; uN++; } }
  assert.ok(lSum / lN < uSum / uN, `linked ${lSum / lN} vs unlinked ${uSum / uN}`);
  const two = [0, 1].map((i) => ({ id: i, x: 5, y: 5, vx: 0, vy: 0, r: 8, pin: false }));
  lay.settle(two, []); assert.ok(Math.hypot(two[0].x - two[1].x, two[0].y - two[1].y) > 16, 'split apart');
  const pinned = { id: 9, x: 40, y: 40, vx: 0, vy: 0, r: 8, pin: true }; lay.step([pinned, two[0]], [], 1); assert.deepEqual([pinned.x, pinned.y], [40, 40], 'a pinned node stays where it was put');
});

test('layout helpers: the box around nodes, and the distance from a point to an edge', () => {
  assert.deepEqual(lay.bounds([{ id: 1, x: 10, y: 20, vx: 0, vy: 0, r: 5, pin: false }, { id: 2, x: -10, y: 0, vx: 0, vy: 0, r: 5, pin: false }]), { x0: -15, y0: -5, x1: 15, y1: 25 });
  assert.equal(lay.distToSegment(5, 5, 0, 0, 10, 0), 5); assert.equal(lay.distToSegment(-3, 4, 0, 0, 10, 0), 5, 'past the end: the distance to the end'); assert.equal(lay.distToSegment(1, 1, 2, 2, 2, 2), Math.hypot(1, 1));
});
