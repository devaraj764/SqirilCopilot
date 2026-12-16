import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SQIRIL_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-kept-'));
const { PageTools } = await import('../packages/core/lib/browser/page-tools.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A live page (X, a feed): its content never goes quiet, so "wait until it settles" always runs to its cap.
function livePage(url, { others = [], settles = false } = {}) {
  let loaded = 0, current = url;
  const wc = {
    getURL: () => current,
    isLoading: () => false,
    async refreshState() { return {}; },
    async loadURL(u) { loaded++; current = u; },
    async executeJavaScript(script) { // the readiness script gives up at its own cap when the page never goes quiet
      if (settles) return { ok: true, ms: 5 };
      const cap = Number(/Date\.now\(\) - t0 > (\d+)/.exec(String(script))?.[1] || 0);
      await sleep(cap); return { ok: false, ms: cap };
    },
  };
  const tabs = [{ url }, ...others];
  const browser = { wc: () => wc, sync: async () => {}, listTabs: () => tabs, isBlank: () => false, isInternal: () => false, switchTab: async () => true, newTab: async () => {} };
  const tools = new PageTools(browser);
  return { tools, loads: () => loaded };
}

test('opening the site you are already on keeps the page and does not wait for a live page to go quiet', async () => {
  const { tools, loads } = livePage('https://live-feed.com/search?q=rust');
  const t0 = Date.now();
  const r = await tools.navigate('https://live-feed.com/');
  const took = Date.now() - t0;
  assert.match(r, /kept the page as it is/);
  assert.equal(loads(), 0);
  assert.ok(took < 2500, `took ${took} ms (used to wait the full 6 s)`);
});

test('a specific page on the site you are on is still loaded, and still waited for', async () => {
  const { tools, loads } = livePage('https://live-feed.com/home', { settles: true });
  const r = await tools.navigate('https://live-feed.com/explore');
  assert.equal(loads(), 1);
  assert.match(r, /Navigated to https:\/\/live-feed\.com\/explore/);
});
