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
  const page = r.content ?? r.buffer.toString('utf8'); // made by LibreOffice when it is installed, else from the text
  assert.match(page, /<h1[^>]*>\s*(<[^>]+>\s*)*Title/);
  assert.match(page, /bold/);
  assert.match(page, /one[\s\S]*two/); // a list (LibreOffice draws it as indented bullets)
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

test("a web page converts to Markdown, Word and PDF: its text, headings, lists and tables; no scripts or styles", async () => {
  const c = await import("../packages/core/lib/brain/convert.js")
  const html = '<!doctype html><html><head><title>Bakery</title><style>body{color:red}</style><script>alert("x")</script></head><body><h1>Rosa&#39;s Bakery</h1><p>We bake <strong>sourdough</strong> &amp; more.</p><ul><li>Bread</li><li>Cakes</li></ul><table><tr><th>Item</th><th>Price</th></tr><tr><td>Loaf</td><td>&euro;4</td></tr></table><a href="https://x.example/menu">Menu</a></body></html>'
  const md = c.htmlToMarkdown(html)
  assert.match(md, /^# Rosa's Bakery/); assert.match(md, /We bake \*\*sourdough\*\* & more\./); assert.match(md, /- Bread\n- Cakes/)
  assert.match(md, /\| Item \| Price \|\n\| Loaf \| €4 \|/); assert.match(md, /Menu \(https:\/\/x\.example\/menu\)/)
  assert.doesNotMatch(md, /alert|color:red|Bakery<\/title>/)
  const docx = await c.convertToBytes("bakery.html", Buffer.from(html), "docx"); assert.equal(docx.filename, "bakery.docx"); assert.equal(Buffer.from(docx.data, "base64").subarray(0, 2).toString(), "PK")
  const pdf = await c.convertToBytes("bakery.html", Buffer.from(html), "pdf"); assert.equal(Buffer.from(pdf.data, "base64").subarray(0, 4).toString(), "%PDF")
  await assert.rejects(c.convertToBytes("empty.html", Buffer.from("<script>x</script>"), "docx"), /no text/)
})

test("with Chrome and LibreOffice installed, conversions keep the look; without them, the text and a plain note", async (t) => {
  const c = await import("../packages/core/lib/brain/convert.js")
  const render = await import("../packages/core/lib/brain/render.js")
  const html = '<!doctype html><html><head><style>h1{background:#1e3a8a;color:#fff} .g{display:grid;grid-template-columns:1fr 1fr}</style></head><body><h1>Trip</h1><div class="g"><p>Day 1</p><p>Day 2</p></div></body></html>'
  const e = render.engines()
  if (e.chrome) {
    const r = await c.convert("trip.html", Buffer.from(html), "pdf")
    assert.equal(r.how, "chrome"); assert.equal(r.buffer.subarray(0, 4).toString(), "%PDF"); assert.match(c.keptText(r), /exactly like the page/)
  } else t.diagnostic("Chrome is not installed here: skipped the Chrome PDF")
  if (e.office) {
    const d = await c.convert("trip.html", Buffer.from(html), "docx")
    assert.equal(d.how, "libreoffice"); assert.equal(d.buffer.subarray(0, 2).toString(), "PK")
    const p = await c.convert("trip.docx", d.buffer, "pdf"); assert.equal(p.how, "libreoffice")
    await assert.rejects(c.convert("sheet.xlsx", Buffer.from("x"), "docx"), /converts to PDF or Web page/)
  } else t.diagnostic("LibreOffice is not installed here: skipped the LibreOffice conversions")
  // Neither program: the words only, and it says so.
  const keep = [process.env.PATH, process.env.SQIRIL_CHROME, process.env.SQIRIL_SOFFICE]
  process.env.PATH = "/nonexistent"; delete process.env.SQIRIL_CHROME; delete process.env.SQIRIL_SOFFICE
  try {
    const r = await c.convert("trip.html", Buffer.from(html), "pdf")
    assert.equal(r.how, "text"); assert.match(c.keptText(r), /Only the text/)
    await assert.rejects(c.convert("sheet.xlsx", Buffer.from("x"), "pdf"), /needs LibreOffice/)
  } finally { process.env.PATH = keep[0]; if (keep[1]) process.env.SQIRIL_CHROME = keep[1]; if (keep[2]) process.env.SQIRIL_SOFFICE = keep[2] }
})
