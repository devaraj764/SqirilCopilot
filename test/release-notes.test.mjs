// scripts/release-notes.mjs: what the release workflow sends the Sqiril site about a release.
import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { versionOfTag, payload } from '../scripts/release-notes.mjs';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'relnotes-'));
const today = new Date('2027-03-04T09:00:00Z');

test('a tag becomes a version, and anything else is refused', () => {
  assert.equal(versionOfTag('v0.1.0-beta.5'), '0.1.0-beta.5');
  assert.equal(versionOfTag('v1.2.3'), '1.2.3');
  for (const bad of ['', 'latest', '1.2.3', 'v1.2', 'v1.2.3; rm -rf /', 'v1.2.3\nx', null, undefined]) assert.throws(() => versionOfTag(bad), /not a release tag/, String(bad));
});

test('without a notes file only the version and the date are sent', () => {
  assert.deepEqual(payload('v0.1.0-beta.5', { dir: dir(), today }), { version: '0.1.0-beta.5', date: '2027-03-04' });
});

test('the notes file adds its summary and groups', () => {
  const d = dir();
  fs.writeFileSync(path.join(d, '0.1.0-beta.5.json'), JSON.stringify({ summary: 'One line.', groups: [{ t: 'New', items: ['A thing.'] }], ignored: 'x' }));
  assert.deepEqual(payload('v0.1.0-beta.5', { dir: d, today }), { version: '0.1.0-beta.5', date: '2027-03-04', summary: 'One line.', groups: [{ t: 'New', items: ['A thing.'] }] });
});

test('a damaged notes file is reported, not sent', () => {
  const d = dir();
  fs.writeFileSync(path.join(d, '0.1.0-beta.5.json'), '{ not json');
  assert.throws(() => payload('v0.1.0-beta.5', { dir: d, today }), /not valid JSON/);
});

test('the notes for each version live in docs/releases, named by version', () => {
  const r = fs.readdirSync(new URL('../docs/releases', import.meta.url)).filter((f) => f.endsWith('.json'));
  for (const f of r) {
    const j = JSON.parse(fs.readFileSync(new URL(`../docs/releases/${f}`, import.meta.url), 'utf8'));
    assert.match(f, /^\d+\.\d+\.\d+(?:[-+][\w.]+)?\.json$/);
    assert.equal(typeof j.summary, 'string');
    assert.ok(Array.isArray(j.groups));
  }
});
