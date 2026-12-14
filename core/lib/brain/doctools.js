// "Document tools": a private Python environment inside Sqiril's own folder (<userData>/doc-tools/venv) with the libraries that edit real
// Word, Excel, PowerPoint and PDF files (python-docx, openpyxl, python-pptx, PyMuPDF). Nothing is installed on the system itself. The
// Copilot offers to set it up only when a file task needs it, and the user says yes first (the document_tools tool asks). This file finds a
// suitable Python, checks its version, makes the environment, installs a FIXED list of packages and reports what is wrong in plain words.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { app } from '../base/app-shim.js';

export const MIN_PYTHON = [3, 9];
export const PACKAGES = ['python-docx', 'openpyxl', 'python-pptx', 'pymupdf<2']; // pymupdf 2.x adds an ONNX/NumPy layout stack (hundreds of MB) that editing does not need // never taken from a message or a page
const WIN = process.platform === 'win32';

export const dir = () => path.join(app.getPath('userData'), 'doc-tools');
const venvDir = () => path.join(dir(), 'venv');
export const venvPython = () => path.join(venvDir(), WIN ? 'Scripts' : 'bin', WIN ? 'python.exe' : 'python');

/* The two ways to run a program, replaceable so tests need neither Python nor a network. */
const real = {
  sync: (cmd, args, ms = 15000) => { const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: ms, windowsHide: true }); return { code: r.error ? -1 : r.status, out: `${r.stdout || ''}${r.stderr || ''}`.trim(), missing: r.error?.code === 'ENOENT' }; },
  async: (cmd, args, { ms = 600000, onLine } = {}) => new Promise((resolve) => {
    let out = '', done = false, buf = '';
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const end = (code) => { if (done) return; done = true; clearTimeout(timer); resolve({ code, out: out.slice(-4000).trim() }); };
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } end(-2); }, ms);
    const eat = (d) => { out += d; buf += d; let n; while ((n = buf.search(/\r?\n|\r/)) >= 0) { const line = buf.slice(0, n).trim(); buf = buf.slice(n + 1); if (line && onLine) onLine(line); } };
    child.stdout.on('data', eat); child.stderr.on('data', eat);
    child.on('error', () => end(-1)); child.on('close', (c) => end(c ?? -1));
  }),
};
let exec = real;
/** For tests: replace how programs are run. Call with no argument to put the real one back. */
export const setExec = (x) => { exec = x || real; };

export const parseVersion = (text) => { const m = /Python\s+(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(text)); return m ? [Number(m[1]), Number(m[2]), Number(m[3] || 0)] : null; };
export const atLeast = (v, min = MIN_PYTHON) => !!v && (v[0] > min[0] || (v[0] === min[0] && v[1] >= min[1]));
const show = (v) => v.join('.');

/** What to type to get a working Python, by system. Only a hint for the person: Sqiril never runs it. */
const installHint = () => WIN ? 'Install Python 3.12 or newer from python.org (tick "Add python.exe to PATH") or with: winget install Python.Python.3.12'
  : process.platform === 'darwin' ? 'Install Python 3.12 or newer from python.org, or with: brew install python'
  : 'Install Python 3.10 or newer with your package manager, for example: sudo apt install python3 python3-venv python3-pip';

/**
 * Find a usable Python on this computer. Returns { cmd: [program, ...args], version } or { problem, fix }.
 * It tries python3 / python (and "py -3" on Windows), skips the Windows Store stub, and refuses a version older than MIN_PYTHON.
 */
export function findPython() {
  const tries = WIN ? [['py', '-3'], ['python'], ['python3']] : [['python3'], ['python']];
  let old = null;
  for (const t of tries) {
    const r = exec.sync(t[0], [...t.slice(1), '--version'], 8000);
    const v = r.code === 0 ? parseVersion(r.out) : null;
    if (!v) continue;
    if (atLeast(v)) return { cmd: t, version: v };
    if (!old || v[1] > old[1]) old = v;
  }
  return old
    ? { problem: `The Python on this computer is ${show(old)}, which is too old. Sqiril needs ${MIN_PYTHON.join('.')} or newer.`, fix: installHint() }
    : { problem: 'Python is not installed on this computer (or it is not on the PATH).', fix: installHint() };
}

/** Can this Python make an environment and install into it? Debian and Ubuntu ship Python without "venv" and "pip" in separate packages. */
function canBuild(py) {
  const [cmd, ...pre] = py.cmd;
  if (exec.sync(cmd, [...pre, '-c', 'import venv'], 8000).code !== 0) return { problem: 'This Python has no "venv" module.', fix: 'Install it, for example: sudo apt install python3-venv' };
  const own = exec.sync(cmd, [...pre, '-c', 'import ensurepip'], 8000).code === 0;
  const sys = !own && exec.sync(cmd, [...pre, '-m', 'pip', '--version'], 8000);
  if (!own && sys.code !== 0) return { problem: 'This Python has neither "ensurepip" nor "pip", so packages cannot be installed.', fix: 'Install them, for example: sudo apt install python3-venv python3-pip' };
  if (!own) {
    const pv = /pip\s+(\d+)\.(\d+)/.exec(sys.out);
    if (pv && (Number(pv[1]) < 22 || (Number(pv[1]) === 22 && Number(pv[2]) < 3))) return { problem: `The pip on this computer is ${pv[1]}.${pv[2]}, which is too old to install into a separate environment (22.3 or newer).`, fix: 'Update it, for example: python3 -m pip install --user --upgrade pip' };
  }
  return { ownPip: own };
}

const NAME = (p) => p.replace(/[<>=!~].*/, '');
const LIBS_CODE = "import json, importlib.metadata as m\no = {}\nfor n in %s:\n    try: o[n] = m.version(n)\n    except Exception: o[n] = None\nprint(json.dumps(o))";
function libsIn(python) {
  const r = exec.sync(python, ['-c', LIBS_CODE.replace('%s', JSON.stringify(PACKAGES.map(NAME)))], 20000);
  try { const o = JSON.parse(r.out.split('\n').pop()); return PACKAGES.map(NAME).every((n) => o[n]) ? o : null; } catch { return null; }
}

/**
 * Where things stand. { ready, python, libs, folder } when the environment works (python is the program to run scripts with);
 * otherwise { ready: false, system, problem?, fix? }: `system` is the Python that would be used to set it up, `problem` says why it cannot be.
 */
export function status() {
  const out = { ready: false, folder: dir() };
  if (fs.existsSync(venvPython())) {
    const libs = libsIn(venvPython());
    if (libs) return { ...out, ready: true, python: venvPython(), libs };
  }
  const py = findPython();
  if (py.problem) return { ...out, problem: py.problem, fix: py.fix };
  const b = canBuild(py);
  return b.problem ? { ...out, system: show(py.version), problem: b.problem, fix: b.fix } : { ...out, system: show(py.version) };
}

let running = null;
/**
 * Make the environment and install the packages. Resolves { ok, ... }; never throws. `onStep(text)` hears what is happening.
 * Only one runs at a time (a second call waits for the first).
 */
export function install({ onStep = () => {} } = {}) {
  if (!running) running = doInstall(onStep).finally(() => { running = null; });
  return running;
}
async function doInstall(step) {
  const py = findPython();
  if (py.problem) return { ok: false, error: `${py.problem} ${py.fix}` };
  const b = canBuild(py);
  if (b.problem) return { ok: false, error: `${b.problem} ${b.fix}` };
  const [cmd, ...pre] = py.cmd;
  try { fs.rmSync(venvDir(), { recursive: true, force: true }); fs.mkdirSync(dir(), { recursive: true, mode: 0o700 }); } catch (e) { return { ok: false, error: `Could not prepare ${dir()}: ${e.message}` }; }
  step(`Making a private Python environment (Python ${show(py.version)})`);
  let r = await exec.async(cmd, [...pre, '-m', 'venv', ...(b.ownPip ? [] : ['--without-pip']), venvDir()], { ms: 180000 });
  if (r.code !== 0 || !fs.existsSync(venvPython())) return { ok: false, error: `Could not make the environment: ${r.out.split('\n').slice(-2).join(' ') || 'unknown error'}` };
  step('Installing the document libraries (python-docx, openpyxl, python-pptx, PyMuPDF) from pypi.org. This can take a minute');
  const flags = ['install', '--disable-pip-version-check', '--no-input', '--only-binary=:all:', ...PACKAGES];
  r = b.ownPip
    ? await exec.async(venvPython(), ['-m', 'pip', ...flags], { onLine: (l) => /^(Collecting|Downloading|Installing)/.test(l) && step(l.slice(0, 100)) })
    : await exec.async(cmd, [...pre, '-m', 'pip', '--python', venvPython(), ...flags], { onLine: (l) => /^(Collecting|Downloading|Installing)/.test(l) && step(l.slice(0, 100)) });
  if (r.code !== 0) {
    try { fs.rmSync(venvDir(), { recursive: true, force: true }); } catch { /* left behind, replaced next time */ }
    const net = /(connection|resolution|timed out|network|SSL|proxy|Temporary failure)/i.test(r.out);
    return { ok: false, error: net ? 'Could not download the libraries. Check the internet connection (pypi.org must be reachable) and try again.' : `Installing the libraries failed: ${r.out.split('\n').slice(-3).join(' ')}` };
  }
  const libs = libsIn(venvPython());
  return libs ? { ok: true, python: venvPython(), libs } : { ok: false, error: 'The libraries installed but could not be loaded. Delete the doc-tools folder in Sqiril\'s data folder and try again.' };
}

/** Plain words for the Copilot, about a status(): what it can do with the tools, or what is missing. */
export function describe(st) {
  if (st.ready) {
    return `Document tools are ready. Run scripts with this Python: ${st.python}\nLibraries: ${Object.entries(st.libs).map(([n, v]) => `${n} ${v}`).join(', ')}. Imports: docx (python-docx), openpyxl, pptx (python-pptx), pymupdf (PyMuPDF).`;
  }
  return st.problem ? `${st.problem} ${st.fix}` : 'Document tools are not set up yet.';
}
