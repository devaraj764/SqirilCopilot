// Makes a plain, readable PDF from Markdown with no packages: A4 pages, the built-in Helvetica fonts, headings, bullets, numbered lists, tables as
// aligned rows, word wrap. It is for reading and printing; layout, pictures and fonts of an original are not kept. Characters outside Latin-1 become "?".
const W = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const PAGE_W = 595, PAGE_H = 842, MARGIN = 56, BOTTOM = 56;
const clean = (s) => String(s).replace(/[—–−]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/•|●|▪/g, '*').replace(/…/g, '...').replace(/ |\t/g, ' ').replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
const width = (s, size, bold) => { let w = 0; for (const ch of s) { const c = ch.charCodeAt(0); w += (c >= 32 && c <= 126 ? W[c - 32] : 556) * (bold ? 1.06 : 1); } return w * size / 1000; };
const esc = (s) => s.replace(/[\\()]/g, '\\$&');

function wrap(text, size, bold, max) {
  const out = []; let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let w = word;
    while (width(w, size, bold) > max) { // a very long word is cut so it never runs off the page
      let n = w.length; while (n > 1 && width(w.slice(0, n), size, bold) > max) n--;
      if (line) { out.push(line); line = ''; }
      out.push(w.slice(0, n)); w = w.slice(n);
    }
    const t = line ? `${line} ${w}` : w;
    if (width(t, size, bold) <= max) line = t; else { out.push(line); line = w; }
  }
  if (line) out.push(line);
  return out;
}

/** Markdown text → a PDF as a Buffer. */
export function markdownToPdf(md, title = 'Document') {
  const pages = [[]]; let y = PAGE_H - MARGIN;
  const put = (text, { size = 11, bold = false, x = MARGIN, gap = 4 } = {}) => {
    const lead = size * 1.35;
    for (const l of wrap(clean(text), size, bold, PAGE_W - MARGIN - x)) {
      if (y - lead < BOTTOM) { pages.push([]); y = PAGE_H - MARGIN; }
      y -= lead; pages.at(-1).push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(1)} ${y.toFixed(1)} Td (${esc(l)}) Tj ET`);
    }
    y -= gap;
  };
  const plain = (s) => s.replace(/\*\*\*([^*]+)\*\*\*|\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`/g, (_m, a, b, c, d) => a ?? b ?? c ?? d).replace(/!?\[([^\]]*)\]\(([^)]*)\)/g, '$1');
  for (const raw of String(md).replace(/\r/g, '').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    let m;
    if (!line.trim()) { y -= 5; continue; }
    if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) { const n = m[1].length; put(plain(m[2]), { size: [20, 16, 13, 12, 11, 11][n - 1], bold: true, gap: 6 }); continue; }
    if (/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)) continue; // table divider row
    if (/^\s*\|.*\|\s*$/.test(line)) { put(plain(line.replace(/^\s*\||\|\s*$/g, '').split('|').map((c) => c.trim()).join('    ')), { gap: 2 }); continue; }
    if ((m = /^(\s*)[-*+]\s+(.*)$/.exec(line))) { put(`*  ${plain(m[2])}`, { x: MARGIN + 12 + Math.min(m[1].length, 8) * 6, gap: 2 }); continue; }
    if ((m = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(line))) { put(`${m[2]}.  ${plain(m[3])}`, { x: MARGIN + 12 + Math.min(m[1].length, 8) * 6, gap: 2 }); continue; }
    put(plain(line.replace(/^>\s?/, '')));
  }
  // objects: 1 catalog, 2 pages, 3/4 fonts, 5 info, then a page + content stream per page
  const objs = [];
  const add = (body) => objs.push(body);
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${6 + i * 2} 0 R`).join(' ')}] >>`);
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  add(`<< /Title (${esc(clean(title))}) /Producer (Sqiril Copilot) >>`);
  pages.forEach((p, i) => {
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + i * 2} 0 R >>`);
    const s = p.join('\n');
    add(`<< /Length ${Buffer.byteLength(s, 'latin1')} >>\nstream\n${s}\nendstream`);
  });
  let out = '%PDF-1.4\n'; const offs = [];
  objs.forEach((b, i) => { offs.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${b}\nendobj\n`; });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
