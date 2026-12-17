import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { runScript } from '../packages/core/lib/agent/script-tool.js';
import { runTool } from '../packages/core/lib/agent/tools.js';
import * as settings from '../packages/core/lib/base/settings.js';

const rec = () => { const seen = []; return { seen, callTool: async (n, a) => { seen.push([n, a]); return `ok ${n}`; } }; };

test('a script can loop over tool calls and return a value', async () => {
  const { seen, callTool } = rec();
  const r = await runScript(`const out=[]; for (const u of ['a','b','c']) { await tools.navigate({url:u}); out.push(await tools.read_elements({selector:'h1'})); } console.log('done'); return out.length;`, { callTool });
  assert.equal(r.ok, true);
  assert.match(r.text, /done/);
  assert.match(r.text, /returned: 3/);
  assert.deepEqual(seen.map((x) => x[0]), ['navigate', 'read_elements', 'navigate', 'read_elements', 'navigate', 'read_elements']);
});

test('the sandbox has no process, require, fetch or timers', async () => {
  const r = await runScript(`return [typeof process, typeof require, typeof fetch, typeof setTimeout, typeof globalThis.Buffer]`, { callTool: rec().callTool });
  assert.match(r.text, /\["undefined","undefined","undefined","undefined","undefined"\]/);
});

test('only the browser tools can be called: not commands, files or questions', async () => {
  const { seen, callTool } = rec();
  const r = await runScript(`await tools.run_command({command:'ls'}); return 1`, { callTool });
  assert.equal(r.ok, false);
  assert.match(r.text, /does not exist here/);
  assert.equal(seen.length, 0);
});

test('a busy loop, too many calls and Stop all end the script', async () => {
  assert.match((await runScript(`while(true){}`, { callTool: rec().callTool, limits: { ms: 500 } })).text, /longer than|stopped/i);
  const { seen, callTool } = rec();
  const many = await runScript(`for (let i=0;i<10;i++) await tools.wait({ms:1}); return 1`, { callTool, limits: { calls: 3 } });
  assert.equal(many.ok, false); assert.equal(seen.length, 3); assert.match(many.text, /at most 3/);
  let stop = false; const s2 = [];
  const r = await runScript(`for (let i=0;i<10;i++) await tools.wait({ms:1}); return 1`, { callTool: async (n) => { s2.push(n); stop = true; return 'ok'; }, isStopped: () => stop });
  assert.equal(r.ok, false); assert.equal(s2.length, 1); assert.match(r.text, /Stop/);
});

test('a denied action stops the script and nothing after it runs', async () => {
  const seen = [];
  const r = await runScript(`await tools.click({name:'Send'}); await tools.click({name:'Other'}); return 1`, { callTool: async (n, a) => { seen.push(a.name); return 'denied: the user did not approve it'; } });
  assert.equal(r.ok, false); assert.deepEqual(seen, ['Send']); assert.match(r.text, /did not approve/);
});

test('three failures in a row end the script; a caught failure does not', async () => {
  const bad = await runScript(`for (let i=0;i<10;i++) { try { await tools.click({name:'x'}) } catch (e) {} } return 1`, { callTool: async () => { throw new Error('no such element'); } });
  assert.match(bad.text, /3 tool calls failed in a row/);
  let n = 0;
  const ok = await runScript(`let m=0; for (let i=0;i<4;i++) { try { await tools.click({name:'x'}) } catch (e) { m++ } } return m`, { callTool: async () => { if (++n === 2) throw new Error('once'); return 'ok'; } });
  assert.equal(ok.ok, true); assert.match(ok.text, /returned: 1/);
});

test('actions started together still run one at a time, in order', async () => {
  const order = []; let busy = false;
  const r = await runScript(`await Promise.all([tools.click({name:'a'}), tools.click({name:'b'}), tools.click({name:'c'})]); return 'x'`, { callTool: async (n, a) => { assert.equal(busy, false); busy = true; await new Promise((r) => setTimeout(r, 10)); order.push(a.name); busy = false; return 'ok'; } });
  assert.equal(r.ok, true); assert.deepEqual(order, ['a', 'b', 'c']);
});

test('a script with a syntax error reports it', async () => {
  const r = await runScript(`this is not javascript(`, { callTool: rec().callTool });
  assert.equal(r.ok, false); assert.match(r.text, /did not compile/);
});

test('run_script is off until the user turns it on', async () => {
  await settings.save({ allowScripts: false });
  const r = await runTool('run_script', { code: 'return 1' }, { page: { wc: { getURL: () => 'https://example.com/' } }, confirm: async () => true, noSnap: true });
  assert.match(String(r), /turned off/);
});

test('inside a script a risky click asks every time, and one No stops the loop', async () => {
  await settings.save({ allowScripts: true, checkSiteRules: false });
  const clicked = []; const asked = [];
  const page = {
    isPrivate: false, wc: { getURL: () => 'https://mail.example.com/' },
    clickableId: async (name) => name, targetInfo: async ({ id }) => ({ label: id }),
    click: async (id) => { clicked.push(id); return `clicked ${id}`; }, focusTab: async () => {},
  };
  const answers = [true, false];
  const confirm = async (q) => { asked.push(q); return answers.shift() ?? false; };
  const r = String(await runTool('run_script', { code: `await tools.click({name:'Send'}); await tools.click({name:'Send'}); await tools.click({name:'Open'}); return 'end'` }, { page, confirm, noSnap: true }));
  assert.equal(asked.length, 2);            // the second Send did not ride on the first approval
  assert.deepEqual(clicked, ['Send']);      // the refused one, and everything after it, did not run
  assert.match(r, /did not approve/);
  await settings.save({ allowScripts: false });
});

test('time spent waiting for the user does not count against the time limit', async () => {
  const clock = { waited: 0, since: 0 };
  // 300 ms limit; the one call "waits for the user" for 600 ms, which is recorded in the clock, so the script still finishes
  const slow = async () => { const t = clock.since = Date.now(); await new Promise((r) => setTimeout(r, 600)); clock.waited += Date.now() - t; clock.since = 0; return 'ok'; };
  const r = await runScript(`await tools.click({name:'Send'}); return 'done'`, { callTool: slow, clock, limits: { ms: 300 } });
  assert.equal(r.ok, true); assert.match(r.text, /returned: done/);
  // the same wait not recorded: the limit applies
  const r2 = await runScript(`await tools.click({name:'Send'}); return 'done'`, { callTool: async () => { await new Promise((r) => setTimeout(r, 600)); return 'ok'; }, limits: { ms: 300 } });
  assert.equal(r2.ok, false); assert.match(r2.text, /longer than/);
});
