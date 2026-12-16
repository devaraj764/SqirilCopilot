import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// The launch code: used once, still accepted for a moment by the same browser, and an already signed-in browser never sees the locked page.
const { start, loadToken } = await import('../packages/core/server.js');
const port = 18700 + Math.floor(Math.random() * 200);
const s = await start({ port, log: () => {} });
const token = loadToken();
const code = async () => (await (await fetch(`http://127.0.0.1:${port}/launch`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })).json()).code;
const get = (p, cookie) => fetch(`http://127.0.0.1:${port}${p}`, { redirect: 'manual', headers: cookie ? { cookie } : {} });

test('a launch code signs in, the address loses the code, and a quick second open still works', async () => {
  const c = await code();
  const a = await get(`/setup?tab=guide&code=${c}`);
  assert.equal(a.status, 302);
  assert.equal(a.headers.get('location'), '/setup?tab=guide');
  const cookie = a.headers.get('set-cookie').split(';')[0];
  const b = await get(`/setup?tab=guide&code=${c}`);
  assert.equal(b.status, 302, 'the same code, opened again at once, is not the locked page');
  assert.equal(b.headers.get('location'), '/setup?tab=guide');
  const d = await get(`/setup?tab=guide&code=nonsense`, cookie);
  assert.equal(d.status, 302, 'already signed in: only the address is cleaned');
  assert.equal(d.headers.get('location'), '/setup?tab=guide');
});

test('a wrong code without a session is still locked out', async () => {
  const r = await get('/setup?tab=guide&code=nonsense');
  assert.equal(r.status, 401);
});

test.after(() => { s.close(); });
