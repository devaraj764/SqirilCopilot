import fs from 'node:fs';
import path from 'node:path';
import { serveApp } from '../_shared/serve.js';
import { resolveInside } from '../_shared/folders.js';
import { extract } from '../../../../packages/core/lib/brain/extract.js';
import { edit, makeDocx } from '../../../../packages/core/lib/brain/office.js';

const isDocx = (p) => /\.docx$/i.test(p);
const pathProp = { type: 'string', description: 'The full path of the .docx file.' };

await serveApp({
  name: 'docx-manager', version: '1.0.0',
  tools: [
    {
      name: 'docx_read', readOnly: true,
      description: 'Read the text of a Word (.docx) file inside an allowed folder. Returns the text, paragraphs separated by blank lines, up to a size limit.',
      inputSchema: { type: 'object', properties: { path: pathProp }, required: ['path'] },
      run: ({ path: p }) => {
        const f = resolveInside(p);
        if (!isDocx(f)) throw new Error('This is for .docx files.');
        const r = extract(path.basename(f), f);
        if (!r) throw new Error('This file could not be read.');
        return r.note ? r.note : `${r.text}${r.truncated ? '\n[cut: the file is longer than this tool returns]' : ''}`;
      },
    },
    {
      name: 'docx_create',
      description: 'Make a new Word file from simple markdown ("# heading", "- bullet", "1. number", **bold**, *italic*, a blank line between paragraphs). It refuses to replace a file that already exists.',
      inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Where to save it: a full path ending in .docx, inside an allowed folder.' }, text: { type: 'string', description: 'The content, as markdown.' } }, required: ['path', 'text'] },
      run: ({ path: p, text }) => {
        const f = resolveInside(p, { mustExist: false });
        if (!isDocx(f)) throw new Error('The name must end in .docx.');
        if (fs.existsSync(f)) throw new Error(`${f} already exists. Pick another name, or use docx_replace_text to change it.`);
        if (typeof text !== 'string' || !text.trim()) throw new Error('Give the text to put in the file.');
        fs.writeFileSync(f, makeDocx(text));
        return `Made ${f}.`;
      },
    },
    {
      name: 'docx_replace_text', destructive: true,
      description: 'Replace text inside a Word file. changes is a list of { find, replace }; each applies to every paragraph that contains the text, even when Word split it into several runs. The result is saved as a copy named "<name> (edited).docx" next to the original, unless overwrite is true.',
      inputSchema: {
        type: 'object',
        properties: { path: pathProp, changes: { type: 'array', items: { type: 'object', properties: { find: { type: 'string' }, replace: { type: 'string' } }, required: ['find', 'replace'] } }, overwrite: { type: 'boolean', description: 'Change the original file instead of making a copy.' } },
        required: ['path', 'changes'],
      },
      run: ({ path: p, changes, overwrite }) => {
        const f = resolveInside(p);
        if (!isDocx(f)) throw new Error('This is for .docx files.');
        const r = edit(path.basename(f), fs.readFileSync(f), changes);
        if (!r.buf) return `Nothing was changed: could not find ${r.missing.map((m) => JSON.stringify(m)).join(', ') || 'that text'}.`;
        const out = overwrite === true ? f : f.replace(/\.docx$/i, ' (edited).docx');
        if (out !== f && fs.existsSync(out)) throw new Error(`${out} already exists. Rename or remove it first, or use overwrite.`);
        fs.writeFileSync(out, r.buf);
        return `Saved ${out}. Changed ${r.done.length} of ${changes.length} ${changes.length === 1 ? 'change' : 'changes'}${r.missing?.length ? `; did not find ${r.missing.map((m) => JSON.stringify(m)).join(', ')}` : ''}.`;
      },
    },
  ],
});
