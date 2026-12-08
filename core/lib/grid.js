// Reading a spreadsheet the agent cannot see (Google Sheets draws its cells on a canvas): CSV text -> cells with A1 addresses.
// Plain module, no Electron.

/** Parse CSV (quotes, doubled quotes, CRLF, newlines inside quotes) into rows of strings. */
export function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export const colName = (n) => { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const colIndex = (s) => [...s.toUpperCase()].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/** "H3:M10" or "B2" -> { c1, r1, c2, r2 } (zero-based), or null for no range. */
export function parseRange(spec) {
  if (!spec) return null;
  const m = /^\s*([A-Za-z]{1,3})(\d+)(?::([A-Za-z]{1,3})(\d+))?\s*$/.exec(spec);
  if (!m) throw new Error(`Bad range "${spec}". Use A1 style, like H3:M10.`);
  const c1 = colIndex(m[1]), r1 = +m[2] - 1, c2 = m[3] ? colIndex(m[3]) : c1, r2 = m[4] ? +m[4] - 1 : r1;
  return { c1: Math.min(c1, c2), r1: Math.min(r1, r2), c2: Math.max(c1, c2), r2: Math.max(r1, r2) };
}

/** Non-empty cells as "H3: Sunday" lines, row by row, limited to a range and a maximum number of cells. */
export function describeGrid(rows, range, max = 600) {
  const r = range || { c1: 0, r1: 0, c2: Infinity, r2: Infinity };
  const lines = []; let n = 0, cut = false;
  for (let y = r.r1; y < rows.length && y <= r.r2; y++) {
    const cells = [];
    for (let x = r.c1; x < rows[y].length && x <= r.c2; x++) {
      if (rows[y][x] === '') continue;
      if (++n > max) { cut = true; break; }
      cells.push(`${colName(x)}${y + 1}: ${JSON.stringify(rows[y][x])}`);
    }
    if (cells.length) lines.push(cells.join('  '));
    if (cut) break;
  }
  const width = Math.max(0, ...rows.map((x) => x.length));
  return `${rows.length} rows x ${width} columns (A1:${colName(Math.max(width - 1, 0))}${rows.length}). Non-empty cells${range ? ' in the range' : ''}:\n` + (lines.join('\n') || '(none)') + (cut ? `\n... stopped after ${max} cells; ask for a smaller range.` : '');
}

/** The spreadsheet id and tab (gid) from a Google Sheets address, or null. */
export function sheetFromUrl(url) {
  const m = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)/.exec(url || '');
  if (!m) return null;
  const g = /[#&?]gid=(\d+)/.exec(url);
  return { id: m[1], gid: g ? g[1] : '0' };
}
