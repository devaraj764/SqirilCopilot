import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

// The side panel lives inside the extension and needs the token; over the native link nothing is pasted, so the extension asks for it.
process.env.SQIRIL_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-paneltoken-'));
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const port = await freePort();
const token = 'panel-token-test-0123456789abcdefghij';
const { start } = await import('../packages/core/server.js');
const core = await start({ port, token, log: () => {} });

test('an authenticated extension link can ask for the panel token and port', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ext?token=${token}`, { origin: 'chrome-extension://aaaabbbbccccddddeeeeffffgggghhhh' });
  ws.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.method === 'ext.info') ws.send(JSON.stringify({ id: m.id, result: { version: '0.2.1', protocol: 1 } })); });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  const answer = await new Promise((res) => {
    ws.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.type === 'rpc-result' && m.id === 7) res(m); });
    ws.send(JSON.stringify({ type: 'rpc', id: 7, ch: 'ext:panelToken', args: [] }));
  });
  assert.deepEqual(answer.result, { token, port });
  ws.close();
});

test('a connection without the token never gets that far', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ext?token=wrong`, { origin: 'chrome-extension://aaaabbbbccccddddeeeeffffgggghhhh' });
  const code = await new Promise((res) => { ws.on('close', (c) => res(c)); ws.on('error', () => res('error')); ws.on('unexpected-response', () => res('rejected')); });
  assert.notEqual(code, undefined);
  assert.ok(code === 'rejected' || code === 'error' || code >= 4000 || code === 1006);
});

test.after(() => core.close?.());
