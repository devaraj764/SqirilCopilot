import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SQIRIL_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-rpc-'));
const { createRpc } = await import('../packages/core/rpc.js');

function rpcWith(run) {
  const pushed = [];
  const rpc = createRpc({ runner: { run }, push: (ch, data) => pushed.push({ ch, data }) });
  return { rpc, pushed };
}
const tick = () => new Promise((r) => setTimeout(r, 20));

test('a task started while another runs tells the chat, and is not an unhandled rejection', async () => {
  const seen = [];
  const onUnhandled = (e) => seen.push(e);
  process.on('unhandledRejection', onUnhandled);
  const { rpc, pushed } = rpcWith(async () => { throw new Error('A task is already running'); });
  await rpc('agent:run', ['do it', [], 'general', {}]);
  await tick();
  process.off('unhandledRejection', onUnhandled);
  assert.deepEqual(seen, []);
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].ch, 'agent:event');
  assert.equal(pushed[0].data.kind, 'error');
  assert.match(pushed[0].data.text, /already running.*Stop/);
});

test('another refusal at the start (an unknown agent) is shown as it is', async () => {
  const { rpc, pushed } = rpcWith(async () => { throw new Error('Unknown agent nope'); });
  await rpc('agent:run', ['x']);
  await tick();
  assert.equal(pushed[0].data.text, 'Unknown agent nope');
});

test('a run that starts normally sends nothing extra, and a synchronous throw is caught too', async () => {
  const ok = rpcWith(async () => ({ answer: 'fine' }));
  await ok.rpc('agent:run', ['x']);
  await tick();
  assert.deepEqual(ok.pushed, []);
  const sync = rpcWith(() => { throw new Error('boom'); });
  await sync.rpc('agent:run', ['x']);
  await tick();
  assert.equal(sync.pushed[0].data.text, 'boom');
});

test.after(() => { fs.rmSync(process.env.SQIRIL_DATA, { recursive: true, force: true }); setTimeout(() => process.exit(0), 50).unref?.(); });
