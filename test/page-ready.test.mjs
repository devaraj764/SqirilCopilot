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

// ---- real page: what keeps a page "busy"
import http from 'node:http';
import { launch, chromePath } from './cdp.mjs';
const skip = chromePath() ? false : 'no Chromium';
const PAGES = {
  '/plain': '<!doctype html><title>p</title><h1>A plain page with enough text on it to count as there</h1>',
  '/bar': '<!doctype html><title>b</title><h1>A feed with enough text on it to count as there</h1><div class="loading-more" style="height:30px;width:200px">Loading more…</div>',
  '/below': '<!doctype html><title>b</title><h1>A page with enough text on it to count as there</h1><div style="height:3000px"></div><div class="spinner" style="height:30px;width:200px">Loading</div>',
  '/hidden': '<!doctype html><title>h</title><h1>A page with enough text on it to count as there</h1><div class="spinner" style="height:30px;width:200px;opacity:0">x</div><div class="loading" style="display:none;height:30px;width:200px">x</div>',
  '/sparse': '<!doctype html><title>s</title><h1>Search</h1><input aria-label="q">',
  '/blank': '<!doctype html><title>x</title>',
  '/real': '<!doctype html><title>r</title><h1>A page with enough text on it to count as there</h1><div id="sp" class="spinner" style="height:30px;width:200px">Loading</div><script>setTimeout(function(){document.getElementById("sp").remove()},1500)</script>',
};
test('a loading element that stays on, is out of sight, or is faded out no longer holds the page for the full cap; a real one that goes still does', { skip }, async () => {
  const server = http.createServer((q, r) => { const h = PAGES[q.url.split('?')[0]]; r.setHeader('content-type', 'text/html'); r.end(h || ''); });
  await new Promise((x) => server.listen(0, '127.0.0.1', x));
  const base = `http://127.0.0.1:${server.address().port}`, page = await launch();
  try {
    const tools = new PageTools({ wc: () => ({ executeJavaScript: (s) => page.wc.executeJavaScript(s), isLoading: () => false, getURL: () => base }) });
    const time = async (p) => { await page.navigate(base + p); const t0 = Date.now(); const r = await tools.untilReady(10000); return { ms: Date.now() - t0, r }; };
    const plain = await time('/plain'); assert.ok(plain.ms < 1500, `plain ${plain.ms}`); assert.match(plain.r, /^ready/);
    const bar = await time('/bar'); assert.ok(bar.ms >= 2500 && bar.ms < 5000, `a bar that stays: ${bar.ms}`); assert.match(bar.r, /^ready.*loading indicator stayed on/);
    for (const p of ['/below', '/hidden']) { const x = await time(p); assert.ok(x.ms < 1500, `${p} ${x.ms}`); assert.doesNotMatch(x.r, /indicator/); }
    const sparse = await time('/sparse'); assert.ok(sparse.ms < 1500, `a sparse page with a search box: ${sparse.ms}`); assert.match(sparse.r, /^ready/);
    const blank = await time('/blank'); assert.match(blank.r, /^still changing/, 'an empty page is not ready: there is nothing there yet')
    const real = await time('/real'); assert.ok(real.ms >= 1400 && real.ms < 3000, `a spinner that goes away is waited for: ${real.ms}`); assert.doesNotMatch(real.r, /indicator/);
  } finally { page.close(); server.close(); }
});

// A page can keep the browser's loading flag on for good (a picture or request that never ends, as with analytics or live chat). Every snapshot, and so
// every action, used to wait the whole 15 s for it. Once the document has been read and has something on screen, it counts as loaded after a short grace.
test('a page whose loading flag never goes off, but whose content is there, is waited for about 1.5 s, not for the whole limit', async () => {
  const wc = {
    state: { loading: true },
    isLoading() { return true; },
    async refreshState() { return this.state; },
    async executeJavaScript(code) { return /readyState/.test(String(code)) && !/Promise/.test(String(code)) ? true : { ok: true, ms: 5 }; },
  };
  const tools = new PageTools({ wc: () => wc });
  const t0 = Date.now();
  await tools.waitWhileLoading(15000);
  const took = Date.now() - t0;
  assert.ok(took >= 1400 && took < 3000, `took ${took} ms`);
});

test('a page that is still loading and has nothing on screen yet is still waited for, up to the limit', async () => {
  const wc = {
    state: { loading: true },
    isLoading() { return true; },
    async refreshState() { return this.state; },
    async executeJavaScript() { return false; },
  };
  const tools = new PageTools({ wc: () => wc });
  const t0 = Date.now();
  await tools.waitWhileLoading(2200);
  const took = Date.now() - t0;
  assert.ok(took >= 2100 && took < 4000, `took ${took} ms`);
});
