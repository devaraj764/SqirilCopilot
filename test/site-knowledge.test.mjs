import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { hostKey, slug } from '../packages/core/lib/sites/site-shared.js';
import { shortcutsFromRun, checkShortcut, matchesShortcut } from '../packages/core/lib/sites/site-shortcuts.js';
import { globToRe, forOs, thisOs, parsePlatforms } from '../packages/core/lib/sites/site-os.js';
import { rng, beta } from '../packages/core/lib/sites/site-bandit.js';
const sitePacks = await import('../packages/core/lib/sites/site-packs.js');

test('site keys', () => {
  assert.equal(hostKey('www.YouTube.com:443'), 'youtube.com');
  assert.equal(slug('Find a flight!'), 'find-a-flight');
});

test('a search address becomes a shortcut with the search as the input', () => {
  const r = shortcutsFromRun({ host: 'youtube.com', goal: 'play cat videos', urls: ['https://www.youtube.com/results?search_query=cat+videos&utm_source=x'] });
  assert.equal(r.length, 1);
  assert.equal(r[0].url, 'https://www.youtube.com/results?search_query={query}');
});

test('addresses with session-like parts are not learned', () => {
  assert.deepEqual(shortcutsFromRun({ host: 'a.com', goal: 'cats', urls: ['https://a.com/login?token=abcdef0123456789abcd&q=cats'] }), []);
});

test('a shortcut must be https on its own site, with inputs, and not a sign-in page', () => {
  assert.deepEqual(checkShortcut('youtube.com', { url: 'https://www.youtube.com/results?search_query={query}' }), []);
  assert.ok(checkShortcut('youtube.com', { url: 'http://www.youtube.com/results?q={query}' }).some((e) => e.includes('SC01')));
  assert.ok(checkShortcut('youtube.com', { url: 'https://evil.com/results?q={query}' }).some((e) => e.includes('SC01')));
  assert.ok(checkShortcut('youtube.com', { url: 'https://youtube.com/results' }).some((e) => e.includes('SC02')));
  assert.ok(checkShortcut('shop.com', { url: 'https://shop.com/checkout?q={query}' }).some((e) => e.includes('SC04')));
});

test('a template matches addresses that fit it', () => {
  assert.equal(matchesShortcut('https://www.youtube.com/results?search_query={query}', 'https://www.youtube.com/results?search_query=dogs'), true);
  assert.equal(matchesShortcut('https://www.youtube.com/results?search_query={query}', 'https://www.youtube.com/watch?v=1'), false);
});

test('URL patterns and OS tags', () => {
  assert.ok(globToRe('https://*.amazon.com/*').test('https://www.amazon.com/x'));
  assert.ok(globToRe('https://*.amazon.com/*').test('https://amazon.com/x'));
  assert.ok(!globToRe('https://*.amazon.com/*').test('https://amazon.com.evil.org/x'));
  assert.ok(['windows', 'mac', 'linux'].includes(thisOs()));
  assert.equal(typeof forOs('plain text', 'linux'), 'string');
  assert.deepEqual(parsePlatforms('windows, mac').list, ['windows', 'mac']);
});

test('the flow draw is a probability, and site-packs re-exports what other files import', () => {
  assert.ok(rng && typeof rng.next === 'function');
  const b = beta(2, 3);
  assert.ok(b > 0 && b < 1);
  for (const n of ['hostKey', 'globToRe', 'shortcutsFromRun', 'checkShortcut', 'matchesShortcut', 'rng', 'thisOs', 'VERIFY_AFTER']) assert.ok(n in sitePacks, n);
});

test('a flow saved without a project folder goes into the pack of the site the tab is on', () => {
  const md = '1. Go to https://mail.example.com and click "Compose".\n2. Type {recipient} into "To".\n3. Click "Send".\n';
  const r = sitePacks.saveNewFlow('https://mail.example.com/inbox', 'Compose & send', md, 'Send an email');
  assert.equal(r.host, 'mail.example.com');
  assert.equal(r.name, 'compose-send');
  const text = fs.readFileSync(`${r.dir}/flows/compose-send.md`, 'utf8');
  assert.match(text, /description: Send an email/);
  assert.match(text, /source: user/);
  assert.match(text, /Type \{recipient\}/);
  assert.throws(() => sitePacks.saveNewFlow('https://mail.example.com/', 'compose-send', md), /already has a flow/); // never overwrites
  assert.throws(() => sitePacks.saveNewFlow('http://mail.example.com/', 'x', md), /secure/);
  assert.throws(() => sitePacks.saveNewFlow('https://mail.example.com/', 'y', ''), /no steps/);
});

test('flow_save with no project folder refuses a run that used a private tab, and saves otherwise', async () => {
  const { runTestTool } = await import('../packages/core/lib/testing/webtest.js');
  const md = '1. Go to https://private-run.example.com and click "Open".\n2. Click "Done".\n';
  const page = (sawPrivate) => ({ sawPrivate, wc: { getURL: () => 'https://private-run.example.com/' } });
  const refused = await runTestTool('flow_save', { name: 'open-it', description: 'Open it', markdown: md }, page(true));
  assert.match(refused, /private tab/);
  assert.equal((sitePacks.siteFlows('private-run.example.com') || []).length, 0); // nothing was written
  const saved = await runTestTool('flow_save', { name: 'open-it', description: 'Open it', markdown: md }, page(false));
  assert.match(saved, /Saved flow "open-it"/);
});
