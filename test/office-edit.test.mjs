import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeXlsx, makeDocx, setCells, apply, edit } from '../packages/core/lib/brain/office.js';
import { workbook } from '../packages/core/lib/brain/xlsx-view.js';
import { unzip } from '../packages/core/lib/brain/extract.js';

const sheetOf = (buf) => workbook(buf).sheets[0];
const cell = (sh, r, c) => sh.rows.find((x) => x[0] === r)?.[2].find((x) => x[0] === c);

test('setCells changes text, numbers, formulas and fills cells that did not exist', () => {
  const src = makeXlsx('Name,Qty\napples,3\npears,4');
  const file = workbook(src).sheets[0].file;
  assert.match(file, /^xl\/worksheets\//);
  const out = setCells(src, [
    { file, ref: 'A2', value: 'green apples' },
    { file, ref: 'B2', value: '1,250' },
    { file, ref: 'C2', value: '=B2*2' },
    { file, ref: 'B5', value: '50%' }, // a row that is not there yet
    { file, ref: 'A3', value: '' },
  ]);
  assert.deepEqual(out.missing, []);
  const sh = sheetOf(out.buf);
  assert.equal(cell(sh, 1, 0)[1], 'green apples');
  assert.equal(cell(sh, 1, 1)[1], '1250');
  assert.equal(cell(sh, 1, 2)[4], 'B2*2');
  assert.equal(cell(sh, 4, 1)[1], '0.5');
  assert.equal(cell(sh, 2, 0), undefined);
  const parts = unzip(out.buf, () => true);
  assert.match(parts['xl/workbook.xml'].toString(), /fullCalcOnLoad="1"/);
  assert.ok(!parts['xl/calcChain.xml']);
});

test('setCells keeps a cell look and refuses bad input', () => {
  const src = makeXlsx('a,b');
  const file = workbook(src).sheets[0].file;
  assert.throws(() => setCells(src, []), /Nothing/);
  const out = setCells(src, [{ file, ref: 'A1', value: 'x' }, { file: 'xl/worksheets/nope.xml', ref: 'A1', value: 'y' }, { file, ref: 'not a cell', value: 'z' }]);
  assert.deepEqual(out.done, ['A1']);
  assert.equal(out.missing.length, 2); // a sheet that is not there and a name that is not a cell
});

test('apply picks the right way to change a file', () => {
  const doc = makeDocx('# Title\n\nHello world');
  const r = apply('a.docx', doc, { changes: [{ find: 'Hello world', replace: 'Hi' }] });
  assert.deepEqual(r.done, ['Hello world']);
  assert.throws(() => apply('a.pdf', doc, { changes: [{ find: 'a', replace: 'b' }] }), /Only Word/);
  assert.throws(() => apply('a.docx', doc, {}), /Nothing/);
  assert.ok(edit('a.docx', doc, [{ find: 'Title', replace: 'T' }]).buf);
});

// ---- saving from the viewer: the stored copy changes, the first version is kept, and it all stays inside Sqiril's folder ----
import { dataDir } from './helpers.mjs';
import fs from 'node:fs';
import path from 'node:path';
const myfiles = await import('../packages/core/lib/brain/myfiles.js');
const chatfiles = await import('../packages/core/lib/brain/chatfiles.js');

test('saving edits to a file in My files keeps the original and shows the new content', () => {
  const src = path.join(dataDir, 'budget.xlsx');
  fs.writeFileSync(src, makeXlsx('Item,Cost\ntea,3'));
  const f = myfiles.add(src);
  const file = myfiles.readFile(f.id).doc.sheets[0].file;
  const r = myfiles.saveOffice(f.id, { cells: [{ file, ref: 'B2', value: '4.5' }, { file, ref: 'A2', value: 'coffee' }] });
  assert.equal(r.ok, true);
  const now = myfiles.readFile(f.id).doc.sheets[0];
  assert.equal(cell(now, 1, 0)[1], 'coffee');
  assert.equal(cell(now, 1, 1)[1], '4.5');
  const first = fs.readdirSync(path.join(dataDir, 'my-files', '.original'));
  assert.equal(first.length >= 1, true, 'the first version is kept');
  const orig = fs.readFileSync(path.join(dataDir, 'my-files', '.original', first.find((n) => n.endsWith('budget.xlsx')) ?? first[0]));
  assert.equal(cell(workbook(orig).sheets[0], 1, 0)[1], 'tea', 'and it is the unedited one');
  assert.equal(myfiles.saveOffice(f.id, { cells: [] }).ok, false);
  assert.equal(myfiles.saveOffice('nope', { changes: [{ find: 'a', replace: 'b' }] }).ok, false);
});

test('a Word file attached in a chat can be edited and says which changes did not match', () => {
  const CHAT = '99999999-2222-3333-4444-555555555555';
  const r = chatfiles.add(CHAT, [{ name: 'cv.docx', data: makeDocx('# Name\n\nSenior dev').toString('base64') }]);
  const id = r.files[0].id;
  const out = chatfiles.saveOffice(CHAT, id, { changes: [{ find: 'Senior dev', replace: 'Lead dev' }, { find: 'not there', replace: 'x' }] });
  assert.equal(out.ok, true);
  assert.deepEqual(out.missing, ['not there']);
  const blocks = chatfiles.read(CHAT, id).doc.blocks.flatMap((b) => b.runs ?? []).map((x) => x.text);
  assert.ok(blocks.includes('Lead dev'));
  assert.equal(chatfiles.saveOffice(CHAT, id, { changes: [{ find: 'zzz', replace: 'x' }] }).ok, false, 'nothing matched, nothing saved');
  assert.equal(chatfiles.saveOffice(CHAT, '../etc', { changes: [] }).ok, false);
});

test('makeXlsx: a sheet that starts with its "--- Sheet:" heading has no blank first row, so B2 is the first data row', () => {
  const sh = sheetOf(makeXlsx('--- Sheet: Q1 ---\nItem,Amount\nTea,10'));
  assert.match(sh.csv, /^Item,Amount\nTea,10/);
  const out = setCells(makeXlsx('--- Sheet: Q1 ---\nItem,Amount\nTea,10'), [{ file: sh.file, ref: 'B2', value: '12' }]);
  assert.match(sheetOf(out.buf).csv, /Tea,12/);
});
