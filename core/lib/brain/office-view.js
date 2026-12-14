// The structure of a Word, Excel or PowerPoint file for the viewer: headings, bold and italic runs, lists and tables for Word; sheets for Excel;
// slides (title, bullets, notes) for PowerPoint. It is a reading view, not a layout engine: fonts, columns, pictures and exact spacing are not
// reproduced. No dependencies; never throws (returns null when nothing could be read).
import fs from 'node:fs';
import { unzip, extract } from './extract.js';
import { workbook } from './xlsx-view.js';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const dec = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === '#') { const c = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ''; }
  return ENT[e] ?? m;
});
const MAX_BLOCKS = 4000, MAX_SLIDES = 200;
const on = (xml, tag) => { const m = new RegExp(`<w:${tag}(?:\\s[^>]*)?/?>`).exec(xml); return !!m && !/w:val="(0|false|none)"/.test(m[0]); };
const num = (n) => Number(/(\d+)\.xml$/.exec(n)?.[1] ?? 0);

function runsOf(p) {
  const out = [];
  for (const r of p.matchAll(/<w:r[ >][\s\S]*?<\/w:r>/g)) {
    const x = r[0];
    const text = [...x.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g)].map((m) => (m[0] === '<w:tab/>' ? '\t' : m[0] === '<w:br/>' ? '\n' : dec(m[1]))).join('');
    if (!text) continue;
    const rpr = /<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(x)?.[1] ?? '';
    const run = { text, ...(on(rpr, 'b') ? { b: true } : {}), ...(on(rpr, 'i') ? { i: true } : {}), ...(/<w:u(?:\s[^>]*)?\/?>/.test(rpr) && on(rpr, 'u') ? { u: true } : {}) };
    const last = out[out.length - 1];
    if (last && !last.b === !run.b && !last.i === !run.i && !last.u === !run.u) last.text += text; else out.push(run);
  }
  return out;
}

// Alignment a paragraph style gives (Word keeps it in styles.xml, following basedOn), e.g. a "Heading 1" centered for the whole document.
function styleAlign(xml) {
  const own = {}, base = {};
  for (const m of (xml ?? '').matchAll(/<w:style\b[^>]*w:type="paragraph"[^>]*>[\s\S]*?<\/w:style>/g)) {
    const id = /w:styleId="([^"]+)"/.exec(m[0])?.[1];
    if (!id) continue;
    own[id] = /<w:pPr>[\s\S]*?<w:jc w:val="(center|right|both|left|start|end)"/.exec(m[0])?.[1];
    base[id] = /<w:basedOn w:val="([^"]+)"/.exec(m[0])?.[1];
  }
  const get = (id, n = 0) => (id && n < 8 ? own[id] ?? get(base[id], n + 1) : undefined);
  return get;
}

export function docx(buf) {
  const z = unzip(buf, (n) => n === 'word/document.xml' || n === 'word/styles.xml');
  const sAlign = styleAlign(z['word/styles.xml']?.toString('utf8'));
  const xml = z['word/document.xml']?.toString('utf8');
  const body = xml && /<w:body>([\s\S]*)<\/w:body>/.exec(xml)?.[1];
  if (!body) return null;
  const blocks = [];
  for (const m of body.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>|<w:p\/>|<w:p[ >][\s\S]*?<\/w:p>/g)) {
    if (blocks.length >= MAX_BLOCKS) break;
    const x = m[0];
    if (x.startsWith('<w:tbl>')) {
      const rows = [...x.matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)].map((r) => [...r[0].matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].map((c) => [...c[0].matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map((p) => runsOf(p[0]).map((r) => r.text).join('')).filter(Boolean).join('\n')));
      if (rows.length) blocks.push({ t: 'table', rows });
      continue;
    }
    const runs = runsOf(x);
    const style = /<w:pStyle w:val="([^"]+)"/.exec(x)?.[1] ?? '';
    const h = /^heading\s*(\d)/i.exec(style)?.[1];
    const level = h ? Math.min(3, Number(h)) : /^title$/i.test(style) ? 1 : /^subtitle$/i.test(style) ? 2 : 0;
    if (!runs.length) { if (blocks.length && blocks[blocks.length - 1].t !== 'gap') blocks.push({ t: 'gap' }); continue; }
    const list = /<w:numPr>/.test(x) || /list/i.test(style);
    const lvl = Number(/<w:ilvl w:val="(\d)"/.exec(x)?.[1] ?? 0);
    const jc = /<w:jc w:val="(center|right|both|left|start|end)"/.exec(x)?.[1] ?? sAlign(style);
    blocks.push({ t: level ? 'h' : 'p', ...(level ? { l: level } : {}), ...(list && !level ? { list: true, lvl } : {}), ...(jc === 'center' || jc === 'right' || jc === 'end' ? { al: jc === 'end' ? 'right' : jc } : {}), ...(style ? { style } : {}), runs });
  }
  while (blocks.length && blocks[blocks.length - 1].t === 'gap') blocks.pop();
  return blocks.length ? { kind: 'docx', blocks } : null;
}

function pptx(buf) {
  const z = unzip(buf, (n) => /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(n));
  const names = Object.keys(z).filter((n) => n.includes('/slides/')).sort((a, b) => num(a) - num(b)).slice(0, MAX_SLIDES);
  if (!names.length) return null;
  const para = (p) => ({ text: dec([...p.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g)].map((t) => t[1]).join('')), lvl: Number(/<a:pPr[^>]*\slvl="(\d)"/.exec(p)?.[1] ?? 0) });
  return { kind: 'pptx', slides: names.map((n) => {
    const xml = z[n]?.toString('utf8') ?? '';
    let title = ''; const lines = [];
    for (const sp of xml.matchAll(/<p:sp>[\s\S]*?<\/p:sp>/g)) {
      const isTitle = /<p:ph[^>]*type="(title|ctrTitle)"/.test(sp[0]);
      const ps = [...sp[0].matchAll(/<a:p[ >][\s\S]*?<\/a:p>/g)].map((p) => para(p[0])).filter((p) => p.text.trim());
      if (isTitle && !title) title = ps.map((p) => p.text).join(' '); else lines.push(...ps);
    }
    const notes = z[`ppt/notesSlides/notesSlide${num(n)}.xml`]?.toString('utf8');
    const nt = notes ? [...notes.matchAll(/<a:p[ >][\s\S]*?<\/a:p>/g)].map((p) => para(p[0]).text.trim()).filter((l) => l && !/^\d+$/.test(l)).join('\n') : '';
    return { title, lines, ...(nt ? { notes: nt } : {}) };
  }) };
}

function xlsx(name, file) {
  const wb = workbook(fs.readFileSync(file));
  if (wb) return { kind: 'xlsx', styles: wb.styles, sheets: wb.sheets };
  // not a workbook this reader understands: the plain text of its sheets
  const x = extract(name, file);
  if (!x?.text) return null;
  const parts = x.text.split(/^--- Sheet: (.*?) ---\s*$/m);
  const sheets = [];
  for (let i = 1; i < parts.length; i += 2) sheets.push({ name: parts[i], csv: (parts[i + 1] ?? '').replace(/^\n+|\n+$/g, '') });
  return sheets.length ? { kind: 'xlsx', styles: [], sheets: sheets.slice(0, 30) } : null;
}

/** { kind: 'docx', blocks } | { kind: 'xlsx', sheets } | { kind: 'pptx', slides } for the viewer, or null. */
export function structure(name, file) {
  try {
    if (/\.xlsx$/i.test(name)) return xlsx(name, file);
    const buf = fs.readFileSync(file);
    if (/\.docx$/i.test(name)) return docx(buf);
    if (/\.pptx$/i.test(name)) return pptx(buf);
  } catch { /* damaged or odd: the text view is the fallback */ }
  return null;
}
