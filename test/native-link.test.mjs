import test from 'node:test';
import assert from 'node:assert/strict';

// A pretend chrome.runtime port, and the global chrome that NativeLink reads lastError from.
globalThis.chrome = { runtime: { lastError: undefined } };
const { NativeLink, openNative } = await import('../apps/extension/native-link.js');
const fakePort = () => {
  const p = { sent: [], disconnected: false, on: { m: [], d: [] },
    onMessage: { addListener: (f) => p.on.m.push(f) }, onDisconnect: { addListener: (f) => p.on.d.push(f) },
    postMessage: (o) => p.sent.push(o), disconnect: () => { p.disconnected = true; },
    deliver: (o) => p.on.m.forEach((f) => f(o)), drop: () => p.on.d.forEach((f) => f()) };
  return p;
};

test('it is open only after the host says ready', () => {
  const port = fakePort(); const link = new NativeLink(port);
  let opened = 0; link.onopen = () => opened++;
  assert.equal(link.readyState, 0);
  port.deliver({ type: 'ready' });
  assert.equal(link.readyState, 1); assert.equal(opened, 1);
});

test('messages are handed on as text, and send() posts parsed JSON', () => {
  const port = fakePort(); const link = new NativeLink(port); const got = [];
  link.onmessage = (e) => got.push(JSON.parse(e.data));
  port.deliver({ type: 'ready' });
  port.deliver({ id: 1, method: 'tabs.list', params: {} });
  assert.deepEqual(got, [{ id: 1, method: 'tabs.list', params: {} }]);
  link.send('{"id":1,"result":[1]}');
  assert.deepEqual(port.sent, [{ id: 1, result: [1] }]);
});

test('chunks are joined in order whatever order they arrive in, and two messages do not mix', () => {
  const port = fakePort(); const link = new NativeLink(port); const got = [];
  link.onmessage = (e) => got.push(e.data);
  port.deliver({ type: 'ready' });
  const text = JSON.stringify({ id: 5, params: { note: 'é日"'.repeat(100) } });
  const other = JSON.stringify({ id: 6 });
  const cut = (t, id, n) => { const k = Math.ceil(t.length / n); return Array.from({ length: n }, (_, i) => ({ sqirilChunk: { id, i, n, d: t.slice(i * k, (i + 1) * k) } })); };
  const a = cut(text, 1, 3), b = cut(other, 2, 2);
  [a[2], b[0], a[0], b[1], a[1]].forEach((c) => port.deliver(c));
  assert.deepEqual(got, [other, text]);
});

test('a host error is the reason the link closes', async () => {
  const port = fakePort(); const link = new NativeLink(port);
  const closed = new Promise((r) => (link.onclose = r));
  port.deliver({ type: 'host-error', error: 'The Sqiril app is not running.' });
  port.drop();
  assert.equal((await closed).reason, 'The Sqiril app is not running.');
  assert.equal(link.readyState, 3);
});

test('openNative: resolves with the link when ready, with the error when not', async () => {
  let port = fakePort();
  chrome.runtime.connectNative = () => port;
  const ok = openNative(); port.deliver({ type: 'ready' });
  assert.equal((await ok).link.readyState, 1);

  port = fakePort();
  const bad = openNative(); chrome.runtime.lastError = { message: 'Specified native messaging host not found.' }; port.drop();
  assert.equal((await bad).error, 'Specified native messaging host not found.');
  chrome.runtime.lastError = undefined;

  chrome.runtime.connectNative = () => { throw new Error('no permission'); };
  assert.equal((await openNative()).error, 'no permission');
});

test('close() disconnects the port and tells the owner once', async () => {
  const port = fakePort(); const link = new NativeLink(port); let n = 0;
  link.onclose = () => n++;
  port.deliver({ type: 'ready' });
  link.close(); link.close();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(port.disconnected, true); assert.equal(n, 1);
});
