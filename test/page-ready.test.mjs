import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SQIRIL_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-ready-'));
const { PageTools } = await import('../packages/core/lib/browser/page-tools.js');

// Like the Chrome tab wrapper: "loading" is a cached copy that only changes when refreshState() reads it again from Chrome.
function fakeTab({ doneAfterReads = 1 } = {}) {
  let reads = 0;
  const wc = {
    state: { loading: true }, // loadURL() has just set it
    isLoading() { return this.state.loading; },
    async refreshState() { if (++reads >= doneAfterReads) this.state.loading = false; return this.state; },
    async executeJavaScript() { return { ok: true, ms: 5 }; },
  };
  return { wc, reads: () => reads, tools: new PageTools({ wc: () => wc }) };
}

test('after a navigation inside the tab, readiness follows Chrome, not the stale cached flag (this used to wait the full 10 s)', async () => {
  const { tools, reads } = fakeTab({ doneAfterReads: 2 });
  const t0 = Date.now();
  const r = await tools.untilReady(10000);
  assert.ok(Date.now() - t0 < 2500, `took ${Date.now() - t0} ms`);
  assert.match(r, /^ready/);
  assert.ok(reads() >= 2); // it asked Chrome again, more than once
});

test('a page that really keeps loading still stops waiting at the cap', async () => {
  const { tools } = fakeTab({ doneAfterReads: Infinity });
  const t0 = Date.now();
  await tools.untilReady(700);
  const took = Date.now() - t0;
  assert.ok(took >= 650 && took < 4000, `took ${took} ms`);
});

test('wait() and waitForLoad() read the real loading state too', async () => {
  const a = fakeTab({ doneAfterReads: 2 });
  let t0 = Date.now();
  await a.tools.waitForLoad(15000);
  assert.ok(Date.now() - t0 < 4000);
  const b = fakeTab({ doneAfterReads: 2 });
  t0 = Date.now();
  await b.tools.wait(10000);
  assert.ok(Date.now() - t0 < 4000);
});

test('a wrapper with no refreshState (a plain browser view) still works from its own flag', async () => {
  const wc = { isLoading: () => false, executeJavaScript: async () => ({ ok: true, ms: 1 }) };
  const r = await new PageTools({ wc: () => wc }).untilReady(5000);
  assert.match(r, /^ready/);
});
