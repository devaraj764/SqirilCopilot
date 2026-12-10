import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostKey, slug } from '../core/lib/sites/site-shared.js';
import { shortcutsFromRun, checkShortcut, matchesShortcut } from '../core/lib/sites/site-shortcuts.js';
import { globToRe, forOs, thisOs, parsePlatforms } from '../core/lib/sites/site-os.js';
import { rng, beta } from '../core/lib/sites/site-bandit.js';
const sitePacks = await import('../core/lib/sites/site-packs.js');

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
