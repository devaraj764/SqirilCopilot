// The tools that make, change and show the user's files: write_file, edit_file, edit_mode, document_tools, check_file, show_file.
// Kept apart from tools.js (the browser tools) so each stays readable. tools.js lists FILE_TOOLS and sends their calls to runFileTool.
import * as myfiles from '../brain/myfiles.js';
import * as madefiles from '../brain/madefiles.js';
import * as doctools from '../brain/doctools.js';
import * as inspect from '../brain/inspect.js';
import * as converter from '../brain/convert.js';
import * as facts from '../brain/facts.js';
import * as prose from '../brain/prose-facts.js';
import * as settings from '../base/settings.js';
import { choose } from './route.js';
import fs from 'node:fs';
import path from 'node:path';

export const FILE_TOOLS = [
  { name: 'write_file', description: "Write a whole file from text and show it in the chat as a card: a report or resume (.docx, from markdown: # headings, - bullets, **bold**), a spreadsheet (.xlsx, from CSV; several sheets with a '--- Sheet: Name ---' line before each), or a text file (.md, .txt, .csv, .json, .html). To CHANGE a file that already exists in this chat (one you made earlier, or one the user attached or keeps in My files), pass its path as replaces: the file is rewritten in place with the same name, never as a -v2 copy. Make a separate new file only when the user asks for one. For small text swaps in a document use edit_file. PDF and PowerPoint files cannot be made: write a .docx.", input_schema: { type: 'object', properties: { filename: { type: 'string', description: 'With its extension, e.g. resume-updated.docx. With replaces, the same type as that file.' }, content: { type: 'string', description: 'The full text of the file' }, replaces: { type: 'string', description: 'Full path of the existing file to rewrite (from the conversation or list_my_files). Leave out only for a brand-new file.' } }, required: ['filename', 'content'] } },
  { name: 'edit_file', description: "Change text inside an existing file (an attached or My files document: .docx, .xlsx, .pptx or a text file) and save the result. For a file the user added (attached or in My files) it asks the user ONCE per task whether to edit the original or make a new copy, and does what they chose; a file you made yourself is changed in place. The result is shown in the chat as a card. Give the path of the file (from the message or list_my_files) and changes: a list of { find, replace }, where find is text exactly as it appears in the file (read the file first). It only swaps text: it cannot center, bold or restyle anything (use document_tools for that). Formatting, pictures and formulas stay as they are. A PDF cannot be edited: read it, then write_file a .docx.", input_schema: { type: 'object', properties: { path: { type: 'string', description: 'Full path of the file' }, changes: { type: 'array', items: { type: 'object', properties: { find: { type: 'string' }, replace: { type: 'string' } }, required: ['find', 'replace'] } } }, required: ['path', 'changes'] } },
  { name: 'edit_mode', description: "Call this before a script changes a file the user added (an attached or My files document): it asks the user ONCE per task whether to edit the original or make a new copy, then tells you where to write the result. edit_file does this by itself; use edit_mode only with document_tools scripts.", input_schema: { type: 'object', properties: { path: { type: 'string', description: 'Full path of the file you will change' } }, required: ['path'] } },
  { name: 'document_tools', description: "Get the tools for real edits of PDF, Word, Excel and PowerPoint files: a private Python with python-docx, openpyxl, python-pptx and PyMuPDF, kept in Sqiril's own folder. Call it when edit_file and write_file are not enough: editing text inside a PDF itself, changes that need formatting, tables, formulas, charts or new slides. If the tools are not set up it ASKS THE USER first (and says plainly what it will download) and sets them up only if they agree; if Python is missing or too old it tells you what the user must install. It returns the Python program to run scripts with (use run_command with it, and write every result into the folder named in <made_files_folder>), and you finish with show_file.", input_schema: { type: 'object', properties: {} } },
  { name: 'convert_file', description: "Turn a Word (.docx), web page (.html), Markdown or text file into another format: docx (Word, editable), pdf, md (Markdown), txt (plain text) or html (web page); with LibreOffice installed, Excel, PowerPoint, OpenDocument and older Office files too (to pdf or html). It keeps the look: a web page or Markdown becomes a PDF drawn by Chrome exactly as it looks (CSS, colours, fonts, layout), and Office files are converted by LibreOffice with their formatting; it says when only the text could be kept. Always use it for these conversions, never run_command. Saved as a NEW file in Sqiril's folder and shown as a card; the original is never changed. Use it when the user asks to convert, export or download a file as another type. A PDF cannot be converted: read its text and write_file a .docx or .md instead. Give the full path.", input_schema: { type: 'object', properties: { path: { type: 'string', description: 'Full path of the file to convert (an attached file, a My files file, or a file you made).' }, to: { type: 'string', enum: ['docx', 'pdf', 'md', 'txt', 'html'], description: 'The format to make.' } }, required: ['path', 'to'] } },
  { name: 'check_file', description: "Read a Word, Excel or PowerPoint file back the way the viewer shows it: each paragraph with its heading level, alignment (left/center/right) and bold, the first rows of each sheet with the formula count, or each slide's title and text. Use it after any change to confirm the change is really in the saved file (a centered name says 'aligned center'). edit_file and show_file already attach a short check; call this when you need more, or to look before you change something.", input_schema: { type: 'object', properties: { path: { type: 'string', description: 'Full path of the file' } }, required: ['path'] } },
  { name: 'read_file_facts', description: "Learn who and what a file is about and keep it in the user's memory: the people, organizations, places, projects and events in it, and how they relate, each fact with the sentence or line it came from. Structured files (a calendar .ics, contacts .vcf, a chat export, a spreadsheet) are read by a small program on this computer with no AI call. Documents and notes (.docx, .pdf, .pptx, .md, .txt, .html) are read by the model the user chose for background work, so the text goes to that model: the user is asked first, once per file. It never changes the file. Use it when the user asks you to remember, learn from or add a file to their memory. It is not for reading a document aloud (use check_file) and not for code. The file is one the user added: an attachment or in My files.", input_schema: { type: 'object', properties: { path: { type: 'string', description: 'The file: its name or full path, as in list_my_files or an attachment' } }, required: ['path'] } },
  { name: 'show_file', description: "Show a file your script wrote as a card in the chat, so the user can open it. The file must be inside the folder named in <made_files_folder>. Call it after every script that makes or changes a document, then tell the user it is a new copy.", input_schema: { type: 'object', properties: { path: { type: 'string', description: 'Full path of the file in that folder' }, replaces: { type: 'string', description: 'Only after edit_mode said so: the full path of the original this result replaces' } }, required: ['path'] } },
];

// Whether the Copilot may change a file the user added (an "original") or must make a copy: asked once per task, then remembered for it.
let editChoice = null;
// A short read-back of a saved Word/Excel/PowerPoint file, added to what edit_file and show_file say, so the Copilot sees what the file
// really holds (alignment, bold, text) and can fix it before telling the user it is done. `expect` are texts that must now be in the file.
function checkOf(f, expect = []) {
  try {
    const file = f?.path;
    if (!file || !/\.(docx|xlsx|pptx)$/i.test(f.name)) return '';
    const missing = inspect.contains(f.name, file, expect)?.filter((x) => !x.found).map((x) => JSON.stringify(x.text.slice(0, 50))) ?? [];
    const seen = inspect.describe(f.name, file);
    return `${missing.length ? ` WARNING: not found in the saved file: ${missing.join(', ')}.` : ''}${seen ? ` Read back from the saved file (check it matches what the user asked, fix it if not, before you say it is done):\n${seen.split('\n').slice(0, 25).join('\n')}\n` : ''}`;
  } catch { return ''; }
}
async function editMode(confirm, o, name) {
  if (o.kind === 'made') return 'original'; // a file the Copilot made itself: just change it, no new copy each time
  if (o.kind !== 'my' && o.kind !== 'chat') return 'copy'; // somewhere else on the computer: never written to
  if (editChoice) return editChoice;
  const a = await confirm(`Do you want me to edit the original ${name}, or make a new copy? I will use your answer for every file in this task. The first version of an edited original is kept, so it can be restored.`, { question: true, options: ['Edit the original', 'Make a new copy'] });
  if (!a) return 'copy'; // no answer: the safe choice, and ask again next time
  return (editChoice = /original/i.test(String(a)) ? 'original' : 'copy');
}
/** Forget what the user chose for this task (edit the original, or make a copy), so the next task asks again. */
export const resetFiles = () => { editChoice = null; };

export const FILE_TOOL_NAMES = new Set(FILE_TOOLS.map((t) => t.name));

/** Runs one of the file tools; returns the text for the model. */
export async function runFileTool(name, i, { confirm, emit }) {
  switch (name) {
  case 'document_tools': {
    let st = doctools.status();
    if (st.ready) return doctools.describe(st);
    if (st.problem) return `Document tools cannot be set up yet: ${st.problem} ${st.fix} Tell the user plainly what to install; until then use edit_file / write_file for what they can do, and say what cannot be done.`;
    const ok = await confirm(`To edit PDF, Word, Excel and PowerPoint files properly I need to set up "Document tools": a private Python environment inside Sqiril's own folder with python-docx, openpyxl, python-pptx and PyMuPDF (about 110 MB, downloaded from pypi.org). Nothing outside Sqiril's folder is changed, and your Python ${st.system} is only used to make it. Set it up now?`);
    if (!ok) return 'denied: the user did not want Document tools set up. Do the part that edit_file and write_file can do, say what could not be done and why, and do not ask again in this task.';
    emit?.('status', 'Setting up Document tools');
    const r = await doctools.install({ onStep: (t) => emit?.('status', t) });
    if (!r.ok) return `Setting up Document tools failed: ${r.error} Tell the user; do not retry.`;
    return doctools.describe({ ready: true, python: r.python, libs: r.libs });
  }
  case 'convert_file': {
    const src = myfiles.findPath(i.path);
    if (src.error) throw new Error(src.error);
    if (!converter.canConvert(src.name)) throw new Error('Only Word, Markdown, text and web page files can be converted here (and Excel, PowerPoint, OpenDocument and older Office files when LibreOffice is installed). For a PDF, read its text and write a new .docx or .md file.');
    const r = await converter.convert(src.name, fs.readFileSync(src.path), String(i.to), { baseDir: path.dirname(src.path) });
    const f = madefiles.make(r);
    emit?.('file', JSON.stringify(f));
    return `Converted "${src.name}" to "${f.name}": a new file in Sqiril's folder, shown in the chat as a card. The original is unchanged. ${converter.keptText(r)} Tell the user plainly what was kept.`;
  }
  case 'check_file': {
    const src = myfiles.findPath(i.path);
    if (src.error) throw new Error(src.error);
    const seen = inspect.describe(src.name, src.path);
    return seen ? `As saved in "${src.name}":\n${seen}` : `"${src.name}" is not a Word, Excel or PowerPoint file this can read back.`;
  }
  case 'read_file_facts': {
    const src = myfiles.findPath(i.path);
    if (src.error) throw new Error(src.error);
    let r;
    if (prose.isProse(src.name)) {
      const cfg = settings.load(), route = choose(cfg, 'background');
      const via = route.provider === 'api' ? `${cfg.apiConnections.find((c) => c.url === route.api?.apiUrl)?.name || 'your Model API'} (${route.model || 'its default model'})` : `${route.provider}${route.model ? ` (${route.model})` : ''}`;
      const ok = await confirm(`To learn from "${src.name}" I will send its text (the first ${prose.MAX_CHARS.toLocaleString('en')} characters at most) to your background model: ${via}. Nothing else is sent, and the facts it finds are kept on this computer, each with the sentence it came from. Do you want that?`);
      if (!ok) return 'denied: the user did not want this file read by a model. Do not ask again for this file; say what you could do without it (read it with check_file and answer from it).';
      r = await prose.readProse(src.path);
    } else {
      if (!facts.readerPath()) return 'The reader program that learns from calendars, contacts, chats and spreadsheets is not installed. Tell the user they can install it on the Memory page, under "Facts from your files".';
      r = await facts.readFile(src.path);
    }
    if (r.unchanged) return `"${src.name}" was read before and has not changed, so its facts are already in the user's memory.`;
    return `Read "${src.name}": ${r.entities} people, places or things and ${r.relations} facts are now in the user's memory, each with where it came from (${r.skipped} items were left out: chat messages, code, or anything the file does not show).${r.truncated ? ' Only the first part of the file was read.' : ''}${r.held ? ` ${r.held} facts the model proposed were dropped because their sentence is not in the file.` : ''} The user can see and remove them on the Brain page. Tell them plainly what was added.`;
  }
  case 'show_file': {
    if (i.replaces) {
      const o = madefiles.origin(i.replaces);
      if (o.kind !== 'my' && o.kind !== 'chat') throw new Error('replaces must be a file the user added (My files or a chat attachment). Call edit_mode first.');
      if (editChoice !== 'original') throw new Error('The user has not chosen to edit originals. Call edit_mode first, and only use replaces when it says to.');
      const f = madefiles.replaceOriginal(i.path, i.replaces);
      emit?.('file', JSON.stringify(f));
      return `Put the result over the original "${f.name}" as the user chose (the first version is kept) and showed it in the chat as a card.${checkOf(f)}`;
    }
    const f = madefiles.adopt(i.path);
    emit?.('file', JSON.stringify(f));
    return `Showed "${f.name}" in the chat as a card the user can open.${checkOf(f)}`;
  }
  case 'write_file': {
    if (i.replaces) {
      const src = myfiles.findPath(i.replaces);
      if (src.error) throw new Error(src.error);
      const ext = (n) => (/\.([^.]+)$/.exec(String(n || ''))?.[1] || '').toLowerCase();
      if (ext(i.filename) && ext(i.filename) !== ext(src.name)) throw new Error(`replaces is a .${ext(src.name)} file; write it as .${ext(src.name)} too, or leave replaces out to make a new ${ext(i.filename)} file.`);
      const o = madefiles.origin(src.path);
      const mode = await editMode(confirm, o, src.name);
      if (mode === 'original') {
        const f = madefiles.overwrite(o, madefiles.bytesFor(src.name, i.content));
        emit?.('file', JSON.stringify(f));
        return `Rewrote "${f.name}" in place${o.kind === 'made' ? '' : ' as the user chose (the first version is kept and can be restored from the viewer)'} and showed it in the chat as a card. No new file was made.${checkOf(f)}`;
      }
      const prior = madefiles.copyOf(src.path); // the copy made for this file earlier in the task is updated, not copied again
      if (prior) {
        const f = madefiles.overwrite(madefiles.origin(prior), madefiles.bytesFor(src.name, i.content));
        emit?.('file', JSON.stringify(f));
        return `Updated your copy "${f.name}" (the user's original is unchanged) and showed it in the chat as a card.${checkOf(f)}`;
      }
    }
    const f = madefiles.make({ filename: i.filename, content: i.content });
    if (i.replaces) { try { madefiles.rememberCopy(myfiles.findPath(i.replaces).path, f.path); } catch { /* the copy is still made */ } }
    emit?.('file', JSON.stringify(f));
    if (i.replaces) return `Made a copy "${f.name}" with the changes (the user's original "${i.replaces}" is unchanged, as they chose) and showed it in the chat as a card. Later changes to it update this copy.${checkOf(f)}`;
    return `Saved "${f.name}" in Sqiril's folder and showed it in the chat as a card the user can open. Tell the user it is a new file; nothing else was changed. To change it later, write_file with replaces = ${JSON.stringify(f.path)}.`;
  }
  case 'edit_file': {
    const src = myfiles.findPath(i.path);
    if (src.error) throw new Error(src.error);
    const o = madefiles.origin(src.path);
    const mode = await editMode(confirm, o, src.name);
    const r = madefiles.edit({ path: i.path, changes: i.changes, mode });
    emit?.('file', JSON.stringify(r.file));
    const seen = checkOf(r.file, i.changes.filter((c) => r.done.includes(c.find) && c.replace).map((c) => c.replace));
    const total = `Changed: ${r.done.length} of ${r.done.length + r.missing.length} edits.${r.missing.length ? ` Not found: ${r.missing.map((m) => JSON.stringify(m.slice(0, 60))).join(', ')}.` : ''}${seen}`;
    return mode === 'original'
      ? `${o.kind === 'made' ? `Changed "${r.file.name}" (a file you made) in place.` : `Edited the original "${r.file.name}" as the user chose; the first version is kept and can be restored from the viewer.`} It is shown in the chat as a card. ${total}`
      : `Made a new copy "${r.file.name}" in Sqiril's folder (the original is unchanged) and showed it in the chat as a card. ${total}`;
  }
  case 'edit_mode': {
    const src = myfiles.findPath(i.path);
    if (src.error) throw new Error(src.error);
    const o = madefiles.origin(src.path);
    const mode = await editMode(confirm, o, src.name);
    return mode === 'original'
      ? (o.kind === 'made' ? `"${src.name}" is a file you made: change it in place (your script may write the result over that same path), then call show_file.` : `The user chose to edit the original. Write your script's result into the made-files folder, then call show_file with replaces = ${JSON.stringify(src.path)}: that puts it over the original and keeps the first version.`)
      : (madefiles.copyOf(src.path)
        ? `You already made a copy of this file for the user: ${madefiles.copyOf(src.path)}. Change that copy (your script may write the result over that same path) and call show_file. Do not make another copy.`
        : `The user wants a new copy (or this file cannot be changed in place). Write the result as a new file in the made-files folder, then call show_file.`);
  }
    default: throw new Error(`Unknown file tool ${name}`);
  }
}
