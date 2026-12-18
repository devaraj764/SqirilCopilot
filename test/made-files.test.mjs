import { dataDir } from './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const chatfiles = await import('../packages/core/lib/brain/chatfiles.js');
const made = await import('../packages/core/lib/brain/madefiles.js');
const office = await import('../packages/core/lib/brain/office.js');
const { extract, unzip } = await import('../packages/core/lib/brain/extract.js');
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
  const { structure } = await import('../packages/core/lib/brain/office-view.js');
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

test('originals can be edited in place with the first version kept; made files are changed in place; other paths only get copies', () => {
  const add = chatfiles.add(CHAT, [{ name: 'note.txt', data: b64('red apple') }]).files[0];
  const o = made.origin(add.path);
  assert.equal(o.kind, 'chat');
  const r = made.edit({ path: add.path, changes: [{ find: 'red', replace: 'green' }], mode: 'original' });
  assert.equal(r.file.path, add.path, 'the same file, no new copy');
  assert.equal(fs.readFileSync(add.path, 'utf8'), 'green apple');
  assert.equal(fs.readFileSync(path.join(path.dirname(add.path), '.original', path.basename(add.path)), 'utf8'), 'red apple', 'first version kept');
  made.edit({ path: add.path, changes: [{ find: 'green', replace: 'blue' }], mode: 'original' });
  assert.equal(fs.readFileSync(path.join(path.dirname(add.path), '.original', path.basename(add.path)), 'utf8'), 'red apple', 'only the first version is kept');
  const c = made.edit({ path: add.path, changes: [{ find: 'blue', replace: 'pink' }] });
  assert.notEqual(c.file.path, add.path, 'copy mode makes a new file');
  assert.equal(fs.readFileSync(add.path, 'utf8'), 'blue apple');
  assert.equal(made.origin(c.file.path).kind, 'made');
  const again = made.edit({ path: c.file.path, changes: [{ find: 'pink', replace: 'gold' }], mode: 'original' });
  assert.equal(again.file.path, c.file.path, 'a made file is changed in place');
  assert.equal(made.origin('/etc/hostname').kind, 'other');
  assert.throws(() => made.replaceOriginal(c.file.path, '/etc/hostname'), /My files or one attached/);
  const script = made.make({ filename: 'result.txt', content: 'from a script' });
  const back = made.replaceOriginal(script.path, add.path);
  assert.equal(fs.readFileSync(add.path, 'utf8'), 'from a script');
  assert.equal(back.path, add.path);
  assert.ok(!fs.existsSync(script.path), 'the made file is removed once it replaced the original');
});

test('editing the same file again changes the copy it made, not another copy', () => {
  const add = chatfiles.add(CHAT, [{ name: 'again.txt', data: b64('one two') }]).files[0];
  const a = made.edit({ path: add.path, changes: [{ find: 'one', replace: '1' }] });
  const b = made.edit({ path: add.path, changes: [{ find: 'two', replace: '2' }] });
  assert.equal(b.file.path, a.file.path, 'same copy');
  assert.equal(fs.readFileSync(b.file.path, 'utf8'), '1 2', 'both edits are in it');
  assert.equal(fs.readFileSync(add.path, 'utf8'), 'one two', 'the original is untouched');
  assert.equal(made.copyOf(add.path), a.file.path);
});

test('the file manager lists every stored file, and deleting one removes it with the first version kept when it was edited', () => {
  const CHAT2 = '99999999-2222-3333-4444-555555555555';
  const [a] = chatfiles.add(CHAT2, [{ name: 'notes.txt', data: b64('one') }]).files;
  const m = made.make({ filename: 'plan.md', content: '# plan' });
  chatfiles.save(CHAT2, a.id, 'two'); // keeps the first version in .original/
  const kept = path.join(chatfiles.folderOf(CHAT2), '.original', `${a.id}-notes.txt`);
  assert.ok(fs.existsSync(kept), 'the first version is kept');
  const all = chatfiles.listAll();
  assert.ok(all.some((f) => f.chatId === CHAT2 && f.id === a.id && f.name === 'notes.txt'), 'the attached file is listed');
  assert.ok(all.some((f) => f.chatId === 'made-files' && f.name === 'plan.md'), 'the made file is listed');
  chatfiles.remove(CHAT2, a.id);
  assert.ok(!fs.existsSync(a.path) && !fs.existsSync(kept), 'the file and its kept first version are gone');
  assert.ok(!chatfiles.listAll().some((f) => f.id === a.id));
  assert.ok(fs.existsSync(m.path), 'other files are untouched');
  assert.equal(chatfiles.folderOf('../x'), '', 'a bad chat id gives no folder');
});

test('a Word paragraph centered by its style (not by the paragraph) reads as centered, and the read-back says so', async () => {
  const { structure } = await import('../packages/core/lib/brain/office-view.js');
  const { describe, contains } = await import('../packages/core/lib/brain/inspect.js');
  const { zip } = await import('../packages/core/lib/brain/office.js');
  const doc = '<?xml version="1.0"?><w:document xmlns:w="w"><w:body><w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Jane Doe</w:t></w:r></w:p><w:p><w:pPr><w:pStyle w:val="Title"/><w:jc w:val="left"/></w:pPr><w:r><w:t>Left one</w:t></w:r></w:p><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>Right bold</w:t></w:r></w:p></w:body></w:document>';
  const styles = '<w:styles xmlns:w="w"><w:style w:type="paragraph" w:styleId="Base"><w:pPr><w:jc w:val="center"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Title"><w:basedOn w:val="Base"/></w:style></w:styles>';
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'insp-')), 'cv.docx');
  fs.writeFileSync(file, zip([{ name: 'word/document.xml', data: Buffer.from(doc) }, { name: 'word/styles.xml', data: Buffer.from(styles) }]));
  const d = structure('cv.docx', file);
  assert.deepEqual(d.blocks.map((b) => b.al), ['center', undefined, 'right']);
  const text = describe('cv.docx', file);
  assert.match(text, /aligned center.*Jane Doe/);
  assert.match(text, /aligned left.*Left one/);
  assert.match(text, /aligned right, bold: Right bold/);
  assert.deepEqual(contains('cv.docx', file, ['Jane Doe', 'Missing']).map((x) => x.found), [true, false]);
});

test('the file tools read a saved file back, so the Copilot can see what really landed', async () => {
  const { runFileTool, FILE_TOOL_NAMES } = await import('../packages/core/lib/agent/file-tools.js');
  assert.ok(FILE_TOOL_NAMES.has('check_file') && FILE_TOOL_NAMES.has('edit_file'));
  const f = made.make({ filename: 'readback.docx', content: '# Jane Doe\n\nBuilt **fast** things.' });
  const seen = await runFileTool('check_file', { path: f.path }, { confirm: async () => 'copy', emit: () => {} });
  assert.match(seen, /heading 1.*Jane Doe/);
  const edited = await runFileTool('edit_file', { path: f.path, changes: [{ find: 'fast', replace: 'quick' }, { find: 'nothing here', replace: 'x' }] }, { confirm: async () => 'original', emit: () => {} });
  assert.match(edited, /Changed: 1 of 2/);
  assert.match(edited, /Read back from the saved file/);
  assert.match(edited, /Built quick things/);
});

test('write_file with replaces rewrites a file the Copilot made in place, with no -v2 copy; a new file is still new', async () => {
  const { runFileTool, resetFiles } = await import('../packages/core/lib/agent/file-tools.js');
  resetFiles();
  const cards = [], ask = { n: 0 };
  const ctx = { confirm: async () => { ask.n++; return 'Edit the original'; }, emit: (k, t) => { if (k === 'file') cards.push(JSON.parse(t)); } };
  const first = await runFileTool('write_file', { filename: 'trip-plan.html', content: '<h1>Plan</h1>' }, ctx);
  assert.match(first, /replaces = /);
  const p = cards[0].path, before = fs.readdirSync(path.dirname(p)).length;
  const r = await runFileTool('write_file', { filename: 'trip-plan-v2.html', content: '<h1>Plan, day 2 added</h1>', replaces: p }, ctx);
  assert.match(r, /Rewrote "trip-plan\.html" in place/);
  assert.equal(fs.readFileSync(p, 'utf8'), '<h1>Plan, day 2 added</h1>');
  assert.equal(fs.readdirSync(path.dirname(p)).length, before, 'no new file next to it');
  assert.equal(cards[1].path, p); assert.equal(ask.n, 0, 'its own file: no question');
  await assert.rejects(runFileTool('write_file', { filename: 'trip-plan.docx', content: '# x', replaces: p }, ctx), /\.html file/);
});

test('write_file with replaces on a file the user added asks once, and with "copy" keeps updating the same copy', async () => {
  const { runFileTool, resetFiles } = await import('../packages/core/lib/agent/file-tools.js');
  const myfiles = await import('../packages/core/lib/brain/myfiles.js');
  resetFiles();
  const src = path.join(dataDir, 'notes.md'); fs.writeFileSync(src, '# Notes');
  const mine = myfiles.add(src);
  const p = myfiles.find(mine.id).path;
  const cards = [], ask = { n: 0 };
  const ctx = { confirm: async () => { ask.n++; return 'Make a new copy'; }, emit: (k, t) => { if (k === 'file') cards.push(JSON.parse(t)); } };
  await runFileTool('write_file', { filename: 'notes.md', content: '# Notes 2', replaces: p }, ctx);
  await runFileTool('write_file', { filename: 'notes.md', content: '# Notes 3', replaces: p }, ctx);
  assert.equal(ask.n, 1); assert.equal(fs.readFileSync(p, 'utf8'), '# Notes', 'the original is unchanged');
  assert.equal(cards[0].path, cards[1].path, 'the second change updated the first copy');
  assert.equal(fs.readFileSync(cards[1].path, 'utf8'), '# Notes 3');
});
