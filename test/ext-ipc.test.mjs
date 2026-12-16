import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

process.env.SQIRIL_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-ipc-data-'));
const { serveExt, ipcPath } = await import('../packages/core/lib/base/ext-ipc.js');
const { start } = await import('../packages/core/server.js');
const token = 'ipc-test-token-0123456789abcdef0123';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-ipc-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A pretend native-messaging host: a socket that sends lines and collects the lines it gets back.
const host = (p, hello) => new Promise((res, rej) => {
  const s = net.connect(p);
  const lines = []; let buf = '';
  const waiters = [];
  s.on('data', (d) => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) { const l = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); lines.push(l); waiters.splice(0).forEach((w) => w()); }
  });
  s.on('error', rej);
  s.on('connect', () => {
    if (hello !== null) s.write(JSON.stringify(hello) + '\n');
    const next = async () => { while (!lines.length) await new Promise((r) => waiters.push(r)); return lines.shift(); };
    res({ s, lines, next, send: (o) => s.write(JSON.stringify(o) + '\n'), closed: new Promise((r) => s.on('close', r)) });
  });
});

test('a host with the right token is linked and its lines arrive as messages', async (t) => {
  if (process.platform === 'win32') return t.skip('pipe path differs');
  const dir = tmp(); const links = [];
  const srv = await serveExt({ dir, token, onLink: (l) => links.push(l) });
  assert.equal(srv.path, ipcPath(dir));
  assert.equal(fs.statSync(srv.path).mode & 0o777, 0o600);
  const h = await host(srv.path, { hello: 'sqiril-host', token });
  assert.deepEqual(await h.next(), { type: 'hello-ok' });
  const got = new Promise((r) => links[0].on('message', r));
  h.send({ type: 'ping' });
  assert.deepEqual(JSON.parse(await got), { type: 'ping' });
  links[0].send(JSON.stringify({ type: 'pong' }));
  assert.deepEqual(await h.next(), { type: 'pong' });
  const closed = new Promise((r) => links[0].on('close', r));
  h.s.destroy();
  await closed;
  srv.close();
  assert.equal(fs.existsSync(srv.path), false);
});

test('a wrong token, a wrong hello or silence is turned away', async (t) => {
  if (process.platform === 'win32') return t.skip('pipe path differs');
  const links = [];
  const srv = await serveExt({ dir: tmp(), token, onLink: (l) => links.push(l) });
  for (const hello of [{ hello: 'sqiril-host', token: 'x'.repeat(36) }, { hello: 'other', token }, { token }]) {
    const h = await host(srv.path, hello);
    assert.deepEqual(await h.next(), { type: 'denied' });
    await h.closed;
  }
  assert.equal(links.length, 0);
  srv.close();
});

test('a stale socket file is replaced; a live core keeps its socket', async (t) => {
  if (process.platform === 'win32') return t.skip('pipe path differs');
  const dir = tmp();
  fs.writeFileSync(ipcPath(dir), ''); // left behind by a crash
  const a = await serveExt({ dir, token, onLink: () => {} });
  assert.ok(a, 'took over the stale file');
  const b = await serveExt({ dir, token, onLink: () => {}, log: () => {} });
  assert.equal(b, null, 'a second core does not steal it');
  const h = await host(a.path, { hello: 'sqiril-host', token });
  assert.deepEqual(await h.next(), { type: 'hello-ok' });
  h.s.destroy(); a.close();
});

test('the real core treats a native host exactly like the WebSocket extension', async (t) => {
  if (process.platform === 'win32') return t.skip('pipe path differs');
  const dir = tmp();
  const port = await new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  const core = await start({ port, token, log: () => {}, ipc: dir });
  const ui = await new Promise((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}/ui?token=${token}`, { origin: `http://127.0.0.1:${port}` }); w.on('open', () => res(w)); w.on('error', rej); });
  const status = []; ui.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.type === 'status') status.push(m); });

  const h = await host(ipcPath(dir), { hello: 'sqiril-host', token });
  assert.deepEqual(await h.next(), { type: 'hello-ok' });
  // The core asks the extension for its version; answer it, and answer a command from the panel.
  const call = await h.next();
  assert.equal(call.method, 'ext.info');
  h.send({ id: call.id, result: { version: '0.1.0', protocol: 1 } });
  const answered = new Promise((res) => ui.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.type === 'result' && m.id === 77) res(m); }));
  ui.send(JSON.stringify({ type: 'cmd', id: 77, method: 'tabs.list', params: {} }));
  const cmd = await h.next();
  assert.equal(cmd.method, 'tabs.list');
  h.send({ id: cmd.id, result: [{ id: 1 }] });
  assert.deepEqual((await answered).result, [{ id: 1 }]);
  await sleep(100);
  assert.equal(status.at(-1).extension, true);
  assert.equal(status.at(-1).extVersion.state, 'update', 'an old extension over the native path is told to reload');

  h.s.destroy();
  await sleep(200);
  ui.close();
  core.close();
});

test('a multi-byte character split between two socket reads stays whole', async (t) => {
  if (process.platform === 'win32') return t.skip('pipe path differs');
  const links = [];
  const srv = await serveExt({ dir: tmp(), token, onLink: (l) => links.push(l) });
  const h = await host(srv.path, { hello: 'sqiril-host', token });
  await h.next();
  const got = new Promise((r) => links[0].on('message', r));
  // Cut the line in the middle of the 3-byte character 日, and send the halves apart.
  const bytes = Buffer.from(JSON.stringify({ note: 'a日b' }) + '\n');
  const cut = bytes.indexOf(0xe6) + 1;
  h.s.write(bytes.subarray(0, cut));
  await sleep(50);
  h.s.write(bytes.subarray(cut));
  assert.deepEqual(JSON.parse(await got), { note: 'a日b' });
  h.s.destroy(); srv.close();
});
