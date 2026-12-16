import { dataDir } from './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const chatfiles = await import('../packages/core/lib/brain/chatfiles.js');
const myfiles = await import('../packages/core/lib/brain/myfiles.js');
const b64 = (s) => Buffer.from(s).toString('base64');
const CHAT = '11111111-2222-3333-4444-555555555555';

test('an attached file is stored under its chat, with its path, type and (for text) its contents', () => {
  const r = chatfiles.add(CHAT, [{ name: 'notes.csv', data: b64('a,b\n1,2\n') }, { name: 'resume.pdf', data: b64('%PDF-1.4 fake') }]);
  assert.equal(r.ok, true);
  const [csv, pdf] = r.files;
  assert.equal(csv.text, 'a,b\n1,2\n');
  assert.equal(csv.mime, 'text/csv');
  assert.equal(pdf.text, undefined, 'a PDF is not read as text');
  assert.ok(pdf.path.startsWith(path.join(chatfiles.root(), CHAT)) && pdf.path.endsWith('-resume.pdf'));
  assert.equal(fs.readFileSync(pdf.path, 'utf8'), '%PDF-1.4 fake');
});

test('a long text file comes back cut, and a binary one with a text name is not read as text', () => {
  const big = chatfiles.add(CHAT, [{ name: 'big.txt', data: b64('x'.repeat(chatfiles.MAX_INLINE + 500)) }]).files[0];
  assert.equal(big.text.length, chatfiles.MAX_INLINE);
  assert.equal(big.truncated, true);
  const bin = chatfiles.add(CHAT, [{ name: 'weird.txt', data: Buffer.from([1, 2, 0, 3]).toString('base64') }]).files[0];
  assert.equal(bin.text, undefined);
});

test('names are cleaned, empty and over-limit files are refused, and there is a cap per message', () => {
  const r = chatfiles.add(CHAT, [{ name: '../../etc/passwd', data: b64('x') }, { name: 'empty.txt', data: '' }]);
  assert.equal(r.files.length, 1);
  assert.equal(path.dirname(r.files[0].path), path.join(chatfiles.root(), CHAT), 'stays inside the chat folder');
  assert.equal(r.files[0].name, 'passwd');
  assert.match(r.errors[0], /empty/);
  const many = chatfiles.add(CHAT, Array.from({ length: 12 }, (_, i) => ({ name: `f${i}.txt`, data: b64('x') })));
  assert.equal(many.files.length, chatfiles.MAX_PER_MESSAGE);
  assert.equal(chatfiles.add('../bad', [{ name: 'a.txt', data: b64('x') }]).ok, false, 'a chat id is not a path');
});

test('a file reads back by its id, only inside its own chat', () => {
  const f = chatfiles.add(CHAT, [{ name: 'hello.md', data: b64('# hi') }]).files[0];
  const r = chatfiles.read(CHAT, f.id);
  assert.equal(r.ok, true);
  assert.equal(r.name, 'hello.md');
  assert.equal(Buffer.from(r.data, 'base64').toString(), '# hi');
  assert.equal(chatfiles.read('99999999-2222-3333-4444-555555555555', f.id).ok, false, 'another chat cannot read it');
  assert.equal(chatfiles.read(CHAT, '../../x').ok, false);
});

test('an attached file can be uploaded to a website, other hidden folders still cannot', () => {
  const f = chatfiles.add(CHAT, [{ name: 'cv.pdf', data: b64('%PDF') }]).files[0];
  assert.equal(myfiles.findPath(f.path).path, fs.realpathSync(f.path));
  const hidden = path.join(dataDir, '.ssh');
  fs.mkdirSync(hidden, { recursive: true });
  fs.writeFileSync(path.join(hidden, 'notes.txt'), 'x');
  assert.ok(myfiles.findPath(path.join(hidden, 'notes.txt')).error, 'a hidden folder is still refused');
});

test('deleting a chat deletes its attachments', () => {
  chatfiles.removeChat(CHAT);
  assert.equal(fs.existsSync(path.join(chatfiles.root(), CHAT)), false);
});
