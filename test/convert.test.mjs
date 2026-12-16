import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { linesToMarkdown, docxToMarkdown, markdownToHtml, markdownToText, convert } from '../packages/core/lib/brain/convert.js';
import { makeDocx } from '../packages/core/lib/brain/office.js';

const line = (y, text, o = {}) => ({ y, x: 40, w: 300, size: 12, text, ...o });

test('PDF lines become headings, paragraphs and lists', () => {
  const page = [
    line(760, 'Quarterly Report', { size: 24 }),
    line(720, 'This is the first line of a paragraph'),
    line(706, 'that goes on to a second line.'),
    line(670, "Highlights", { size: 19 }),
    line(640, '• Revenue grew', { }),
    line(624, '• Costs fell', { }),
    line(590, '1. First step'),
    line(574, '2. Second step'),
  ];
  const md = linesToMarkdown([page]);
  assert.match(md, /^# Quarterly Report\n\nThis is the first line of a paragraph that goes on to a second line\.\n\n## Highlights\n\n- Revenue grew\n- Costs fell\n\n1\. First step\n2\. Second step$/);
});

test('a list with no bullet characters is found by its indent', () => {
  const page = [line(700, 'Intro text that sits at the margin and is quite long to count as body'), line(660, 'Revenue grew', { x: 90, w: 80 }), line(644, 'Costs fell', { x: 90, w: 60 }), line(600, 'Closing line at the margin')];
  assert.match(linesToMarkdown([page]), /- Revenue grew\n- Costs fell\n\nClosing line/);
});

test('a hyphenated word at the end of a line is joined', () => {
  assert.match(linesToMarkdown([[line(700, 'The conver-'), line(686, 'sion works')]]), /The conversion works/);
});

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

test('PDF output is a real PDF that reads back to the same text, across several pages', async () => {
  const { markdownToPdf } = await import('../packages/core/lib/brain/pdf-out.js');
  const { pdfToMarkdown } = await import('../packages/core/lib/brain/convert.js');
  const md = '# Report\n\n' + Array.from({ length: 60 }, (_, i) => `Paragraph ${i} with some (brackets), a back\\slash and \u201cquotes\u201d to wrap across the line when it gets long enough to need it.`).join('\n\n') + '\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |';
  const buf = markdownToPdf(md, 'Report');
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  const back = await pdfToMarkdown(buf);
  assert.match(back, /Report/); assert.match(back, /Paragraph 59/); assert.match(back, /\(brackets\)/); assert.match(back, /one/); assert.match(back, /1\s+2/);
});
