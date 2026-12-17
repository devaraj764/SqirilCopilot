import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { hostKey, slug } from '../packages/core/lib/sites/site-shared.js';
import { shortcutsFromRun, checkShortcut, matchesShortcut } from '../packages/core/lib/sites/site-shortcuts.js';
import { globToRe, forOs, thisOs, parsePlatforms } from '../packages/core/lib/sites/site-os.js';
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

test('site-packs still exports what other files import', () => {
  for (const n of ['hostKey', 'globToRe', 'shortcutsFromRun', 'checkShortcut', 'matchesShortcut', 'thisOs', 'VERIFY_AFTER', 'readGuide', 'operationFor', 'saveOperation', 'archiveOldFlows']) assert.ok(n in sitePacks, n);
  for (const gone of ['readFlow', 'saveNewFlow', 'saveLearnedFlow', 'siteFlows', 'findFlows', 'rng']) assert.ok(!(gone in sitePacks), `${gone} is gone with the flows`);
});
