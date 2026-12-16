import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const c = await import('../packages/core/lib/sites/connectors.js');

test('every ready-made connector has a guide, a key page, a test call and only its own https host', () => {
  const ids = new Set();
  for (const e of c.CATALOG) {
    assert.ok(!ids.has(e.id), `duplicate id ${e.id}`); ids.add(e.id);
    assert.match(e.id, /^[a-z0-9-]+$/);
    assert.ok(e.hosts.length && e.hosts.every((h) => /^[a-z0-9.-]+\.[a-z]+$/.test(h)), `${e.id}: hosts`);
    assert.match(e.keyUrl, /^https:\/\//, `${e.id}: key page`);
    assert.ok(e.test?.path?.startsWith('/'), `${e.id}: test call`);
    assert.ok(['bearer', 'header', 'basic', 'query'].includes(e.auth.type), `${e.id}: auth`);
    assert.match(c.guideFor(e.id), /^# /, `${e.id}: guide`);
  }
  assert.ok(c.CATALOG.length >= 30);
});
