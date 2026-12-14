import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const update = await import('../core/lib/base/update.js');

test('a newer release is told apart from the same or an older one, betas included', () => {
  assert.ok(update.compareVersions('0.2.0-beta.2', '0.2.0-beta.1') > 0);
  assert.ok(update.compareVersions('0.2.0', '0.2.0-beta.9') > 0);
  assert.equal(update.compareVersions('v0.2.0-beta.1', '0.2.0-beta.1'), 0);
  assert.ok(update.compareVersions('0.1.9', '0.2.0-beta.1') < 0);
});

test('the update command follows how it was installed: the installer again, or the GitHub release file with npm', () => {
  assert.match(update.updateCommand('/usr/bin/node', 'linux'), /^npm install -g https:\/\/github\.com\/.+\/releases\/latest\/download\/sqiril-copilot\.tgz$/);
  const own = `${process.env.HOME}/.sqiril-copilot/node/bin/node`;
  assert.match(update.updateCommand(own, 'linux'), /install\.sh \| sh$/);
});
