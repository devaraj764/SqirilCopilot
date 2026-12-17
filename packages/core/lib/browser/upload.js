// Attach a local file to a page's file input (a resume on a job form, an attachment in Gmail) through the browser's debugger.
// Works with a plain <input type=file> (also a hidden one, which is how most sites do it), with an "Attach" button (Sqiril
// clicks it, catches the file chooser the page opens, so no system dialog appears, and fills it), or with no element at all:
// then the page's own file field that fits the file is found, preferring one in an open dialog such as a compose window.
// Fields inside frames (embedded job application forms) work too: cross-site frames get their own debugger session.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { app } from '../base/app-shim.js';
import { clickAt } from './input.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MARK = 'data-sqiril-file';

const MIME = { pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain', rtf: 'application/rtf', odt: 'application/vnd.oasis.opendocument.text', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', csv: 'text/csv', zip: 'application/zip' };
// Files Sqiril keeps for a chat are stored as "<uuid>-<name>" so two files of one name never clash. The website must see only "<name>": it shows it, and it may keep it.
const UUID_PREFIX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i;
export const siteName = (p) => path.basename(String(p)).replace(UUID_PREFIX, '');
const DAY = 24 * 3600 * 1000;

/**
 * The path to give the browser: the file itself when its name is already the real one, otherwise a copy under that real name in a private folder of ours.
 * The copy is not deleted at once: the browser reads the file when the page sends it (later, when the user presses Send), so it must stay. Copies older than a day are swept.
 */
export function pathForSite(filePath) {
  const clean = siteName(filePath);
  if (clean === path.basename(filePath)) return filePath;
  const root = path.join(app.getPath('userData'), 'upload-copies');
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  try { for (const d of fs.readdirSync(root)) { const full = path.join(root, d); if (Date.now() - fs.statSync(full).mtimeMs > DAY) fs.rmSync(full, { recursive: true, force: true }); } } catch { /* a sweep that fails is tried again next time */ }
  const dir = path.join(root, crypto.randomUUID());
  fs.mkdirSync(dir, { mode: 0o700 });
  const copy = path.join(dir, clean);
  fs.copyFileSync(filePath, copy); fs.chmodSync(copy, 0o600);
  return copy;
}

/** Whether a file field's accept="..." takes this file (no accept takes anything). */
export function accepts(accept, file) {
  const list = String(accept || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!list.length) return true;
  const ext = path.extname(String(file)).slice(1).toLowerCase(), mime = MIME[ext] || '';
  return list.some((a) => a === '*/*' || a === '.' + ext || (mime && (a === mime || (a.endsWith('/*') && mime.startsWith(a.slice(0, -1))))));
}

/** Pick the file field to use from what each frame reported: it must take the file; one in an open dialog wins, then a field the page shows, then the last one (the newest form). */
export function chooseField(fields, file) {
  const ok = fields.filter((f) => accepts(f.accept, file));
  if (!ok.length) return null;
  const score = (f) => (f.inDialog ? 4 : 0) + (f.visible ? 2 : 0) + (f.accept ? 1 : 0); // a field that names its types was made for documents or images on purpose
  return ok.reduce((best, f) => (score(f) >= score(best) ? f : best));
}

/** Mark the file input for this element: itself, one inside it, or the one its label points to. 'input', 'button' or null (no such element). */
const MARK_SCRIPT = (id) => `(() => {
  document.querySelectorAll('[${MARK}]').forEach((e) => e.removeAttribute('${MARK}'));
  const el = document.querySelector('[data-sqiril-id="${Number(id)}"]');
  if (!el) return null;
  const inp = el.matches('input[type=file]') ? el : (el.querySelector && el.querySelector('input[type=file]')) || (el.control && el.control.type === 'file' ? el.control : null);
  if (inp) { inp.setAttribute('${MARK}', '1'); return 'input'; }
  return 'button';
})()`;
const CENTER = (id) => `(() => { const el = document.querySelector('[data-sqiril-id="${Number(id)}"]'); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const b = el.getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }; })()`;
// Every file field in a frame, with what is needed to choose one. Each gets a number so the chosen one can be marked after.
const LIST_FIELDS = `(() => {
  document.querySelectorAll('[${MARK}]').forEach((e) => e.removeAttribute('${MARK}'));
  const dialogs = [...document.querySelectorAll('[role=dialog],[role=alertdialog],[aria-modal=true],dialog[open]')].filter((d) => { const b = d.getBoundingClientRect(); return b.width > 2 && b.height > 2; });
  return [...document.querySelectorAll('input[type=file]')].map((e, n) => {
    e.setAttribute('data-sqiril-filecand', n);
    const b = e.getBoundingClientRect(), st = getComputedStyle(e);
    return { n, accept: e.accept || '', disabled: e.disabled, inDialog: dialogs.some((d) => d.contains(e)), visible: b.width > 2 && b.height > 2 && st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0' };
  }).filter((f) => !f.disabled);
})()`;
const MARK_FIELD = (n) => `(() => { const e = document.querySelector('[data-sqiril-filecand="${Number(n)}"]'); if (!e) return false; e.setAttribute('${MARK}', '1'); return true; })()`;
const CLEAN = `document.querySelectorAll('[${MARK}],[data-sqiril-filecand]').forEach((e) => { e.removeAttribute('${MARK}'); e.removeAttribute('data-sqiril-filecand'); })`;

/**
 * Attach `filePath` to the page in `wc`. `id` is an element number from the snapshot (a file field or an attach button), or
 * empty to find the page's own file field. `frame` is the frame that element is in (from the snapshot), if not the page itself.
 */
export async function uploadFile(wc, id, filePath0, frame = null) {
  const filePath = pathForSite(filePath0);
  const dbg = wc.debugger;
  const own = !dbg.isAttached();
  if (own) dbg.attach('1.3');
  const sessions = new Map(); // debugger session of each cross-site frame -> its address
  let chooser = null, onChooser = null;
  const onMsg = (_e, method, params, sessionId) => {
    if (method === 'Target.attachedToTarget' && params.targetInfo?.type === 'iframe') sessions.set(params.sessionId, params.targetInfo.url);
    if (method === 'Target.detachedFromTarget') sessions.delete(params.sessionId);
    if (method === 'Page.fileChooserOpened' && !sessionId) { chooser = params; onChooser?.(); }
  };
  dbg.on('message', onMsg);
  const frames = () => { try { return wc.mainFrame.framesInSubtree; } catch { return [wc.mainFrame]; } };
  try {
    const send = (m, p = {}, s) => dbg.sendCommand(m, p, s);
    try { await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }); await sleep(150); } catch { /* frames are then reached only when in the same process */ }

    // Find the marked field in the page or any frame session, and give it the file.
    const setMarked = async () => {
      for (const s of [undefined, ...sessions.keys()]) {
        try {
          await send('DOM.getDocument', { depth: 0 }, s);
          const { searchId, resultCount } = await send('DOM.performSearch', { query: `[${MARK}]`, includeUserAgentShadowDOM: false }, s);
          if (!resultCount) { await send('DOM.discardSearchResults', { searchId }, s).catch(() => {}); continue; }
          const { nodeIds } = await send('DOM.getSearchResults', { searchId, fromIndex: 0, toIndex: 1 }, s);
          await send('DOM.discardSearchResults', { searchId }, s).catch(() => {});
          if (!nodeIds?.[0]) continue;
          await send('DOM.setFileInputFiles', { files: [filePath], nodeId: nodeIds[0] }, s);
          return true;
        } catch { /* try the next frame */ }
      }
      return false;
    };

    // The page's own file field (most sites hide it behind their Attach button): choose across all frames, mark it, fill it.
    const auto = async (prefer = null) => {
      const found = [];
      for (const f of prefer ? [prefer, ...frames().filter((x) => x !== prefer)] : frames()) {
        let l; try { l = await f.executeJavaScript(LIST_FIELDS); } catch { continue; }
        for (const x of l || []) found.push({ ...x, f, inPreferred: f === prefer });
      }
      if (!found.length) return { error: 'This page has no file field. Look for an Attach or Upload button in the snapshot and give its number.' };
      const pick = chooseField(prefer && found.some((x) => x.inPreferred && accepts(x.accept, filePath)) ? found.filter((x) => x.inPreferred) : found, filePath);
      if (!pick) return { error: `The page's file field${found.length > 1 ? 's take' : ' takes'} only ${[...new Set(found.map((x) => x.accept || 'any file'))].join(' / ')}, not a .${path.extname(filePath).slice(1)} file.` };
      if (!(await pick.f.executeJavaScript(MARK_FIELD(pick.n)).catch(() => false))) return { error: 'The file field disappeared. Take a new snapshot.' };
      return (await setMarked()) ? { ok: `Attached the file to the page's file field${pick.inDialog ? ' in the open dialog' : ''}.` } : { error: 'Could not reach the file field. Take a new snapshot and try its Attach button.' };
    };

    if (id == null || id === '') {
      const r = await auto();
      if (r.error) throw new Error(r.error);
      return r.ok;
    }
    const target = frame || wc;
    const kind = await target.executeJavaScript(MARK_SCRIPT(id)).catch(() => null);
    if (kind === null) throw new Error(`No element with id ${id}. Take a new snapshot, or call upload_file without an id to use the page's own file field.`);
    if (kind === 'input') {
      if (await setMarked()) return 'Attached the file to the page.';
      throw new Error('The file field disappeared. Take a new snapshot.');
    }
    // A button in the page itself: click it for real and catch the file chooser it opens.
    if (!frame) {
      await send('Page.enable');
      await send('Page.setInterceptFileChooserDialog', { enabled: true });
      const opened = new Promise((resolve) => { onChooser = resolve; setTimeout(resolve, 5000); });
      const c = await wc.executeJavaScript(CENTER(id));
      if (!c) throw new Error(`No element with id ${id}. Take a new snapshot.`);
      await clickAt(wc, c.x, c.y);
      await opened;
      if (chooser?.backendNodeId) {
        await send('DOM.setFileInputFiles', { files: [filePath], backendNodeId: chooser.backendNodeId });
        await sleep(300);
        return 'Clicked the button and attached the file.';
      }
    }
    // No chooser (or a button inside a frame): use the page's own file field, preferring the button's frame.
    const r = await auto(frame);
    if (r.error) throw new Error(`Element ${id} did not open a file chooser. ${r.error}`);
    return r.ok;
  } finally {
    try { await dbg.sendCommand('Page.setInterceptFileChooserDialog', { enabled: false }); } catch { /* detached */ }
    try { await dbg.sendCommand('Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }); } catch { /* detached */ }
    dbg.removeListener('message', onMsg);
    for (const f of frames()) { try { await f.executeJavaScript(CLEAN); } catch { /* frame gone */ } }
    if (own) { try { dbg.detach(); } catch { /* already detached */ } }
  }
}
