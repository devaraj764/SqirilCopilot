import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const update = await import('../packages/core/lib/base/update.js');

test('a newer release is told apart from the same or an older one, betas included', () => {
  assert.ok(update.compareVersions('0.2.0-beta.2', '0.2.0-beta.1') > 0);
  assert.ok(update.compareVersions('0.2.0', '0.2.0-beta.9') > 0);
  assert.equal(update.compareVersions('v0.2.0-beta.1', '0.2.0-beta.1'), 0);
  assert.ok(update.compareVersions('0.1.9', '0.2.0-beta.1') < 0);
});

test('the update state has no terminal command any more: the desktop app installs updates itself', () => {
  assert.equal('command' in update.get(), false);
});
