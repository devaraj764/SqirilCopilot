import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

// The real core, in this process, on a free port with its own data folder, and a pretend extension and control panel.
process.env.SQIRIL_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-reconnect-'));
process.env.SQIRIL_EXT_WAIT_MS = '1200';
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const port = await freePort();
const token = 'reconnect-test-token-0123456789abcdef';
const { start } = await import('../packages/core/server.js');
const core = await start({ port: port, token, log: () => {} });

// Listeners are attached the moment the socket is made: the core sends a waiting call in the same packet that accepts the connection.
const open = (kind, origin, onMessage) => new Promise((res, rej) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/${kind}?token=${token}`, { origin });
  if (onMessage) ws.on('message', (raw) => onMessage(ws, JSON.parse(String(raw))));
  ws.on('open', () => res(ws));
  ws.on('error', rej);
});
const panel = () => open('ui', `http://127.0.0.1:${port}`);
const EXT_ORIGIN = 'chrome-extension://aaaabbbbccccddddeeeeffffgggghhhh';
const extension = (onCall = (ws, m) => ws.send(JSON.stringify({ id: m.id, result: { ok: true, method: m.method } }))) =>
  open('ext', EXT_ORIGIN, (ws, m) => {
    if (m.method === 'ext.info') return ws.send(JSON.stringify({ id: m.id, result: { version: '0.1.0', protocol: 1 } })); // the core asks this itself when an extension connects
    if (m.method) onCall(ws, m);
  });
let n = 0;
const ask = (ui, method = 'tabs.list') => new Promise((res) => {
  const id = ++n;
  const h = (raw) => { const m = JSON.parse(String(raw)); if (m.type === 'result' && m.id === id) { ui.off('message', h); res(m); } };
  ui.on('message', h);
  ui.send(JSON.stringify({ type: 'cmd', id, method, params: {} }));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const closed = (ws) => new Promise((r) => (ws.readyState === 3 ? r() : ws.on('close', r)));

test('a call made while the extension is away waits for it and then gets its answer', async () => {
  const ui = await panel();
  const t0 = Date.now();
  const answer = ask(ui);
  await sleep(300);
  const ext = await extension();
  const r = await answer;
  const took = Date.now() - t0;
  assert.equal(r.error, undefined);
  assert.equal(r.result.ok, true);
  assert.ok(took >= 280 && took < 1100, `took ${took} ms`);
  ext.close(); ui.close();
  await sleep(100);
});

test('with no extension at all the call fails after the wait, and says it waited', async () => {
  const ui = await panel();
  const t0 = Date.now();
  const r = await ask(ui);
  const took = Date.now() - t0;
  assert.match(r.error, /not connected/);
  assert.match(r.error, /waited 1 s/);
  assert.ok(took >= 1100 && took < 3000, `took ${took} ms`);
  ui.close();
});

test('if the extension drops in the middle of a call, that call fails at once, not after 30 s', async () => {
  const ext = await extension((ws) => ws.close()); // gets the call, then goes away without answering
  const ui = await panel();
  const t0 = Date.now();
  const r = await ask(ui);
  assert.match(r.error, /disconnected/);
  assert.ok(Date.now() - t0 < 1000);
  ui.close();
  await sleep(100);
});

test('a second extension connection replaces the first, and calls still work', async () => {
  const first = await extension();
  const second = await extension();
  await closed(first);
  const ui = await panel();
  const r = await ask(ui);
  assert.equal(r.result.ok, true);
  second.close(); ui.close();
  await sleep(100);
});

test('the panel is told when Chrome has an older extension than the app ships', async () => {
  const ui = await panel();
  const told = new Promise((res) => ui.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.type === 'status' && m.extVersion) res(m.extVersion); }));
  const ext = await open('ext', EXT_ORIGIN, (ws, m) => { if (m.method === 'ext.info') ws.send(JSON.stringify({ id: m.id, result: { version: '0.0.1' } })); });
  const v = await told;
  assert.equal(v.state, 'update');
  assert.equal(v.loaded, '0.0.1');
  ext.close(); ui.close();
  await sleep(100);
});

test.after(() => { core.close(); fs.rmSync(process.env.SQIRIL_DATA, { recursive: true, force: true }); setTimeout(() => process.exit(0), 100).unref?.(); });

test('a call sent to a new extension connection survives the old connection closing a moment later', async () => {
  const first = await extension(() => {}); // never answers
  const ui = await panel();
  const lost = ask(ui); // goes to the first connection
  await sleep(50);
  const second = await extension();
  const r = await ask(ui); // goes to the second, while the first is still closing
  assert.equal(r.result?.ok, true, JSON.stringify(r));
  assert.match((await lost).error, /disconnected/); // the call that was with the old one is lost with it, at once
  first.close(); second.close(); ui.close();
  await sleep(100);
});
