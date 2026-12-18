// Turning a file into another format the user can edit or download. Everything goes through Markdown in the middle:
//   Word / Markdown / text / web page  ->  Markdown  ->  Word (.docx), PDF, Markdown (.md), plain text (.txt) or a web page (.html)
// A PDF is not a source: rebuilding a layout from a PDF needs a large PDF library, which the app does not ship.
import { docx as readDocx } from './office-view.js';
import { markdownToPdf } from './pdf-out.js';
import * as render from './render.js';

export const TARGETS = { docx: 'Word', pdf: 'PDF', md: 'Markdown', txt: 'Plain text', html: 'Web page' };
export const SOURCES = /\.(docx|md|markdown|txt|html?)$/i; // what can be converted with nothing else installed
// With LibreOffice installed, these too: older Word, Excel, PowerPoint and OpenDocument files, to PDF or a web page (and to each other).
export const OFFICE_ONLY = /\.(doc|odt|rtf|xlsx|xlsm|xls|ods|pptx|ppt|odp)$/i;
export const canConvert = (name) => SOURCES.test(name) || (OFFICE_ONLY.test(name) && render.engines().office);
const mdRuns = (runs) => runs.map((r) => {
  const t = r.text.replace(/\n/g, ' ');
  if (!t.trim()) return t;
  const lead = /^\s*/.exec(t)[0], trail = /\s*$/.exec(t)[0], core = t.trim();
  return lead + (r.b && r.i ? `***${core}***` : r.b ? `**${core}**` : r.i ? `*${core}*` : core) + trail;
}).join('');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', copy: '©', reg: '®', trade: '™', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', bull: '•', middot: '·', euro: '€', pound: '£' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
  return ENTITIES[e.toLowerCase()] ?? m;
});
/** Text inside a piece of HTML, on one line: tags dropped, entities decoded, spaces collapsed. Bold and italic kept as Markdown. */
const inlineText = (h) => decode(h.replace(/<br\s*\/?>/gi, ' ').replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _t, x) => (x.replace(/<[^>]+>/g, '').trim() ? `**${x.trim()}**` : x))
  .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _t, x) => (x.replace(/<[^>]+>/g, '').trim() ? `*${x.trim()}*` : x)).replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

/**
 * A web page as Markdown: its headings, paragraphs, lists, tables, bold and italic, and links as "text (address)". Styles, scripts,
 * pictures and layout are left out: this is for making an editable Word file or a plain PDF from the page's content.
 */
export function htmlToMarkdown(html) {
  let h = String(html).replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|template|svg|head|iframe|object|canvas)\b[\s\S]*?<\/\1>/gi, '');
  const body = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(h); if (body) h = body[1];
  const tables = [];
  h = h.replace(/<table\b[\s\S]*?<\/table>/gi, (t) => {
    const rows = [...t.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((r) => [...r[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((c) => inlineText(c[1]).replace(/\|/g, '/')));
    tables.push(rows.filter((r) => r.length).map((r) => `| ${r.join(' | ')} |`).join('\n'));
    return `\n\n@@TABLE${tables.length - 1}@@\n\n`;
  });
  h = h.replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href, t) => { const x = inlineText(t); return /^https?:\/\//i.test(href) && x && x !== href ? `${x} (${href})` : x || ''; });
  h = h.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, n, t) => `\n\n${'#'.repeat(Math.min(3, Number(n)))} ${inlineText(t).replace(/\*/g, '')}\n\n`);
  h = h.replace(/<li\b[^>]*>([\s\S]*?)(?=<li\b|<\/[uo]l>)/gi, (_m, t) => `\n- ${inlineText(t.replace(/<\/li>/gi, ''))}`);
  h = h.replace(/<\/?(ul|ol)\b[^>]*>/gi, '\n\n');
  h = h.replace(/<(p|div|section|article|header|footer|main|nav|aside|blockquote|figure|figcaption|address|pre|form|fieldset|dl|dt|dd|tr)\b[^>]*>([\s\S]*?)(?=<\/?(?:p|div|section|article|header|footer|main|nav|aside|blockquote|figure|figcaption|address|pre|form|fieldset|dl|dt|dd|tr|h[1-6]|ul|ol)\b|@@TABLE|\n\n)/gi, (_m, _t, x) => `\n\n${inlineText(x)}\n\n`);
  h = h.replace(/<br\s*\/?>/gi, '\n');
  const lines = h.split('\n').map((l) => (/^(#{1,3} |- |@@TABLE)/.test(l.trim()) ? l.trim() : inlineText(l)));
  return lines.join('\n').replace(/@@TABLE(\d+)@@/g, (_m, i) => tables[Number(i)]).replace(/\n{3,}/g, '\n\n').trim();
}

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
  if (/\.html?$/i.test(name)) { const md = htmlToMarkdown(buf.toString('utf8')); if (!md) throw new Error('This web page has no text to convert.'); return md; }
  throw new Error('This kind of file cannot be converted. Word, Markdown, text and web page files can.');
}

/** { filename, content } for the new file, in the wanted format ("docx", "md", "txt" or "html"). docx content is Markdown (the file maker builds the Word file from it). */
export async function convert(name, buf, to, { baseDir = '' } = {}) {
  const stem = name.replace(/\.[^.]+$/, '') || 'document';
  const ext = (/\.([^.]+)$/.exec(name)?.[1] || '').toLowerCase();
  const html = ext === 'html' || ext === 'htm', text = /^(md|markdown|txt)$/.test(ext), officeOnly = OFFICE_ONLY.test(name);
  const sheetOrSlides = /^(xlsx|xlsm|xls|ods|pptx|ppt|odp)$/.test(ext);
  if (!TARGETS[to]) throw new Error(`Cannot convert to ${to}. Choose one of: ${Object.keys(TARGETS).join(', ')}.`);
  if (html && !htmlToMarkdown(buf.toString('utf8')) && !/<(img|svg|canvas|picture|video)\b/i.test(buf.toString('utf8'))) throw new Error('This web page has no text to convert.');
  const OK = sheetOrSlides ? ['pdf', 'html'] : Object.keys(TARGETS);
  if (!OK.includes(to)) throw new Error(`A .${ext} file converts to ${OK.map((t) => TARGETS[t]).join(' or ')}, not ${TARGETS[to] || to}.`);
  const out = (buffer, how) => ({ filename: `${stem}.${to}`, buffer, how });
  const tried = [];
  // 1. Keep the look: Chrome for a web page (or Markdown drawn as one) to PDF; LibreOffice for Office files, and for a web page to Word.
  if (to === 'pdf' && (html || text)) {
    try { return out(await render.htmlToPdf(html ? buf.toString('utf8') : markdownToHtml(await toMarkdown(name, buf), stem), { baseDir }), 'chrome'); } catch (e) { tried.push(`Chrome: ${e.message}`); }
  }
  if ((html && (to === 'pdf' || to === 'docx')) || (!html && !text && to !== 'md' && to !== 'txt')) {
    try { return out(await render.officeConvert(name, buf, to), 'libreoffice'); } catch (e) { tried.push(`LibreOffice: ${e.message}`); }
  }
  if (officeOnly) throw new Error(`Converting a .${ext} file needs LibreOffice on this computer (${tried.join('; ') || 'not installed'}). Install it from libreoffice.org, then try again.`);
  // 2. The words only: through Markdown. Headings, lists, tables, bold and italic stay; colours, fonts and layout do not.
  const md = await toMarkdown(name, buf);
  const plain = to === 'pdf' || (to === 'docx' && html) ? `text only: ${tried.length ? tried.join('; ') : 'nothing to draw it with'}` : '';
  if (to === 'pdf') return { filename: `${stem}.pdf`, buffer: markdownToPdf(md, stem), how: 'text', note: plain };
  const content = to === 'html' ? (html ? buf.toString('utf8') : markdownToHtml(md, stem)) : to === 'txt' ? markdownToText(md) : md;
  return { filename: `${stem}.${to}`, content, how: 'text', note: plain };
}

/** One sentence for the Copilot or the person: what the conversion kept. */
export const keptText = (r) => (r.how === 'chrome' ? 'Drawn by Chrome, so it looks exactly like the page: styles, colours, fonts and layout.'
  : r.how === 'libreoffice' ? 'Converted by LibreOffice with its formatting (a web page\'s side-by-side layouts become stacked in Word).'
  : r.note ? `Only the text, headings, lists and tables were kept, not the styling (${r.note}). Installing Chrome or LibreOffice keeps the look.` : '');

/** The same, as the bytes of the new file: { filename, data } with data in base64. Word files are built here from the Markdown. */
export async function convertToBytes(name, buf, to, opts = {}) {
  const r = await convert(name, buf, to, opts);
  const bytes = r.buffer ? Buffer.from(r.buffer) : to === 'docx' ? (await import('./office.js')).makeDocx(r.content) : Buffer.from(r.content, 'utf8');
  return { filename: r.filename, data: Buffer.from(bytes).toString('base64'), kept: keptText(r) };
}
