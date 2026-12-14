// What a Word, Excel or PowerPoint file looks like once saved, as short text for the Copilot: it re-reads the file the way the viewer does
// (alignment, bold, headings, sheets, slides), so it can check a change really landed before telling the user it is done.
import { structure } from './office-view.js';

const MAX = 60; // blocks, rows or slides shown
const clip = (t, n = 90) => (t.length > n ? `${t.slice(0, n)}…` : t);

function word(d) {
  const out = [];
  let shown = 0;
  for (const b of d.blocks) {
    if (shown >= MAX) { out.push(`… (${d.blocks.length - shown} more blocks)`); break; }
    if (b.t === 'gap') continue;
    shown++;
    if (b.t === 'table') { out.push(`[table ${b.rows.length} rows] ${clip(b.rows[0]?.join(' | ') ?? '')}`); continue; }
    const text = b.runs.map((r) => r.text).join('').replace(/\s+/g, ' ').trim();
    const tags = [b.t === 'h' ? `heading ${b.l}` : b.list ? 'list' : 'paragraph', b.al ? `aligned ${b.al}` : 'aligned left', b.runs.every((r) => r.b) ? 'bold' : b.runs.some((r) => r.b) ? 'part bold' : '', b.runs.every((r) => r.i) ? 'italic' : ''].filter(Boolean);
    out.push(`${tags.join(', ')}: ${clip(text)}`);
  }
  return out.join('\n');
}

function sheets(d) {
  return d.sheets.slice(0, 10).map((s) => {
    const lines = (s.csv ?? '').split('\n');
    const formulas = (s.rows ?? []).reduce((n, r) => n + r[2].filter((c) => c[4]).length, 0);
    return `Sheet "${s.name}" (${lines.length} rows${formulas ? `, ${formulas} formulas` : ''}):\n  ${lines.slice(0, 8).map((l) => clip(l, 120)).join('\n  ')}`;
  }).join('\n');
}

function slides(d) {
  return d.slides.slice(0, MAX).map((s, i) => `Slide ${i + 1}: ${clip(s.title || '(no title)')}${s.lines.length ? ` — ${s.lines.slice(0, 4).map((l) => clip(l.text, 50)).join('; ')}` : ''}`).join('\n');
}

/** A short text description of the saved file, or '' when it is not a Word/Excel/PowerPoint file this can read. */
export function describe(name, file) {
  const d = structure(name, file);
  if (!d) return '';
  return d.kind === 'docx' ? word(d) : d.kind === 'xlsx' ? sheets(d) : slides(d);
}

/** For a quick check after an edit: which of the texts are now in the file (they should be) and which old texts are gone. */
export function contains(name, file, texts) {
  const d = structure(name, file);
  if (!d) return null;
  const all = JSON.stringify(d.kind === 'docx' ? d.blocks.map((b) => b.runs?.map((r) => r.text).join('') ?? b.rows) : d.kind === 'xlsx' ? d.sheets.map((x) => x.csv) : d.slides);
  return texts.map((t) => ({ text: t, found: all.includes(JSON.stringify(t).slice(1, -1)) }));
}
