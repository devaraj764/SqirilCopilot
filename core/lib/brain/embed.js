// Local semantic search: turns text into vectors with a small open model from Hugging Face (bge-small-en-v1.5 by default).
// Nothing leaves this machine except the one-time model download. The runtime (about 40 MB after pruning) is installed
// on demand into <userData>/ml, so the npm package stays small. It runs in a child process that exits when idle, so the
// core's memory stays flat. If anything is missing or fails, callers get null and fall back to keyword search (BM25).
import { app } from '../base/app-shim.js';
import { fork, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MODELS = {
  'Xenova/bge-small-en-v1.5': { name: 'BGE small', mb: 34, ramMb: 200, dim: 384, langs: 'English', speed: 'Fastest', about: 'The best balance, and the default. Good at finding earlier tasks, notes and pages when you word things differently. In our test it matched or beat the larger models.', query: 'Represent this sentence for searching relevant passages: ', passage: '', pooling: 'cls' },
  'Xenova/bge-base-en-v1.5': { name: 'BGE base', mb: 110, ramMb: 350, dim: 768, langs: 'English', speed: 'About 2x slower', about: 'A larger English model that can pick up finer shades of meaning in long or technical text. In our small test it was not more accurate than BGE small, so choose it only if you save lots of long documents.', query: 'Represent this sentence for searching relevant passages: ', passage: '', pooling: 'cls' },
  'Xenova/multilingual-e5-small': { name: 'E5 small multilingual', mb: 120, ramMb: 620, dim: 384, langs: 'About 100 languages', speed: 'Fast', about: 'Understands many languages at once, so a Spanish note can be found with an English question. Choose it if you save pages or write tasks in languages other than English. On English it matched BGE small in our test, but uses about three times the memory.', query: 'query: ', passage: 'passage: ', pooling: 'mean' },
};
export const DEFAULT_MODEL = 'Xenova/bge-small-en-v1.5';
let idleMs = 5 * 60 * 1000; // 0 = never unload
const WORKER_SRC = fileURLToPath(new URL('./embed-worker.js', import.meta.url));
const mlDir = () => process.env.SQIRIL_ML_DIR || path.join(app.getPath('userData'), 'ml');
const modelDir = () => path.join(mlDir(), 'models');

export const installed = () => fs.existsSync(path.join(mlDir(), 'node_modules', '@huggingface', 'transformers', 'package.json'));

// What the Settings card shows while installing: a short log, and where we are.
const LOG = [];
export const getLog = () => LOG.slice(-200);
const addLog = (line) => { const t = String(line).replace(/\x1b\[[0-9;]*m/g, '').trim(); if (!t) return; LOG.push(`${new Date().toTimeString().slice(0, 8)}  ${t.slice(0, 300)}`); if (LOG.length > 400) LOG.splice(0, LOG.length - 300); };
export const progress = { phase: '', pct: 0, file: '' }; // phase: '' | 'runtime' | 'model'
const sizeMb = (n) => (n / 1048576).toFixed(1) + ' MB';
const onProgress = (p) => {
  if (p.status === 'initiate') { progress.phase = 'model'; progress.file = p.file; progress.pct = 0; addLog(`model: fetching ${p.file}`); }
  else if (p.status === 'progress') { progress.phase = 'model'; progress.file = p.file; progress.pct = Math.round(p.pct || 0); }
  else if (p.status === 'done') { addLog(`model: ${p.file} done`); }
  else if (p.status === 'ready') { progress.phase = ''; progress.pct = 0; addLog('model: loaded and ready'); }
};

let child = null, idle = null, seq = 0, failedAt = 0, model = DEFAULT_MODEL, installing = null;
const waiting = new Map();

let on = true;
export const setEnabled = (v) => { on = !!v; if (!on) stop(); };
export const enabled = () => on;

export const isDownloaded = (id) => fs.existsSync(path.join(modelDir(), ...id.split('/')));

export const setModel = (m) => { if (MODELS[m] && m !== model) { model = m; stop(); } };
/** Minutes of quiet before the model leaves memory; 0 keeps it loaded (and loads it now). */
export const setIdleMinutes = (min) => { idleMs = Math.max(0, Number(min) || 0) * 60000; clearTimeout(idle); if (child && idleMs > 0) { idle = setTimeout(stop, idleMs); idle.unref?.(); } };
/** Loads the model now so the first search is not slow (used by "always loaded"). */
export const warm = () => { if (on && idleMs === 0 && installed() && isDownloaded(model)) call(['warm up'], spec().passage, 300000).catch(() => {}); };
export const currentModel = () => model;
export const spec = () => MODELS[model];

function stop() {
  clearTimeout(idle);
  if (child) { try { child.kill(); } catch { /* already gone */ } child = null; }
  for (const [, w] of waiting) w.reject(new Error('embedder stopped'));
  waiting.clear();
}

function start() {
  if (child) return child;
  fs.mkdirSync(modelDir(), { recursive: true });
  const worker = path.join(mlDir(), 'embed-worker.mjs'); // next to node_modules, so the bare import resolves
  fs.copyFileSync(WORKER_SRC, worker);
  const me = fork(worker, [], { env: { ...process.env, SQIRIL_MODEL_DIR: modelDir(), SQIRIL_EMBED_MODEL: model }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: [] });
  child = me;
  me.on('message', (m) => {
    if (m.progress) return onProgress(m.progress);
    const w = waiting.get(m.id); if (!w) return;
    waiting.delete(m.id); clearTimeout(w.timer);
    m.error ? w.reject(new Error(m.error)) : w.resolve(m.vecs);
  });
  const dead = () => { if (child !== me) return; child = null; for (const [, w] of waiting) w.reject(new Error('embedder exited')); waiting.clear(); }; // an old process exiting must not touch its replacement
  me.on('exit', dead); me.on('error', dead);
  return child;
}

function call(texts, prefix, timeout) {
  return new Promise((resolve, reject) => {
    let c; try { c = start(); } catch (e) { return reject(e); }
    const id = ++seq;
    const timer = setTimeout(() => { waiting.delete(id); stop(); reject(new Error('embedding timed out')); }, timeout);
    waiting.set(id, { resolve, reject, timer });
    c.send({ id, texts, prefix, pooling: spec().pooling });
    clearTimeout(idle); if (idleMs > 0) { idle = setTimeout(stop, idleMs); idle.unref?.(); }
  });
}

/** Float32Array vectors for the texts, or null when semantic search is not available right now. kind: 'query' | 'passage'. */
export async function embed(texts, kind = 'passage') {
  if (!on || !installed() || Date.now() - failedAt < 60000) return null;
  try {
    // the first call may download the model, so it gets a long timeout
    const vecs = await call(texts, spec()[kind] || '', child ? 60000 : 300000);
    return vecs.map((v) => Float32Array.from(v));
  } catch { failedAt = Date.now(); return null; }
}

export const toBlob = (f32) => Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
export const fromBlob = (b) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
export const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/** Installs the runtime (npm install into <userData>/ml), then removes the binaries for other systems and the GPU libraries. */
export function install() {
  if (installed()) return Promise.resolve();
  if (installing) return installing;
  LOG.length = 0;
  installing = new Promise((resolve, reject) => {
    fs.mkdirSync(mlDir(), { recursive: true });
    fs.writeFileSync(path.join(mlDir(), 'package.json'), JSON.stringify({ name: 'sqiril-ml', private: true, type: 'module' }));
    progress.phase = 'runtime'; progress.pct = 0; progress.file = '';
    addLog('Installing the search runtime (@huggingface/transformers) with npm…');
    const p = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund', '--omit=dev', '--loglevel=http', '--progress=false', '@huggingface/transformers@^4'], { cwd: mlDir(), stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
    const feed = (buf) => { for (const l of String(buf).split('\n')) addLog(l.replace(/^npm (http|info)\s*/, '')); };
    p.stdout.on('data', feed); p.stderr.on('data', feed);
    p.on('error', reject);
    p.on('exit', (code) => { if (code !== 0) return reject(new Error('npm install failed (code ' + code + '); see the log')); try { addLog('Removing files for other systems and GPUs to save disk space…'); prune(); addLog('Runtime installed (' + sizeMb(dirSize(mlDir())) + ').'); resolve(); } catch (e) { reject(e); } });
  }).then(fetchModel).catch((e) => { addLog('Failed: ' + (e.message || e)); throw e; }).finally(() => { installing = null; progress.phase = ''; });
  return installing;
}

async function fetchModel() {
  addLog(`Downloading the model ${model} (about ${spec().mb} MB)…`);
  failedAt = 0;
  const v = await embed(['warm up'], 'passage'); // loads the model, which downloads it
  if (!v) throw new Error('the model could not be downloaded; see the log');
  addLog('Done. Hybrid Brain is ready.');
}

/** Download the chosen model if it is not on disk yet (runtime already installed). Same progress and log as the install. */
export function downloadModel() {
  if (installing) return installing;
  installing = fetchModel().catch((e) => { addLog('Failed: ' + (e.message || e)); throw e; }).finally(() => { installing = null; progress.phase = ''; });
  return installing;
}

function dirSize(d) { let n = 0; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); try { n += e.isDirectory() ? dirSize(f) : fs.statSync(f).size; } catch { /* a file vanished */ } } return n; }

function prune() {
  const bin = path.join(mlDir(), 'node_modules', 'onnxruntime-node', 'bin', 'napi-v6');
  const plat = process.platform, arch = process.arch;
  for (const os of fs.existsSync(bin) ? fs.readdirSync(bin) : []) {
    const p = path.join(bin, os);
    if (os !== plat) { fs.rmSync(p, { recursive: true, force: true }); continue; }
    for (const a of fs.readdirSync(p)) if (a !== arch) fs.rmSync(path.join(p, a), { recursive: true, force: true });
    const keep = path.join(p, arch);
    for (const f of fs.existsSync(keep) ? fs.readdirSync(keep) : []) if (/cuda|tensorrt/i.test(f)) fs.rmSync(path.join(keep, f), { force: true }); // GPU libraries (hundreds of MB), not used
  }
  fs.rmSync(path.join(mlDir(), 'node_modules', 'onnxruntime-web'), { recursive: true, force: true }); // the browser build
}

/** Stops the embedder and deletes the runtime and downloaded models (frees about 150 MB). */
export function uninstall() { stop(); fs.rmSync(mlDir(), { recursive: true, force: true }); }

/** The model is loaded in memory right now (it unloads after 5 idle minutes). */
export const running = () => !!child;

export const isInstalling = () => !!installing;
export const stopEmbedder = stop;
