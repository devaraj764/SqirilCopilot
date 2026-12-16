import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

// The real host program (built by `cargo build --release` in apps/desktop/host) speaking Chrome's framing to a real core.
const HOST = path.resolve('apps/desktop/host/target/release/sqiril-host' + (process.platform === 'win32' ? '.exe' : ''));
const have = fs.existsSync(HOST) && process.platform !== 'win32';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-host-home-'));
process.env.HOME = home; // the host and the core both find ~/.sqiril-copilot from here
process.env.SQIRIL_DATA = path.join(home, '.sqiril-copilot');
const token = 'hosttesttoken0123456789abcdef0123';
const dir = path.join(home, '.sqiril-copilot');
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
fs.writeFileSync(path.join(dir, 'token'), token, { mode: 0o600 });

const { start } = await import('../packages/core/server.js');
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

// Chrome's side of the pipe.
const chrome = () => {
  const p = spawn(HOST, ['chrome-extension://djaeaiilohfeoeebginkgioehmocfdkg/'], { env: { ...process.env, HOME: home }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = Buffer.alloc(0); const got = []; const waiters = [];
  p.stdout.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
      const n = buf.readUInt32LE(0);
      assert.ok(n <= 1024 * 1024, 'Chrome would refuse a frame over 1 MiB');
      got.push(JSON.parse(buf.subarray(4, 4 + n).toString())); buf = buf.subarray(4 + n);
      waiters.splice(0).forEach((w) => w());
    }
  });
  const next = async () => { while (!got.length) await new Promise((r) => waiters.push(r)); return got.shift(); };
  const send = (o) => { const b = Buffer.from(JSON.stringify(o)); const h = Buffer.alloc(4); h.writeUInt32LE(b.length); p.stdin.write(Buffer.concat([h, b])); };
  const exited = new Promise((r) => p.on('exit', (c) => r(c)));
  return { p, next, send, exited };
};
// The extension's side: joins chunks the way background.js does.
const join = async (c) => {
  let m = await c.next();
  if (!m.sqirilChunk) return m;
  const parts = []; let n = m.sqirilChunk.n;
  for (;;) { parts[m.sqirilChunk.i] = m.sqirilChunk.d; if (parts.filter((x) => x !== undefined).length === n) break; m = await c.next(); }
  return JSON.parse(parts.join(''));
};

test('the host links Chrome to the core, both ways, including a message over 1 MiB', { skip: !have && 'build apps/desktop/host first' }, async () => {
  const port = await freePort();
  const core = await start({ port, token, log: () => {}, ipc: dir });
  const ui = await new Promise((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}/ui?token=${token}`, { origin: `http://127.0.0.1:${port}` }); w.on('open', () => res(w)); w.on('error', rej); });
  const results = new Map();
  ui.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.type === 'result') results.get(m.id)?.(m); });
  const ask = (id, method, params = {}) => new Promise((r) => { results.set(id, r); ui.send(JSON.stringify({ type: 'cmd', id, method, params })); });

  const c = chrome();
  assert.deepEqual(await c.next(), { type: 'ready' });
  const info = await c.next();
  assert.equal(info.method, 'ext.info');
  c.send({ id: info.id, result: { version: '0.2.0', protocol: 1 } });

  // panel -> core -> host -> Chrome, and the answer back; the answer is far over Chrome's limit going the other way
  const big = 'é"日'.repeat(500_000);
  const asked = ask(1, 'tabs.list', { note: big });
  const call = await join(c);
  assert.equal(call.method, 'tabs.list');
  let d; const same = (a, b) => a === b || `differs: lengths ${a?.length} vs ${b?.length}, first difference at ${(d = [...Array(Math.min(a?.length ?? 0, b.length)).keys()].find((i) => a[i] !== b[i]))}: ${JSON.stringify(a.slice(d - 6, d + 40))}`;
  assert.equal(same(call.params.note, big), true, 'a 1.5 MB command arrives whole after chunking');
  c.send({ id: call.id, result: { tabs: [1, 2, 3], echo: big }}); // Chrome -> host has a far higher limit
  const r = await asked;
  assert.deepEqual(r.result.tabs, [1, 2, 3]);
  assert.equal(same(r.result.echo, big), true);

  // closing Chrome's end ends the host, and the core notices
  c.p.stdin.end();
  assert.equal(await c.exited, 0);
  ui.close(); core.close();
});

test('with the wrong token the host says so and exits', { skip: !have && 'build apps/desktop/host first' }, async () => {
  const port = await freePort();
  const core = await start({ port, token: 'anothertoken0123456789abcdef012345', log: () => {}, ipc: dir });
  const c = chrome();
  const m = await c.next();
  assert.equal(m.type, 'host-error');
  assert.match(m.error, /did not accept/);
  assert.equal(await c.exited, 1);
  core.close();
});

test('with no app running the host says so and exits', { skip: !have && 'build apps/desktop/host first' }, async () => {
  const c = chrome();
  const m = await c.next();
  assert.equal(m.type, 'host-error');
  assert.match(m.error, /not running/);
  assert.equal(await c.exited, 1);
});
