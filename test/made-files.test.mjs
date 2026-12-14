import { dataDir } from './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const chatfiles = await import('../core/lib/brain/chatfiles.js');
const made = await import('../core/lib/brain/madefiles.js');
const office = await import('../core/lib/brain/office.js');
const { extract, unzip } = await import('../core/lib/brain/extract.js');
const b64 = (s) => Buffer.from(s).toString('base64');
const CHAT = '11111111-2222-3333-4444-555555555555';
const inside = (p) => path.resolve(p).startsWith(path.join(chatfiles.root(), 'made-files') + path.sep);

test('zip writes an archive the reader opens, with every file intact', () => {
  const z = office.zip([{ name: 'a.txt', data: 'hello' }, { name: 'dir/b.bin', data: Buffer.from([0, 1, 2, 255]) }]);
  const out = unzip(z, () => true);
  assert.equal(out['a.txt'].toString(), 'hello');
  assert.deepEqual([...out['dir/b.bin']], [0, 1, 2, 255]);
});

test('write_file makes Word and Excel files that read back, and text files as they are', () => {
  const doc = made.make({ filename: 'cv.docx', content: '# Jane\n\nBuilt **fast** things.\n\n- one\n- two' });
  assert.ok(inside(doc.path), 'saved in the Copilot folder, not elsewhere');
  assert.equal(doc.chat, 'made-files');
  assert.equal(extract('cv.docx', doc.path).text, 'Jane\nBuilt fast things.\n• one\n• two');
  const xl = made.make({ filename: 'q.xlsx', content: 'name,qty\n"a, b",2\n--- Sheet: Two ---\nx\n1' });
  assert.match(extract('q.xlsx', xl.path).text, /--- Sheet: Sheet1 ---\nname,qty\n"a, b",2[\s\S]*--- Sheet: Two ---\nx\n1/);
  const md = made.make({ filename: '../../escape.md', content: '# hi' });
  assert.ok(inside(md.path) && md.name === 'escape.md', 'a path in the name cannot leave the folder');
  assert.equal(fs.readFileSync(md.path, 'utf8'), '# hi');
});

test('write_file refuses what it cannot make, and says what to do instead', () => {
  assert.throws(() => made.make({ filename: 'deck.pptx', content: 'x' }), /\.docx/);
  assert.throws(() => made.make({ filename: 'a.exe', content: 'x' }), /text file type/);
  assert.throws(() => made.make({ filename: 'a.md', content: '  ' }), /empty/);
});

test('edit_file changes a copy, never the original, and finds text that Word split into runs', () => {
  const orig = office.makeDocx('Software engineer with 5 years.');
  // split the sentence into two runs, as Word does after editing part of it
  const z = unzip(orig, () => true);
  z['word/document.xml'] = Buffer.from(z['word/document.xml'].toString().replace('Software engineer with 5 years.', 'Software </w:t></w:r><w:r><w:t xml:space="preserve">engineer with 5 years.'));
  const f = chatfiles.add(CHAT, [{ name: 'resume.docx', data: office.zip(Object.entries(z).map(([name, data]) => ({ name, data }))).toString('base64') }]).files[0];
  const before = fs.readFileSync(f.path);
  const r = made.edit({ path: f.path, changes: [{ find: 'Software engineer', replace: 'Senior engineer' }, { find: 'nope', replace: 'x' }] });
  assert.equal(r.file.name, 'resume.docx');
  assert.ok(inside(r.file.path) && r.file.path !== f.path);
  assert.deepEqual(r.done, ['Software engineer']);
  assert.deepEqual(r.missing, ['nope']);
  assert.equal(extract('resume.docx', r.file.path).text, 'Senior engineer with 5 years.');
  assert.deepEqual(fs.readFileSync(f.path), before, 'the original is untouched');
});

test('edit_file on text files, on text that is not there, and on a PDF', () => {
  const t = chatfiles.add(CHAT, [{ name: 'notes.txt', data: b64('red apple, red pear') }]).files[0];
  const r = made.edit({ path: t.path, changes: [{ find: 'red', replace: 'green' }] });
  assert.equal(fs.readFileSync(r.file.path, 'utf8'), 'green apple, green pear');
  assert.equal(fs.readFileSync(t.path, 'utf8'), 'red apple, red pear');
  assert.throws(() => made.edit({ path: t.path, changes: [{ find: 'blue', replace: 'x' }] }), /None of those texts/);
  const pdf = chatfiles.add(CHAT, [{ name: 'cv.pdf', data: b64('%PDF-1.4') }]).files[0];
  assert.throws(() => made.edit({ path: pdf.path, changes: [{ find: 'a', replace: 'b' }] }), /\.docx/);
  assert.throws(() => made.edit({ path: '/etc/hostname', changes: [{ find: 'a', replace: 'b' }] }), /./, 'a system file is refused');
});

test('editing a text file in the viewer keeps the first version, and only text files can be saved', () => {
  const f = chatfiles.add(CHAT, [{ name: 'todo.md', data: b64('# one') }]).files[0];
  assert.equal(chatfiles.save(CHAT, f.id, '# two').ok, true);
  assert.equal(chatfiles.save(CHAT, f.id, '# three').ok, true);
  assert.equal(fs.readFileSync(f.path, 'utf8'), '# three');
  assert.equal(fs.readFileSync(path.join(path.dirname(f.path), '.original', path.basename(f.path)), 'utf8'), '# one');
  assert.equal(chatfiles.read(CHAT, f.id).ok, true, 'the backup does not get in the way of reading the file');
  const pdf = chatfiles.add(CHAT, [{ name: 'a.pdf', data: b64('%PDF') }]).files[0];
  assert.equal(chatfiles.save(CHAT, pdf.id, 'x').ok, false);
  const m = made.make({ filename: 'm.md', content: 'made' });
  assert.equal(chatfiles.save('made-files', m.id, 'changed').ok, true, 'made files can be edited too');
  assert.equal(chatfiles.save('../../tmp/xx', m.id, 'x').ok, false);
});

test('recent lists files to attach again, and attach copies one into the chat', () => {
  const m = made.make({ filename: 'again.csv', content: 'a,b\n1,2' });
  const list = chatfiles.recent([]);
  const hit = list.find((x) => x.ref === `chat:made-files/${m.id}`);
  assert.ok(hit && hit.from === 'Made by the Copilot' && hit.name === 'again.csv');
  const other = '99999999-8888-7777-6666-555555555555';
  const r = chatfiles.attach(other, [hit.ref, 'chat:../../x/zzz'], () => null);
  assert.equal(r.files.length, 1);
  assert.equal(r.files[0].text, 'a,b\n1,2');
  assert.ok(r.files[0].path.startsWith(path.join(chatfiles.root(), other)));
  assert.equal(r.errors.length, 1);
});

test('everything made is under the data folder', () => {
  assert.ok(chatfiles.root().startsWith(dataDir));
});

test('edit_file changes slide text and spreadsheet cells, and leaves the rest of the file alone', () => {
  const pp = office.zip([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: 'ppt/slides/slide1.xml', data: '<p:sld><a:p><a:r><a:t>Q3 </a:t></a:r><a:r><a:t>results &amp; plans</a:t></a:r></a:p><a:p><a:r><a:t>Other</a:t></a:r></a:p></p:sld>' },
    { name: 'ppt/media/image1.png', data: Buffer.from([137, 80, 78, 71]) },
  ]);
  const f = chatfiles.add(CHAT, [{ name: 'deck.pptx', data: pp.toString('base64') }]).files[0];
  const r = made.edit({ path: f.path, changes: [{ find: 'Q3 results', replace: 'Q4 <results>' }] });
  const z = unzip(fs.readFileSync(r.file.path), () => true);
  assert.equal(z['ppt/slides/slide1.xml'].toString(), '<p:sld><a:p><a:r><a:t>Q4 &lt;results&gt; &amp; plans</a:t></a:r><a:r><a:t></a:t></a:r></a:p><a:p><a:r><a:t>Other</a:t></a:r></a:p></p:sld>');
  assert.deepEqual([...z['ppt/media/image1.png']], [137, 80, 78, 71], 'pictures are kept');
  const xl = chatfiles.add(CHAT, [{ name: 'p.xlsx', data: office.makeXlsx('item,price\napple,3').toString('base64') }]).files[0];
  const e = made.edit({ path: xl.path, changes: [{ find: 'apple', replace: 'pear' }] });
  assert.match(extract('p.xlsx', e.file.path).text, /pear,3/);
});

test('the viewer gets the structure of Word, Excel and PowerPoint files', async () => {
  const { structure } = await import('../core/lib/brain/office-view.js');
  const dir = path.join(chatfiles.root(), 'view'); fs.mkdirSync(dir, { recursive: true });
  const w = (n, b) => { const p = path.join(dir, n); fs.writeFileSync(p, b); return p; };
  const doc = structure('cv.docx', w('cv.docx', office.makeDocx('# Jane\n\nBuilt **fast** and *clean* things.\n\n- one\n- two\n\n## Skills\nNode')));
  assert.equal(doc.kind, 'docx');
  assert.deepEqual(doc.blocks.map((b) => b.t), ['h', 'gap', 'p', 'gap', 'p', 'p', 'gap', 'h', 'p']);
  assert.deepEqual(doc.blocks[2].runs, [{ text: 'Built ' }, { text: 'fast', b: true }, { text: ' and ' }, { text: 'clean', i: true }, { text: ' things.' }]);
  assert.equal(doc.blocks[0].l, 1);
  const table = office.zip([{ name: 'word/document.xml', data: '<w:document><w:body><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>Name</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>b</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>' }]);
  const t = structure('t.docx', w('t.docx', table));
  assert.equal(t.blocks[0].al, 'center');
  assert.deepEqual(t.blocks[1], { t: 'table', rows: [['a', 'b']] });
  const x = structure('q.xlsx', w('q.xlsx', office.makeXlsx('a,b\n1,2\n--- Sheet: Two ---\nx')));
  assert.deepEqual(x.sheets.map((s) => s.name), ['Sheet1', 'Two']);
  assert.equal(x.sheets[0].csv, 'a,b\n1,2');
  const pp = office.zip([{ name: 'ppt/slides/slide1.xml', data: '<p:sld><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><a:p><a:r><a:t>Q3 plan</a:t></a:r></a:p></p:sp><p:sp><a:p><a:pPr lvl="1"/><a:r><a:t>Hire two</a:t></a:r></a:p></p:sp></p:sld>' }]);
  const s = structure('d.pptx', w('d.pptx', pp));
  assert.deepEqual(s.slides, [{ title: 'Q3 plan', lines: [{ text: 'Hire two', lvl: 1 }] }]);
  assert.equal(structure('bad.docx', w('bad.docx', 'not a zip')), null);
  assert.equal(chatfiles.read('view', '00000000-0000-0000-0000-000000000000').ok, false);
});
