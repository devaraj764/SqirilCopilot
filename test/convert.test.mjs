import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { docxToMarkdown, markdownToHtml, markdownToText, convert } from '../packages/core/lib/brain/convert.js';
import { makeDocx } from '../packages/core/lib/brain/office.js';

test('Word to Markdown keeps headings, bold and lists, and Markdown round-trips to Word', async () => {
  const buf = makeDocx('# Title\n\nSome **bold** words.\n\n- one\n- two');
  const md = docxToMarkdown(buf);
  assert.match(md, /^# Title/);
  assert.match(md, /Some \*\*bold\*\* words\./);
  assert.match(md, /- one\n- two/);
  const r = await convert('note.docx', buf, 'html');
  assert.equal(r.filename, 'note.html');
  assert.match(r.content, /<h1>Title<\/h1>/);
  assert.match(r.content, /<strong>bold<\/strong>/);
  assert.match(r.content, /<ul>\n<li>one<\/li>/);
});

test('text and html output, and unsupported targets', async () => {
  assert.equal(markdownToText('# Hi\n\n**bold** and *it*'), 'Hi\n\nbold and it');
  assert.match(markdownToHtml('a <b> & c'), /a &lt;b&gt; &amp; c/);
  const r = await convert('a.md', Buffer.from('# T\n\ntext'), 'docx');
  assert.deepEqual([r.filename, r.content], ['a.docx', '# T\n\ntext']);
  await assert.rejects(convert('a.md', Buffer.from('x'), 'xls'), /Cannot convert/);
  await assert.rejects(convert('a.png', Buffer.from('x'), 'md'), /cannot be converted/);
  await assert.rejects(convert('a.pdf', Buffer.from('%PDF-1.4'), 'md'), /cannot be converted/);
});

test('convert end to end: a Word file becomes a saved Markdown file and a Word copy in the Copilot folder', async () => {
  await import('./helpers.mjs');
  const chatfiles = await import('../packages/core/lib/brain/chatfiles.js');
  const made = await import('../packages/core/lib/brain/madefiles.js');
  const src = made.make({ filename: 'plan.docx', content: '# Plan\n\nFirst **step**.\n\n- one\n- two' });
  const read = chatfiles.read(src.chat, src.id);
  assert.ok(read.ok);
  for (const to of ['md', 'docx', 'pdf', 'txt', 'html']) {
    const f = made.make(await convert(read.name, Buffer.from(read.data, 'base64'), to));
    assert.equal(f.chat, 'made-files');
    assert.match(f.name, new RegExp(`^plan\\.${to}$`));
    assert.ok(f.path.startsWith(path.join(chatfiles.root(), 'made-files') + path.sep));
    const back = chatfiles.read(f.chat, f.id);
    assert.ok(back.ok && back.data.length > 0, to);
  }
});

test('PDF output is a real PDF with the text in it, across several pages', async () => {
  const { markdownToPdf } = await import('../packages/core/lib/brain/pdf-out.js');
  const md = '# Report\n\n' + Array.from({ length: 60 }, (_, i) => `Paragraph ${i} with some (brackets), a back\\slash and \u201cquotes\u201d to wrap across the line when it gets long enough to need it.`).join('\n\n') + '\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |';
  const buf = markdownToPdf(md, 'Report');
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(/\/Count ([2-9]|\d{2,})/.test(buf.toString('latin1')), 'more than one page');
  const { spawnSync } = await import('node:child_process');
  if (spawnSync('pdftotext', ['-v']).error) return; // the read-back needs poppler's pdftotext
  const fs = await import('node:fs'), os = await import('node:os');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-pdfout-')), 'r.pdf');
  fs.writeFileSync(f, buf);
  const back = spawnSync('pdftotext', ['-layout', '-q', f, '-'], { encoding: 'utf8' }).stdout;
  fs.rmSync(path.dirname(f), { recursive: true, force: true });
  assert.match(back, /Report/); assert.match(back, /Paragraph 59/); assert.match(back, /\(brackets\)/); assert.match(back, /one/); assert.match(back, /1\D{0,8}2/);
});
