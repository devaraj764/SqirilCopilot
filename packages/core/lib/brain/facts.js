// Facts read from files, kept in the memory graph (memory.js) with the proof of where each came from.
//
// A reader (today the ontology-anything program, run with --offline so it makes no model call) turns a file into a property graph:
// entities (Person, Event, Place...) and relations (ORGANIZES, WORKS_AT...), each with the quote and the line, page or characters it was found at.
// importGraph() turns that into memory entities and relations:
//   - the file is one row in fact_sources, with the hash of its contents, so reading it again changes nothing, and a changed or deleted file
//     takes its facts with it (retract);
//   - every relation keeps its quote (evidence) and where it was (locator), and says "from <file>" in its sentence, which is also what the
//     meaning search embeds, so "who organizes the release review" finds it;
//   - these facts are never about "You" and never replace a pinned fact: they are marked source 'file', and recall can rank them below what the
//     user said;
//   - only what a person's world is made of comes in. Chat messages, code (functions, modules) and the like are left out: one source file gives
//     dozens of them, and they would swamp the memory. Pass `include` to bring a type in.
// Nothing here runs by itself: a tool or a setting has to call it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { getDb } from '../base/db.js';
import { unzip } from './extract.js';
import * as mem from './memory.js';

export const MAX_FACTS = 500;     // entities plus relations taken from one file
const MAX_BYTES = 8 * 1024 * 1024; // the largest reader output that is read
const TOOL = 'ontology-anything';

// the reader's type -> one of memory's TYPES, and the finer kind kept in `subtype`
const TYPE_MAP = {
  person: ['person', ''], organization: ['organization', ''], place: ['place', ''], project: ['project', ''], product: ['product', ''],
  event: ['topic', 'event'], conversation: ['topic', 'conversation'], language: ['topic', 'language'], topic: ['topic', ''],
};
// left out unless asked for: too many per file, and not about a person's world
const SKIP_TYPES = new Set(['message', 'function', 'module', 'class', 'method', 'variable', 'import', 'file']);
const SKIP_RELS = new Set(['posted', 'posted_in', 'calls', 'defines', 'imports']);
// properties that become a plain fact about their entity: reader's name -> the predicate memory uses
const PROP_PRED = { title: 'job_title', role: 'role', start: 'starts_at', end: 'ends_at', description: 'about' };

const clip = (t, n) => String(t ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const lower = (t) => String(t ?? '').toLowerCase();

/** Where in the file a fact was found, as a short phrase: "line 9", "page 4", "characters 42-51", or ''. */
export function locatorOf(prov) {
  const p = Array.isArray(prov) ? prov[0] : prov;
  if (!p || typeof p !== 'object') return '';
  if (Number.isFinite(p.page)) return `page ${p.page}${Number.isFinite(p.line) ? `, line ${p.line}` : ''}`;
  if (p.sheet || p.cell) return `${p.sheet ? `sheet ${clip(p.sheet, 30)}` : ''}${p.sheet && p.cell ? ', ' : ''}${p.cell ? `cell ${clip(p.cell, 12)}` : ''}`;
  if (Number.isFinite(p.line)) return `line ${p.line}`;
  if (Number.isFinite(p.char_start) && Number.isFinite(p.char_end)) return `characters ${p.char_start}-${p.char_end}`;
  if (p.timestamp !== undefined) return `at ${clip(p.timestamp, 20)}`;
  return '';
}

/** A fact the reader could not find in the file is not kept: `verified: false` on its only proof. */
const proven = (prov) => !Array.isArray(prov) || prov.length === 0 || prov.some((p) => p?.verified !== false);

/** The memory entity for a reader's entity: an existing one when its email or name matches, else a new one (marked with the file). */
function resolve(e, src, made) {
  const db = getDb();
  const name = clip(e?.properties?.name, 80);
  const key = mem.keyOf(name);
  if (!key || mem.ME.has(key)) return 0;
  const [type, subtype] = TYPE_MAP[lower(e.type)] || ['thing', clip(lower(e.type), 30)];
  const email = lower(e?.properties?.email).trim();
  const ekey = email ? mem.keyOf(email) : '';
  let id = 0;
  if (ekey) id = db.prepare("SELECT id FROM entities WHERE (',' || aliases || ',') LIKE ?").get(`%,${ekey},%`)?.id || 0;
  if (!id) {
    // the same name: the user's own entity (or one with no email to tell it apart) is the same person; one an earlier file made with another email is not
    const f = mem.findEntity(name);
    if (f && (!ekey || db.prepare('SELECT src FROM entities WHERE id = ?').get(f)?.src === 0)) id = f;
  }
  if (!id) {
    const nameKey = ekey && db.prepare('SELECT 1 FROM entities WHERE name_key = ?').get(key) ? mem.keyOf(`${name} ${email}`) : key;
    const hit = db.prepare('SELECT id FROM entities WHERE name_key = ?').get(nameKey);
    if (hit) id = hit.id;
    else {
      const now = Date.now();
      id = Number(db.prepare('INSERT INTO entities(name, type, name_key, aliases, created, updated, subtype, src) VALUES(?,?,?,?,?,?,?,?)')
        .run(name, type, nameKey, ekey, now, now, subtype, src).lastInsertRowid);
      made.add(id);
      return id;
    }
  }
  if (ekey) { // remember the email as a way to find this entity again
    const row = db.prepare('SELECT aliases FROM entities WHERE id = ?').get(id);
    const have = new Set(String(row?.aliases || '').split(',').filter(Boolean));
    if (!have.has(ekey)) { have.add(ekey); db.prepare('UPDATE entities SET aliases = ? WHERE id = ?').run([...have].join(','), id); }
  }
  if (subtype) db.prepare("UPDATE entities SET subtype = ? WHERE id = ? AND subtype = ''").run(subtype, id);
  return id;
}

/** Mark a relation as this file's, with its proof: only one this module made and no file owns yet. One the user said, or another file gave, is left as it is. */
function own(rid, src, prov) {
  const db = getDb(), row = db.prepare('SELECT source, src FROM relations WHERE id = ?').get(rid);
  if (!row || row.source !== 'file' || row.src !== 0) return;
  db.prepare('UPDATE relations SET src = ?, evidence = ?, locator = ? WHERE id = ?').run(src, clip(prov?.[0]?.evidence, 300), locatorOf(prov), rid);
}

/**
 * Put a reader's property graph into the memory graph.
 *   graph    { entities: [{ id, type, properties, provenance }], relations: [{ source_id, target_id, type, provenance, confidence }], meta }
 *   path     the file it was read from (what fact_sources keeps; reading the same path again replaces its facts)
 *   include  types to bring in that are left out by default, like ['function', 'module']
 * Returns { src, entities, relations, skipped, unchanged }. Throws a plain sentence when the graph is not one.
 */
export function importGraph(graph, { path: file, include = [], tool = TOOL } = {}) {
  if (!graph || !Array.isArray(graph.entities) || !Array.isArray(graph.relations)) throw new Error('That is not a property graph: it needs entities and relations.');
  const abs = path.resolve(String(file || ''));
  if (!file) throw new Error('Say which file the facts came from.');
  const hash = String(graph.meta?.source_blake3 || graph.entities[0]?.lineage?.source_blake3 || '');
  const db = getDb();
  const prev = db.prepare('SELECT id, hash FROM fact_sources WHERE path = ?').get(abs);
  if (prev && hash && prev.hash === hash) return { src: prev.id, entities: 0, relations: 0, skipped: 0, unchanged: true };
  if (prev) retractSource(prev.id, { keepRow: true });
  const allow = new Set(include.map(lower));
  const now = Date.now();
  let src;
  if (prev) { src = prev.id; db.prepare('UPDATE fact_sources SET hash = ?, tool = ?, imported = ? WHERE id = ?').run(hash, `${tool} ${graph.meta?.contract_version || ''}`.trim(), now, src); }
  else src = Number(db.prepare('INSERT INTO fact_sources(path, hash, tool, imported) VALUES(?,?,?,?)').run(abs, hash, `${tool} ${graph.meta?.contract_version || ''}`.trim(), now).lastInsertRowid);

  const base = path.basename(abs);
  const made = new Set(), ids = new Map();
  let nEnt = 0, nRel = 0, skipped = 0, budget = MAX_FACTS;
  db.exec('BEGIN');
  try {
    for (const e of graph.entities) {
      const t = lower(e?.type);
      if ((SKIP_TYPES.has(t) && !allow.has(t)) || !proven(e?.provenance) || budget <= 0) { skipped++; continue; }
      const id = resolve(e, src, made);
      if (!id) { skipped++; continue; }
      ids.set(e.id, { id, e });
      budget--; nEnt++;
      // plain properties become facts about the entity, each with the same proof
      for (const [prop, pred] of Object.entries(PROP_PRED)) {
        const v = clip(e.properties?.[prop], 200);
        if (!v || budget <= 0) continue;
        const rid = mem.relate({ subj: id, pred, value: v, text: clip(`${clip(e.properties.name, 80)} ${mem.said(pred)} ${v} (from ${base})`, 240), source: 'file', confidence: Math.min(0.9, Number(e.confidence) || 0.8) });
        own(rid, src, e.provenance);
        budget--; nRel++;
      }
    }
    for (const r of graph.relations) {
      const type = lower(r?.type);
      const a = ids.get(r?.source_id), b = ids.get(r?.target_id);
      if (!a || !b || SKIP_RELS.has(type) && !allow.has(type) || !proven(r?.provenance) || budget <= 0) { skipped++; continue; }
      const sName = clip(a.e.properties.name, 80), oName = clip(b.e.properties.name, 80);
      const pred = type;
      const rid = mem.relate({ subj: a.id, pred, obj: b.id, text: clip(`${sName} ${mem.said(pred)} ${oName} (from ${base})`, 240), source: 'file', confidence: Math.min(0.9, Number(r.confidence) || 0.8) });
      own(rid, src, r.provenance);
      budget--; nRel++;
    }
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  return { src, entities: nEnt, relations: nRel, skipped, unchanged: false };
}

/** Take back everything a file gave: its relations, and the entities it made that nothing else points to any more. */
export function retractSource(idOrPath, { keepRow = false } = {}) {
  const db = getDb();
  const row = typeof idOrPath === 'number' ? db.prepare('SELECT id FROM fact_sources WHERE id = ?').get(idOrPath)
    : db.prepare('SELECT id FROM fact_sources WHERE path = ?').get(path.resolve(String(idOrPath || '')));
  if (!row) return { relations: 0, entities: 0 };
  const rel = Number(db.prepare('DELETE FROM relations WHERE src = ?').run(row.id).changes);
  const ent = Number(db.prepare(`DELETE FROM entities WHERE src = ? AND id <> ${mem.YOU}
    AND NOT EXISTS (SELECT 1 FROM relations r WHERE r.subj = entities.id OR r.obj = entities.id)
    AND NOT EXISTS (SELECT 1 FROM mentions m WHERE m.eid = entities.id)`).run(row.id).changes);
  // an entity this file made that something else still uses stays, but no longer belongs to the file
  db.prepare('UPDATE entities SET src = 0 WHERE src = ?').run(row.id);
  if (!keepRow) db.prepare('DELETE FROM fact_sources WHERE id = ?').run(row.id);
  return { relations: rel, entities: ent };
}

/** The files facts were read from, newest first, with how many facts each gave. */
export function sources() {
  return getDb().prepare(`SELECT s.id, s.path, s.tool, s.imported, (SELECT count(*) FROM relations r WHERE r.src = s.id) AS relations
    FROM fact_sources s ORDER BY s.imported DESC`).all();
}

/** Facts of files that no longer exist are taken back. Returns how many files were dropped. */
export function dropMissing() {
  let n = 0;
  for (const s of sources()) if (!fs.existsSync(s.path)) { retractSource(s.id); n++; }
  return n;
}

/** Where the reader program is: SQIRIL_ONTOLOGY_BIN, else ~/.sqiril-copilot/bin/ontology-anything. '' when it is not there. */
export function readerPath() {
  const cands = [process.env.SQIRIL_ONTOLOGY_BIN, path.join(process.env.SQIRIL_DATA || path.join(os.homedir(), '.sqiril-copilot'), 'bin', process.platform === 'win32' ? 'ontology-anything.exe' : 'ontology-anything')];
  for (const c of cands) { try { if (c && fs.statSync(c).isFile()) return c; } catch { /* not there */ } }
  return '';
}

/**
 * Read one file with the reader program, with no model call (--offline), and import what it found. The program is started with the file path as
 * an argument (no shell), is given 60 seconds, and its output is read only up to 8 MB.
 * Throws a plain sentence if the reader is missing, cannot read the file, or gives nothing usable.
 */
export async function readFile(file, opts = {}) {
  const bin = opts.bin || readerPath();
  if (!bin) throw new Error('The reader program (ontology-anything) is not installed. Set SQIRIL_ONTOLOGY_BIN to its path.');
  const abs = path.resolve(String(file || ''));
  let st; try { st = fs.statSync(abs); } catch { throw new Error(`${abs} does not exist.`); }
  if (!st.isFile()) throw new Error(`${abs} is not a file.`);
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-facts-')), 'graph.json');
  try {
    await new Promise((resolve, reject) => {
      execFile(bin, ['extract', abs, '--offline', '-f', 'property_graph', '-o', out], { timeout: 60000, maxBuffer: 1024 * 1024, windowsHide: true }, (err, _o, stderr) => {
        if (err) reject(new Error(clip(stderr, 300) || `The reader could not read ${path.basename(abs)}.`)); else resolve();
      });
    });
    const s = fs.statSync(out);
    if (s.size > MAX_BYTES) throw new Error('The reader gave more than 8 MB, so it was not used.');
    return importGraph(JSON.parse(fs.readFileSync(out, 'utf8')), { path: abs, include: opts.include });
  } finally { fs.rmSync(path.dirname(out), { recursive: true, force: true }); }
}

// ── installing the reader program ────────────────────────────────────────────────────────────────────────────────────────────────────
// One pinned release of ontology-anything (Apache-2.0). The fingerprints below are in the code on purpose: a file from the release page is only
// trusted if it matches what this version of Sqiril was built to expect, so a changed or swapped download is refused even if the page changes.
export const READER = {
  version: 'v0.1.0', repo: 'gogoymh/ontology-anything', maxBytes: 40 * 1024 * 1024, fetchMs: 120000,
  files: {
    'linux-x64': ['ontology-anything-v0.1.0-x86_64-unknown-linux-gnu.tar.gz', '7daccc1b2a466e73023b76978c584f3bbfd401267f955da53988951c4ff6a72f'],
    'linux-arm64': ['ontology-anything-v0.1.0-aarch64-unknown-linux-gnu.tar.gz', '7356bc01f3a054b500097bd7970ff7db6b11689c687d957a99f7c6cc359605e8'],
    'darwin-x64': ['ontology-anything-v0.1.0-x86_64-apple-darwin.tar.gz', 'f1282bb77a81c0519dec285dd8b68ac87634b22904eff063f856f9d88a43617f'],
    'darwin-arm64': ['ontology-anything-v0.1.0-aarch64-apple-darwin.tar.gz', '8bab493bcc7484f08506fcf81ab34a7c7d604a897009617bdabfed9258631b87'],
    'win32-x64': ['ontology-anything-v0.1.0-x86_64-pc-windows-msvc.zip', 'f748ed67912b49de0981079eeb2e0a46d49a89e3338273ad03baef8c265df7fa'],
  },
};
const dataDir = () => process.env.SQIRIL_DATA || path.join(os.homedir(), '.sqiril-copilot');
const binName = () => (process.platform === 'win32' ? 'ontology-anything.exe' : 'ontology-anything');

/** What the panel shows: is the reader there, which version is pinned, and whether this computer has a build of it. */
export function readerStatus(platformKey = `${process.platform}-${process.arch}`) {
  return { installed: !!readerPath(), path: readerPath(), version: READER.version, available: !!READER.files[platformKey], repo: READER.repo };
}

async function fetchCapped(url, max) {
  const res = await fetch(url, { signal: AbortSignal.timeout(READER.fetchMs), redirect: 'follow', headers: { 'user-agent': 'sqiril-copilot' } });
  if (!res.ok) throw new Error(`The download failed (${res.status}).`);
  const len = Number(res.headers.get('content-length') || 0);
  if (len > max) throw new Error('The download is larger than expected, so it was not used.');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > max) throw new Error('The download is larger than expected, so it was not used.');
  return buf;
}

/** Find the program inside an unpacked folder: a file with the program's name, however many folders down. */
function findBin(dir, depth = 0) {
  if (depth > 4) return '';
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isFile() && e.name === binName()) return f;
    if (e.isDirectory() && !e.isSymbolicLink()) { const r = findBin(f, depth + 1); if (r) return r; }
  }
  return '';
}

/**
 * Download the reader program for this computer, check it against the pinned fingerprint, and keep only the program itself in Sqiril's folder.
 * `opts.fetchBytes(url)`, `opts.files` and `opts.platformKey` are for tests. Throws a plain sentence when anything is wrong; nothing is kept then.
 */
export async function installReader(opts = {}) {
  const key = opts.platformKey || `${process.platform}-${process.arch}`;
  const files = opts.files || READER.files;
  const pin = files[key];
  if (!pin) throw new Error(`There is no build of the reader for this computer (${key}).`);
  const [name, sha] = pin;
  const url = `https://github.com/${READER.repo}/releases/download/${READER.version}/${name}`;
  const bytes = await (opts.fetchBytes || ((u) => fetchCapped(u, READER.maxBytes)))(url);
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== sha) throw new Error('The download did not match the fingerprint this version of Sqiril expects, so it was not installed.');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-reader-'));
  try {
    if (name.endsWith('.zip')) {
      const all = unzip(bytes, (n) => !n.endsWith('/'));
      for (const [n, data] of Object.entries(all)) {
        const parts = n.split('/');
        if (n.startsWith('/') || parts.includes('..') || /^[A-Za-z]:/.test(n)) throw new Error('The download holds a file name that is not allowed, so it was not installed.');
        const f = path.join(tmp, ...parts); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data);
      }
    } else {
      const archive = path.join(tmp, 'reader.tar.gz'), out = path.join(tmp, 'x'); fs.mkdirSync(out); fs.writeFileSync(archive, bytes);
      await new Promise((resolve, reject) => execFile('tar', ['-xzf', archive, '-C', out], { timeout: 60000, windowsHide: true }, (err, _o, stderr) => (err ? reject(new Error(clip(stderr, 200) || 'The download could not be unpacked.')) : resolve())));
    }
    const found = findBin(tmp);
    if (!found) throw new Error('The download does not hold the reader program, so it was not installed.');
    const bin = path.join(dataDir(), 'bin'); fs.mkdirSync(bin, { recursive: true });
    const dest = path.join(bin, binName());
    fs.copyFileSync(found, dest + '.new'); fs.chmodSync(dest + '.new', 0o755); fs.renameSync(dest + '.new', dest);
    return { path: dest, version: READER.version };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
