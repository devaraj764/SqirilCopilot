// Conversions that keep the look of a file: its styles, colours, fonts, tables and layout. Two programs already on the computer do the
// drawing, the same ones a person would use:
//   Chrome (or Chromium, Edge)  draws a web page exactly as a browser does, and prints it to PDF        -> web page or Markdown to PDF
//   LibreOffice                 opens and saves Word, Excel, PowerPoint and OpenDocument files faithfully -> Office files to PDF, Word,
//                                                                                                           web page; web page to Word
// Each runs once per conversion with its own throwaway profile in a temp folder, so the person's own Chrome or LibreOffice (open or not)
// is never touched, and is stopped after a time limit. When neither is installed, convert.js falls back to its text-only conversion and
// says so.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LIMIT_MS = 90_000;
const exists = (p) => { try { return !!p && fs.statSync(p).isFile(); } catch { return false; } };
const onPath = (names) => {
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : [''];
  for (const n of names) for (const d of dirs) for (const e of exts) { const p = path.join(d, n + e); if (exists(p)) return p; }
  return '';
};
const first = (list) => list.find(exists) || '';
const pf = (...p) => [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean).map((b) => path.join(b, ...p));

/** Chrome, Chromium or Edge on this computer ('' when none). SQIRIL_CHROME names another. */
export function findChrome() {
  if (exists(process.env.SQIRIL_CHROME)) return process.env.SQIRIL_CHROME;
  if (process.platform === 'darwin') return first(['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', path.join(os.homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome')]);
  if (process.platform === 'win32') return first([...pf('Google', 'Chrome', 'Application', 'chrome.exe'), ...pf('Microsoft', 'Edge', 'Application', 'msedge.exe'), ...pf('Chromium', 'Application', 'chrome.exe')]);
  return onPath(['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable']);
}

/** LibreOffice's soffice on this computer ('' when none). SQIRIL_SOFFICE names another. */
export function findOffice() {
  if (exists(process.env.SQIRIL_SOFFICE)) return process.env.SQIRIL_SOFFICE;
  if (process.platform === 'darwin') return first(['/Applications/LibreOffice.app/Contents/MacOS/soffice']);
  if (process.platform === 'win32') return first(pf('LibreOffice', 'program', 'soffice.exe'));
  return onPath(['soffice', 'libreoffice']);
}

const run = (cmd, args, ms = LIMIT_MS) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout: ms, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, _out, stderr) => (err ? reject(new Error(String(stderr || err.message).trim().split('\n').pop() || 'failed')) : resolve()));
});
/** A temp folder for one conversion, removed afterwards whatever happens. */
async function inTemp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-render-'));
  try { return await fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const fileUrl = (p) => `file://${process.platform === 'win32' ? '/' : ''}${p.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/').replace(/^\/([A-Za-z])%3A/, '/$1:')}`;

// Backgrounds and colours are printed as shown (a browser leaves them out of print by default), and a page that sets no print margins gets
// small ones, so a coloured header is not cut by the paper edge.
const PRINT_CSS = '<style data-sqiril-print>*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}@page{margin:12mm}</style>';
const withPrintCss = (html) => (/<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (h) => h + PRINT_CSS) : /<html[^>]*>/i.test(html) ? html.replace(/<html[^>]*>/i, (h) => `${h}<head>${PRINT_CSS}</head>`) : `<!doctype html><html><head><meta charset="utf-8">${PRINT_CSS}</head><body>${html}</body></html>`);

/**
 * A web page printed to PDF by Chrome, as it looks on screen: its CSS, fonts, colours, backgrounds and layout. `baseDir` is where its
 * relative pictures and stylesheets are found (the folder the page came from). Returns the PDF bytes; throws when Chrome is missing or fails.
 */
export async function htmlToPdf(html, { baseDir = '' } = {}) {
  const chrome = findChrome();
  if (!chrome) throw new Error('Chrome is not installed');
  return inTemp(async (dir) => {
    // The page is written to the temp folder; a <base> pointing at the folder it came from lets its own pictures and stylesheets load.
    const page = path.join(dir, 'page.html'), out = path.join(dir, 'out.pdf');
    let doc = withPrintCss(String(html));
    if (baseDir && fs.existsSync(baseDir) && !/<base\s/i.test(doc)) doc = doc.replace(/<head[^>]*>/i, (h) => `${h}<base href="${fileUrl(path.resolve(baseDir) + path.sep).replace(/"/g, '%22')}">`);
    fs.writeFileSync(page, doc);
    await run(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--hide-scrollbars',
      `--user-data-dir=${path.join(dir, 'profile')}`, '--no-pdf-header-footer', '--run-all-compositor-stages-before-draw', '--virtual-time-budget=8000',
      '--allow-file-access-from-files', `--print-to-pdf=${out}`, fileUrl(page)]);
    if (!exists(out) || fs.statSync(out).size < 200) throw new Error('Chrome made no PDF');
    return fs.readFileSync(out);
  });
}

// What LibreOffice is told to write for each target. Web pages are opened in Writer (not its web editor) so they can be saved as Word or PDF.
const FILTERS = { pdf: 'pdf', docx: 'docx:MS Word 2007 XML', odt: 'odt', html: 'html', xlsx: 'xlsx:Calc MS Excel 2007 XML', ods: 'ods', pptx: 'pptx:Impress MS PowerPoint 2007 XML', odp: 'odp', csv: 'csv' };
export const OFFICE_SOURCES = /\.(docx?|xlsx?|xlsm|pptx?|odt|ods|odp|rtf|html?)$/i;

/**
 * A file converted by LibreOffice with its formatting: Word, Excel, PowerPoint or OpenDocument to PDF, Word, web page and the like, or a
 * web page to Word. Returns the new file's bytes; throws when LibreOffice is missing, cannot make that kind of file, or fails.
 */
export async function officeConvert(name, buf, to) {
  const soffice = findOffice();
  if (!soffice) throw new Error('LibreOffice is not installed');
  const filter = FILTERS[to];
  if (!filter) throw new Error(`LibreOffice cannot make .${to} files here`);
  return inTemp(async (dir) => {
    const ext = (/\.([^.]+)$/.exec(name)?.[1] || 'bin').toLowerCase();
    const src = path.join(dir, `in.${ext}`);
    fs.writeFileSync(src, buf);
    const html = /^html?$/.test(ext);
    await run(soffice, ['--headless', '--norestore', '--nologo', '--nodefault', '--nolockcheck', `-env:UserInstallation=${fileUrl(path.join(dir, 'profile'))}`,
      ...(html && to !== 'html' ? ['--infilter=HTML (StarWriter)'] : []), '--convert-to', filter, '--outdir', path.join(dir, 'out'), src]);
    const made = path.join(dir, 'out', `in.${to}`);
    if (!exists(made) || fs.statSync(made).size === 0) throw new Error(`LibreOffice made no .${to} file`);
    return fs.readFileSync(made);
  });
}

/** What can draw files on this computer, for the Copilot to say plainly what it can keep. */
export const engines = () => ({ chrome: !!findChrome(), office: !!findOffice() });
