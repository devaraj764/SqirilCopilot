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

test('the update command is sqiril-copilot update, which runs the installer, the same on every system', () => {
  assert.equal(update.updateCommand(), 'sqiril-copilot update');
  assert.match(update.installerCommand('linux'), /curl -fsSL .*install\.sh \| sh$/);
  assert.match(update.installerCommand('darwin'), /install\.sh \| sh$/);
  assert.match(update.installerCommand('win32'), /irm .*install\.ps1 \| iex$/);
});
