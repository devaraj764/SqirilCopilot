import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SQIRIL_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-tab-'));
const { ChromeBrowser } = await import('../packages/core/lib/browser/chrome-wc.js');

// A fake extension: Chrome takes a moment to close a tab, so the tab list still shows it for a short while afterwards.
function fakeExt(tabs, closeDelay = 30) {
  const list = tabs.map((t) => ({ ...t, allowed: true, active: false }));
  const closing = new Set();
  return {
    list,
    async call(method, params = {}) {
      if (method === 'tabs.list') return list.filter((t) => !t.gone);
      if (method === 'tabs.get') { const t = list.find((x) => x.id === params.tabId && !x.gone); if (!t) throw new Error(`No tab with given id ${params.tabId}.`); return { id: t.id, url: t.url, title: t.title, status: 'complete' }; }
      if (method === 'tabs.close') { await new Promise((r) => setTimeout(r, closeDelay)); const t = list.find((x) => x.id === params.tabId); if (t) t.gone = true; return { ok: true }; }
      if (method === 'tabs.focus') return { ok: true };
      throw new Error(`unexpected ${method}`);
    },
  };
}

test('closing a tab waits for Chrome, so the tab list read next no longer has it', async () => {
  const ext = fakeExt([{ id: 1, url: 'https://a.test/', title: 'A' }, { id: 2, url: 'https://b.test/', title: 'B' }]);
  const b = new ChromeBrowser(ext);
  await b.sync();
  b.current = 2;
  assert.equal(await b.closeTab(1), true); // tab index 1 is id 2
  assert.deepEqual(b.listTabs().map((t) => t.title), ['A']);
  assert.equal(b.current, 1); // the first tab left is current
  assert.equal(b.hasTab(), true);
});

test('closing the last tab leaves no current tab and no error from the list that follows', async () => {
  const ext = fakeExt([{ id: 7, url: 'https://a.test/', title: 'A' }]);
  const b = new ChromeBrowser(ext);
  await b.sync();
  assert.equal(await b.closeTab(0), true);
  assert.equal(b.hasTab(), false);
  assert.deepEqual(b.listTabs(), []);
  await b.sync(); // what the next snapshot does: must not throw
  assert.equal(b.hasTab(), false);
});

test('a tab that is not in the list is refused, not guessed', async () => {
  const b = new ChromeBrowser(fakeExt([{ id: 1, url: 'https://a.test/', title: 'A' }]));
  await b.sync();
  assert.equal(await b.closeTab(5), false);
});

test.after(() => fs.rmSync(process.env.SQIRIL_DATA, { recursive: true, force: true }));
