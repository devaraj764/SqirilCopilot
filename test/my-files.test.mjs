import { dataDir } from './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const myfiles = await import('../packages/core/lib/brain/myfiles.js');

test('the viewer reads a stored file by its id, with the right type', () => {
  const src = path.join(dataDir, 'figures.csv');
  fs.writeFileSync(src, 'a,b\n1,2\n');
  const f = myfiles.add(src);
  const r = myfiles.readFile(f.id);
  assert.equal(r.ok, true);
  assert.equal(r.name, 'figures.csv');
  assert.equal(r.mime, 'text/csv');
  assert.equal(Buffer.from(r.data, 'base64').toString(), 'a,b\n1,2\n');
});

test('only a stored file can be read: an unknown id or a path is refused', () => {
  assert.equal(myfiles.readFile('nope').ok, false);
  assert.equal(myfiles.readFile('../../etc/passwd').ok, false);
  assert.equal(myfiles.readFile(path.join(dataDir, 'figures.csv')).ok, false);
});

test('a file removed from disk is reported, not thrown', () => {
  const src = path.join(dataDir, 'gone.pdf');
  fs.writeFileSync(src, '%PDF-1.4');
  const f = myfiles.add(src);
  assert.equal(myfiles.readFile(f.id).mime, 'application/pdf');
  for (const n of fs.readdirSync(myfiles.folder())) if (n !== 'index.json') fs.rmSync(path.join(myfiles.folder(), n), { force: true });
  const r = myfiles.readFile(f.id);
  assert.equal(r.ok, false);
  assert.match(r.error, /missing/);
});
