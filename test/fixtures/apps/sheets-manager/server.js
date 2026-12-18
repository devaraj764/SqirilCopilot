import fs from 'node:fs';
import path from 'node:path';
import { serveApp } from '../_shared/serve.js';
import { resolveInside } from '../_shared/folders.js';
import { workbook } from '../../../../packages/core/lib/brain/xlsx-view.js';
import { setCells, makeXlsx } from '../../../../packages/core/lib/brain/office.js';

const isXlsx = (p) => /\.xlsx$/i.test(p);
const pathProp = { type: 'string', description: 'The full path of the .xlsx file.' };
const MAX_CHARS = 20000;

await serveApp({
  name: 'sheets-manager', version: '1.0.0',
  tools: [
    {
      name: 'xlsx_read', readOnly: true,
      description: 'Read an Excel (.xlsx) file inside an allowed folder. Returns each visible sheet as CSV with the values as Excel shows them. Give sheet to read one sheet only.',
      inputSchema: { type: 'object', properties: { path: pathProp, sheet: { type: 'string', description: 'Only this sheet (its name).' } }, required: ['path'] },
      run: ({ path: p, sheet }) => {
        const f = resolveInside(p);
        if (!isXlsx(f)) throw new Error('This is for .xlsx files.');
        const wb = workbook(fs.readFileSync(f));
        if (!wb) throw new Error('This file could not be read as an Excel workbook.');
        const picked = sheet ? wb.sheets.filter((s) => s.name.toLowerCase() === String(sheet).toLowerCase()) : wb.sheets;
        if (!picked.length) throw new Error(`No sheet called ${JSON.stringify(sheet)}. The sheets are: ${wb.sheets.map((s) => s.name).join(', ')}.`);
        let out = picked.map((s) => `--- Sheet: ${s.name} ---\n${s.csv}${s.cut ? '\n[cut: the sheet is larger than this tool reads]' : ''}`).join('\n');
        if (out.length > MAX_CHARS) out = `${out.slice(0, MAX_CHARS)}\n[cut: more than ${MAX_CHARS} characters]`;
        return out;
      },
    },
    {
      name: 'xlsx_create',
      description: 'Make a new Excel file from CSV text. For several sheets put "--- Sheet: Name ---" on a line before each sheet\'s rows. It refuses to replace a file that already exists.',
      inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Where to save it: a full path ending in .xlsx, inside an allowed folder.' }, csv: { type: 'string' } }, required: ['path', 'csv'] },
      run: ({ path: p, csv }) => {
        const f = resolveInside(p, { mustExist: false });
        if (!isXlsx(f)) throw new Error('The name must end in .xlsx.');
        if (fs.existsSync(f)) throw new Error(`${f} already exists. Pick another name, or use xlsx_set_cells to change it.`);
        if (typeof csv !== 'string' || !csv.trim()) throw new Error('Give the rows as CSV text.');
        fs.writeFileSync(f, makeXlsx(csv));
        return `Made ${f}.`;
      },
    },
    {
      name: 'xlsx_set_cells', destructive: true,
      description: 'Change cells in an Excel file. edits is a list of { sheet, ref, value }: sheet is the sheet\'s name, ref like "B2", value what to type (a number becomes a number, a leading = a formula, anything else text). The cells keep their look. The result is saved as a copy named "<name> (edited).xlsx" next to the original, unless overwrite is true.',
      inputSchema: {
        type: 'object',
        properties: { path: pathProp, edits: { type: 'array', items: { type: 'object', properties: { sheet: { type: 'string' }, ref: { type: 'string' }, value: { type: 'string' } }, required: ['sheet', 'ref', 'value'] } }, overwrite: { type: 'boolean' } },
        required: ['path', 'edits'],
      },
      run: ({ path: p, edits, overwrite }) => {
        const f = resolveInside(p);
        if (!isXlsx(f)) throw new Error('This is for .xlsx files.');
        const buf = fs.readFileSync(f);
        const wb = workbook(buf);
        if (!wb) throw new Error('This file could not be read as an Excel workbook.');
        const byName = new Map(wb.sheets.map((s) => [s.name.toLowerCase(), s.file]));
        const unknown = [...new Set((Array.isArray(edits) ? edits : []).map((e) => String(e?.sheet ?? '')).filter((n) => !byName.has(n.toLowerCase())))];
        if (unknown.length) throw new Error(`No sheet called ${unknown.map((n) => JSON.stringify(n)).join(', ')}. The sheets are: ${wb.sheets.map((s) => s.name).join(', ')}.`);
        const r = setCells(buf, edits.map((e) => ({ file: byName.get(String(e.sheet).toLowerCase()), ref: String(e.ref), value: e.value })));
        if (!r.buf) return `Nothing was changed: could not set ${r.missing.join(', ') || 'those cells'}.`;
        const out = overwrite === true ? f : f.replace(/\.xlsx$/i, ' (edited).xlsx');
        if (out !== f && fs.existsSync(out)) throw new Error(`${out} already exists. Rename or remove it first, or use overwrite.`);
        fs.writeFileSync(out, r.buf);
        return `Saved ${out}. Set ${r.done.length} ${r.done.length === 1 ? 'cell' : 'cells'}${r.missing.length ? `; could not set ${r.missing.join(', ')}` : ''}.`;
      },
    },
  ],
});
