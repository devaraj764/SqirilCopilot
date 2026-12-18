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

// The Chrome side: allowed tabs (the Copilot's) and the person's other tabs, with the real ChromeBrowser and a fake extension.
async function chromeWith(all, { current = null } = {}) {
  const { ChromeBrowser } = await import('../packages/core/lib/browser/chrome-wc.js');
  const calls = [];
  const ext = {
    async call(m, a) {
      calls.push([m, a]);
      if (m === 'tabs.list') return all.map((t) => ({ ...t }));
      if (m === 'tabs.adopt') { all.find((t) => t.id === a.tabId).allowed = true; return { tabId: a.tabId }; }
      if (m === 'tabs.open') { const id = 100 + all.length; all.push({ id, url: a.url, title: '', allowed: true, active: false }); return { tabId: id }; }
      if (m === 'cdp') return { result: { value: { loading: false, url: (all.find((t) => t.id === a.tabId) || {}).url } } };
      return {};
    },
  };
  const browser = new ChromeBrowser(ext);
  browser.current = current;
  const tools = new PageTools(browser);
  tools.untilReady = async () => 'ready';
  return { tools, browser, calls, opened: () => calls.filter(([m]) => m === 'tabs.open').length };
}

test('with no tab of its own yet, the Copilot uses the tab you already have open on the site instead of opening it again', async () => {
  const { tools, browser, calls, opened } = await chromeWith([
    { id: 1, url: 'https://news.example.org/', title: 'News', allowed: false, active: true },
    { id: 2, url: 'https://mail.example.com/inbox', title: 'Inbox', allowed: false, active: false },
  ]);
  const r = await tools.navigate('https://mail.example.com/');
  assert.equal(opened(), 0, r);
  assert.ok(calls.some(([m, a]) => m === 'tabs.adopt' && a.tabId === 2));
  assert.equal(browser.current, 2);
  assert.match(r, /already open in one of your tabs/);
});

test('a site the Copilot already has a tab for is reused; a site open nowhere gets one new tab', async () => {
  const { tools, browser, opened } = await chromeWith([
    { id: 1, url: 'https://news.example.org/', title: 'News', allowed: true, active: true },
    { id: 2, url: 'https://shop.example.net/cart', title: 'Cart', allowed: true, active: false },
  ], { current: 1 });
  await browser.sync()
  assert.match(await tools.navigate('https://shop.example.net/'), /already open in tab 1/);
  assert.equal(browser.current, 2); assert.equal(opened(), 0);
  assert.match(await tools.navigate('https://elsewhere.example.com/'), /new tab/);
  assert.equal(opened(), 1);
});
