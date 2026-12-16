import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { dataDir } from './helpers.mjs';
import { extract, readable } from '../packages/core/lib/brain/extract.js';
import * as chatfiles from '../packages/core/lib/brain/chatfiles.js';

// A small zip writer (deflate), so the Office files in these tests are real archives.
function zip(files) {
  const parts = [], central = [];
  let off = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content), data = zlib.deflateRawSync(raw), nm = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, nm, data); central.push(c, nm); off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}
const write = (name, buf) => { const p = path.join(dataDir, name); fs.writeFileSync(p, buf); return p; };

test('a Word file gives its paragraphs, with entities decoded', () => {
  const p = write('cv.docx', zip({ 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Jane Doe</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">QA &amp; testing, </w:t></w:r><w:r><w:t>5 years</w:t></w:r></w:p></w:body></w:document>' }));
  assert.equal(extract('cv.docx', p).text, 'Jane Doe\nQA & testing, 5 years');
});

test('an Excel file gives each sheet as CSV, resolving shared strings and gaps', () => {
  const p = write('b.xlsx', zip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Budget" sheetId="1"/></sheets></workbook>',
    'xl/sharedStrings.xml': '<sst><si><t>Item</t></si><si><t>Pens, blue</t></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1"><v>9</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>2.5</v></c></row></sheetData></worksheet>',
  }));
  assert.equal(extract('b.xlsx', p).text, '--- Sheet: Budget ---\nItem,,9\n"Pens, blue",2.5');
});

test('a PowerPoint file gives its slides in order, with notes', () => {
  const p = write('d.pptx', zip({
    'ppt/slides/slide2.xml': '<p:sld><a:p><a:r><a:t>Second</a:t></a:r></a:p></p:sld>',
    'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>Welcome</a:t></a:r></a:p></p:sld>',
    'ppt/notesSlides/notesSlide1.xml': '<p:notes><a:p><a:r><a:t>say hi</a:t></a:r></a:p></p:notes>',
  }));
  assert.equal(extract('d.pptx', p).text, '--- Slide 1 ---\nWelcome\nNotes: say hi\n\n--- Slide 2 ---\nSecond');
});

test('damaged, empty and unsupported files say so instead of throwing', () => {
  assert.ok(extract('bad.docx', write('bad.docx', Buffer.from('not a zip'))).note);
  assert.ok(extract('empty.docx', write('empty.docx', zip({ 'word/document.xml': '<w:document/>' }))).note);
  assert.equal(extract('a.bin', write('a.bin', Buffer.from('x'))), null);
  assert.equal(readable('x.PDF'), true);
  assert.equal(readable('x.txt'), false);
});

const hasPdftotext = !spawnSync('pdftotext', ['-v']).error;
test('a PDF with text is read through pdftotext', { skip: !hasPdftotext && 'pdftotext is not installed' }, () => {
  const stream = 'BT /F1 18 Tf 20 100 Td (Hello resume world) Tj ET';
  const pdf = `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length ${stream.length}>>stream\n${stream}\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF`;
  assert.match(extract('cv.pdf', write('cv.pdf', Buffer.from(pdf))).text, /Hello resume world/);
});

test('attaching a document to a chat returns its text, and a failure returns a note', () => {
  const CHAT = 'chat-extract-1';
  const docx = zip({ 'word/document.xml': '<w:document><w:p><w:r><w:t>Skills: Selenium</w:t></w:r></w:p></w:document>' });
  const r = chatfiles.add(CHAT, [{ name: 'cv.docx', data: docx.toString('base64') }, { name: 'broken.pptx', data: Buffer.from('nope').toString('base64') }]);
  assert.equal(r.files[0].text, 'Skills: Selenium');
  assert.equal(r.files[0].extracted, true);
  assert.equal(r.files[1].text, undefined);
  assert.ok(r.files[1].note);
  chatfiles.removeChat(CHAT);
});
