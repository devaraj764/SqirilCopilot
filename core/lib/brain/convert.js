// Turning a file into another format the user can edit or download. Everything goes through Markdown in the middle:
//   PDF / Word / Markdown / text  ->  Markdown  ->  Word (.docx), Markdown (.md), plain text (.txt) or a web page (.html)
// A PDF has no paragraphs, only text placed on a page, so the layout is rebuilt from where each piece of text sits and how big it is:
// bigger text becomes a heading, a bullet or number starts a list item, and lines that follow closely are joined into one paragraph.
// Tables, columns and pictures are not rebuilt, and a scanned PDF (only pictures of pages) has no text to take out.
import { docx as readDocx } from './office-view.js';
import { markdownToPdf } from './pdf-out.js';

export const TARGETS = { docx: 'Word', pdf: 'PDF', md: 'Markdown', txt: 'Plain text', html: 'Web page' };
export const SOURCES = /\.(pdf|docx|md|markdown|txt)$/i;
const MAX_PAGES = 300;

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };

/** Lines of one page: [{ y, x, size, text }] from the top of the page down. */
function pageLines(items) {
  const rows = [];
  for (const it of items) {
    if (!it.str || !it.str.trim() || !Array.isArray(it.transform)) continue;
    const size = Math.abs(it.transform[3]) || it.height || 10, x = it.transform[4], y = it.transform[5];
    const row = rows.find((r) => Math.abs(r.y - y) < size * 0.35);
    if (row) row.parts.push({ x, w: it.width || 0, size, str: it.str }); else rows.push({ y, parts: [{ x, w: it.width || 0, size, str: it.str }] });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((r) => {
    r.parts.sort((a, b) => a.x - b.x);
    let text = '', end = null;
    for (const p of r.parts) {
      if (end !== null && p.x - end > p.size * 0.15 && !/\s$/.test(text) && !/^\s/.test(p.str)) text += ' ';
      text += p.str; end = p.x + p.w;
    }
    const chars = r.parts.reduce((n, p) => n + p.str.length, 0);
    const size = r.parts.reduce((m, p) => (p.str.length * 2 >= chars ? Math.max(m, p.size) : m), 0) || r.parts[0].size;
    const last = r.parts[r.parts.length - 1];
    return { y: r.y, x: r.parts[0].x, w: last.x + last.w - r.parts[0].x, size, text: text.replace(/\s+/g, ' ').trim() };
  }).filter((l) => l.text);
}

const BULLET = /^[•◦▪▫●○■□‣⁃·–—-]\s+/;
const NUMBER = /^(\d{1,3}[.)])\s+/;

/** Markdown from the lines of every page (pages: arrays of lines). */
export function linesToMarkdown(pages) {
  const sizes = [];
  for (const ls of pages) for (const l of ls) for (let i = 0; i < Math.min(l.text.length, 200); i += 10) sizes.push(Math.round(l.size * 2) / 2);
  const body = median(sizes) || 10;
  const out = []; let para = [], prev = null;
  const join = (a, b) => (/[A-Za-z]-$/.test(a) && /^[a-z]/.test(b) ? a.slice(0, -1) + b : `${a} ${b}`);
  const flush = () => { if (para.length) { out.push(para.reduce(join)); para = []; } };
  for (const ls of pages) {
    prev = null;
    // A list drawn without bullet characters (the marker is a shape, not text): two or more lines in a row indented by the same amount
    const margin = Math.min(...ls.map((l) => l.x)), maxW = Math.max(...ls.map((l) => l.w));
    const deep = (l) => l && l.x - margin >= body * 1.5 && l.size / body < 1.25;
    const same = (a, b) => deep(a) && deep(b) && Math.abs(a.x - b.x) < 2;
    for (let i = 0; i < ls.length; i++) {
      const l = ls[i];
      const ratio = l.size / body;
      const gap = prev ? prev.y - l.y : 0;
      const close = prev && gap > 0 && gap <= Math.max(l.size, prev.size) * 1.65 && Math.abs(prev.size - l.size) < body * 0.15;
      const bullet = BULLET.exec(l.text), number = NUMBER.exec(l.text);
      const drawn = !bullet && !number && (same(prev, l) || same(l, ls[i + 1])) && !(para.length && close && same(prev, l) && prev.w > maxW * 0.75);
      if (ratio >= 1.25 && l.text.length < 160) {
        flush();
        const level = ratio >= 1.7 ? 1 : ratio >= 1.35 ? 2 : 3;
        const last = out[out.length - 1];
        if (close && last && /^#{1,3} /.test(last) && last.startsWith('#'.repeat(level) + ' ')) out[out.length - 1] = join(last, l.text); // a heading that wrapped
        else out.push(`${'#'.repeat(level)} ${l.text}`);
      } else if (bullet || number || drawn) {
        flush(); para = [bullet ? `- ${l.text.slice(bullet[0].length)}` : drawn ? `- ${l.text}` : l.text];
      } else if (para.length && close) {
        para.push(l.text); // the next line of the same paragraph or list item
      } else {
        flush(); para = [l.text];
      }
      prev = l;
    }
    flush();
  }
  flush();
  // list items are single lines of their own, the rest are paragraphs separated by a blank line
  const lines = [];
  for (let i = 0; i < out.length; i++) {
    const kind = (t = '') => (/^- /.test(t) ? 'b' : /^\d{1,3}[.)] /.test(t) ? 'n' : '');
    if (lines.length && !(kind(out[i]) && kind(out[i]) === kind(out[i - 1]))) lines.push('');
    lines.push(out[i]);
  }
  return lines.join('\n').trim();
}

/** A PDF's text as Markdown. Throws a plain message when there is no text (a scanned PDF). */
export async function pdfToMarkdown(buf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;
  try {
    const pages = [];
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      const page = await doc.getPage(n);
      pages.push(pageLines((await page.getTextContent()).items));
      page.cleanup();
    }
    const md = linesToMarkdown(pages);
    if (!md) throw new Error('This PDF has no text to take out: it is probably scanned pages (pictures). Reading a scan needs OCR, which is not built in.');
    return doc.numPages > MAX_PAGES ? `${md}\n\n*(Only the first ${MAX_PAGES} pages were converted.)*` : md;
  } finally { await task.destroy().catch(() => {}); }
}

const mdRuns = (runs) => runs.map((r) => {
  const t = r.text.replace(/\n/g, ' ');
  if (!t.trim()) return t;
  const lead = /^\s*/.exec(t)[0], trail = /\s*$/.exec(t)[0], core = t.trim();
  return lead + (r.b && r.i ? `***${core}***` : r.b ? `**${core}**` : r.i ? `*${core}*` : core) + trail;
}).join('');

/** A Word file as Markdown (headings, lists, bold and italic, tables as rows of text). */
export function docxToMarkdown(buf) {
  const d = readDocx(buf);
  if (!d) throw new Error('No text could be read from this Word file.');
  const out = [];
  for (const b of d.blocks) {
    if (b.t === 'gap') { if (out.length && out[out.length - 1] !== '') out.push(''); continue; }
    if (b.t === 'table') { out.push(...b.rows.map((r) => `| ${r.map((c) => c.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '/')).join(' | ')} |`), ''); continue; }
    let text = mdRuns(b.runs).trim();
    if (!text) continue;
    const typed = b.t === 'p' && /^[•◦▪●‣]\s+/.test(text); // a bullet typed as a character, not a real list
    if (typed) text = text.replace(/^[•◦▪●‣]\s+/, '');
    const item = b.list || typed;
    out.push(b.t === 'h' ? `${'#'.repeat(b.l)} ${text.replace(/\*/g, '')}` : item ? `${'  '.repeat(b.lvl || 0)}- ${text}` : text);
    if (!item) out.push('');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s) => esc(s).replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*]+)\*/g, '<em>$1</em>');

export function markdownToHtml(md, title = 'Document') {
  const out = []; let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
  let para = [];
  const flush = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  for (const line of lines) {
    const h = /^(#{1,3})\s+(.*)$/.exec(line), b = /^\s*[-*•]\s+(.*)$/.exec(line), n = /^\s*\d{1,3}[.)]\s+(.*)$/.exec(line), t = /^\|(.+)\|\s*$/.exec(line);
    if (h) { flush(); close(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); }
    else if (b || n) { flush(); const tag = b ? 'ul' : 'ol'; if (list !== tag) { close(); out.push(`<${tag}>`); list = tag; } out.push(`<li>${inline((b || n)[1])}</li>`); }
    else if (t) { flush(); close(); out.push(`<p>${inline(t[1].split('|').map((c) => c.trim()).join('  ·  '))}</p>`); }
    else if (!line.trim()) { flush(); close(); }
    else para.push(line.trim());
  }
  flush(); close();
  return `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font-family:system-ui,sans-serif;max-width:48rem;margin:2rem auto;padding:0 1rem;line-height:1.6}</style></head><body>\n${out.join('\n')}\n</body></html>\n`;
}

export const markdownToText = (md) => String(md).replace(/^#{1,3}\s+/gm, '').replace(/\*\*\*([^*]+)\*\*\*|\*\*([^*]+)\*\*|\*([^*]+)\*/g, (_m, a, b, c) => a ?? b ?? c).replace(/^\|\s*|\s*\|\s*$/gm, '').replace(/\s*\|\s*/g, '  ');

/** The Markdown of a file (PDF, Word, Markdown or text), given its name and bytes. */
export async function toMarkdown(name, buf) {
  if (/\.pdf$/i.test(name)) return pdfToMarkdown(buf);
  if (/\.docx$/i.test(name)) return docxToMarkdown(buf);
  if (/\.(md|markdown|txt)$/i.test(name)) return buf.toString('utf8');
  throw new Error('This kind of file cannot be converted. PDF, Word, Markdown and text files can.');
}

/** { filename, content } for the new file, in the wanted format ("docx", "md", "txt" or "html"). docx content is Markdown (the file maker builds the Word file from it). */
export async function convert(name, buf, to) {
  if (!TARGETS[to]) throw new Error(`Cannot convert to ${to}. Choose one of: ${Object.keys(TARGETS).join(', ')}.`);
  const md = await toMarkdown(name, buf);
  const stem = name.replace(/\.[^.]+$/, '') || 'document';
  if (to === 'pdf') return { filename: `${stem}.pdf`, buffer: markdownToPdf(md, stem) };
  const content = to === 'html' ? markdownToHtml(md, stem) : to === 'txt' ? markdownToText(md) : md;
  return { filename: `${stem}.${to}`, content };
}
