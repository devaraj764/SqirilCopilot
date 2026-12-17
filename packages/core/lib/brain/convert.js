// Turning a file into another format the user can edit or download. Everything goes through Markdown in the middle:
//   Word / Markdown / text  ->  Markdown  ->  Word (.docx), PDF, Markdown (.md), plain text (.txt) or a web page (.html)
// A PDF is not a source: rebuilding a layout from a PDF needs a large PDF library, which the app does not ship.
import { docx as readDocx } from './office-view.js';
import { markdownToPdf } from './pdf-out.js';

export const TARGETS = { docx: 'Word', pdf: 'PDF', md: 'Markdown', txt: 'Plain text', html: 'Web page' };
export const SOURCES = /\.(docx|md|markdown|txt)$/i;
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

/** The Markdown of a file (Word, Markdown or text), given its name and bytes. */
export async function toMarkdown(name, buf) {
  if (/\.docx$/i.test(name)) return docxToMarkdown(buf);
  if (/\.(md|markdown|txt)$/i.test(name)) return buf.toString('utf8');
  throw new Error('This kind of file cannot be converted. Word, Markdown and text files can.');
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
