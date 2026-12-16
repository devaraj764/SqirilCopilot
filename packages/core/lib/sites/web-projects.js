// Web testing: the local web projects Sqiril knows about, and what their .sqiril folders hold (site, guide, flows, tests).
// A project is known when a coding agent works in it through the connection (its launcher sends the folder), when you add it here,
// or when a pack was built from it. This file only reads: running a test is `sqiril-copilot test <folder>`.
import fs from 'node:fs';
import path from 'node:path';
import * as settings from '../base/settings.js';
import * as project from './project.js';
import { parseTestMd, frontMatter, DEVICES } from '../testing/test-md.js';

const MAX = 30;
const stat = (f) => { try { return fs.statSync(f); } catch { return null; } };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const known = () => (Array.isArray(settings.load().webProjects) ? settings.load().webProjects : []);

/** Remember a project folder. via: 'agent' (connected coding agent), 'manual' (added by you) or 'pack' (a pack came from it). */
export async function remember(root, via = 'manual') {
  const r = project.validRoot(path.basename(String(root)) === project.DIR ? path.dirname(String(root)) : root);
  if (!r) return false;
  const cur = known(), at = cur.find((p) => p.path === r), now = Date.now();
  if (at && now - (at.seen || 0) < 60_000 && (via !== 'manual' || at.via === 'manual')) return true; // seen a moment ago
  const next = at ? cur.map((p) => (p.path === r ? { ...p, seen: now, via: via === 'manual' ? 'manual' : p.via } : p)) : [...cur, { path: r, via, added: now, seen: now }].slice(-MAX);
  await settings.save({ webProjects: next });
  return true;
}

export async function forget(root) { await settings.save({ webProjects: known().filter((p) => p.path !== String(root)) }); }

/** The folder a person picked: the project itself, or a .sqiril folder inside it (use its parent). */
export function rootOf(dir) {
  let d = path.resolve(String(dir || ''));
  if (path.basename(d) === project.DIR) d = path.dirname(d);
  const r = project.validRoot(d);
  if (!r) throw new Error('That is not a folder on this computer. Give the full path of your web project.');
  return r;
}

function testInfo(root, name, text) {
  const fm = frontMatter(text);
  const out = { name, file: `.sqiril/tests/${name}.md`, title: name, start: '', device: '', steps: 0, checks: 0, flows: [], error: '', description: fm.meta?.description || '' };
  try {
    const s = parseTestMd(text);
    out.title = s.name; out.start = s.start || ''; out.device = s.device || '';
    out.steps = s.steps.filter((x) => x.do !== 'expect').length;
    out.checks = s.steps.filter((x) => x.do === 'expect').length;
    out.flows = [...new Set(s.steps.filter((x) => x.do === 'flow').map((x) => x.flow || x.name).filter(Boolean))];
  } catch (e) { out.error = String(e.message || e).split('\n')[0]; }
  return out;
}

/** Everything the page shows about one project folder. */
export function info(entry) {
  const root = entry.path, dir = project.folderOf(root);
  const out = { path: root, name: path.basename(root), via: entry.via, added: entry.added || 0, seen: entry.seen || 0, exists: !!stat(root)?.isDirectory(), hasSqiril: !!stat(dir), site: null, guide: '', flows: [], tests: [], screens: 0, published: '', ok: true, errors: [], warnings: [], command: `sqiril-copilot test "${path.join(dir, 'tests')}"`, modified: 0 };
  if (!out.exists) { out.ok = false; out.errors = ['This folder is gone.']; return out; }
  if (!out.hasSqiril) { out.warnings = ['No .sqiril folder yet. Ask your coding agent to write a test (test_save) or create .sqiril/site.json, GUIDE.md, flows/ and tests/.']; return out; }
  const site = readJson(path.join(dir, 'site.json'));
  if (site) out.site = { id: site.id || '', name: site.name || '', matches: Array.isArray(site.matches) ? site.matches : [], description: site.description || '' };
  try { out.guide = fs.readFileSync(path.join(dir, 'GUIDE.md'), 'utf8').slice(0, 4000); } catch { /* none */ }
  for (const [n, text] of Object.entries(project.flowsMap(root))) {
    const fm = frontMatter(text);
    out.flows.push({ name: n, description: fm.meta?.description || '', inputs: [...new Set([...fm.body.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))] });
  }
  out.tests = Object.entries(project.testsMap(root)).map(([n, text]) => testInfo(root, n, text));
  try { out.screens = fs.readdirSync(path.join(dir, 'tests', '__screens__'), { recursive: true }).filter((f) => /\.png$/i.test(String(f)) && !/\.(actual|diff)\.png$/i.test(String(f))).length; } catch { /* none */ }
  for (const sub of ['public', 'static', 'dist', 'build']) { const f = path.join(root, sub, '.well-known', 'sqiril.json'); if (stat(f)) { out.published = path.join(sub, '.well-known', 'sqiril.json'); break; } }
  try { const c = project.check(root); out.ok = c.ok; out.errors = c.errors; out.warnings = c.warnings; } catch (e) { out.ok = false; out.errors = [String(e.message || e)]; }
  let t = 0; for (const f of ['site.json', 'GUIDE.md']) t = Math.max(t, stat(path.join(dir, f))?.mtimeMs || 0);
  for (const s of ['flows', 'tests']) { t = Math.max(t, stat(path.join(dir, s))?.mtimeMs || 0); }
  out.modified = t;
  return out;
}

/** Every known project (plus the folders of packs built from projects), newest first. */
export function list(extraRoots = []) {
  const all = [...known()];
  for (const r of extraRoots) if (project.validRoot(r) && !all.some((p) => p.path === r)) all.push({ path: r, via: 'pack', added: 0, seen: 0 });
  return all.map(info).sort((a, b) => (b.seen || b.modified) - (a.seen || a.modified));
}

export const DEVICE_NAMES = Object.keys(DEVICES);
