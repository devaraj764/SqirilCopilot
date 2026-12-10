// The .sqiril folder in a developer's project: one place for what Sqiril knows about the app and for its UI tests.
//   .sqiril/site.json   { "id", "name", "matches": ["http://localhost:5173/*", "https://myapp.com/*"], "description" }
//   .sqiril/GUIDE.md    how the app works (pages, words it uses, pitfalls)
//   .sqiril/flows/*.md  how to do one task, in the fixed test sentences, with {inputs}: the Copilot follows it on the real site,
//                       and a test runs it with no AI ("Do flow "checkout" with product "Mug"")
//   .sqiril/tests/*.md  tests: steps, flows and Expect lines
// It is the same layout as a site's knowledge folder in Sqiril, so it can be added to Sqiril as that site's knowledge, or published
// on the live site for every Sqiril user (publish, site-file.js). A coding agent's launcher tells Sqiril which project it works in; Sqiril then reads the folder for pages that match
// site.json, and the test tools save to and run from it. No Electron here: the parts are tested on their own.
import fs from 'node:fs';
import path from 'node:path';
import { parseTestMd, expandFlows, frontMatter, flowName, placeholders } from '../testing/test-md.js';
import { buildSiteFile, flowFromTest as cutFlow, WELL_KNOWN } from './site-file.js';

export const DIR = '.sqiril';

// The project of the agent whose request is being handled (set by the MCP server from the launcher's X-Sqiril-Project header).
let current = '';
export const setCurrent = (root) => { current = validRoot(root); };
export const currentRoot = () => current;
const MAX_FILE = 64 * 1024;

/** The project a path is in: the nearest folder upwards with a .sqiril folder, else the nearest with .git, else ''. */
export function findRoot(start) {
  let d = path.resolve(String(start || '.')), git = '';
  for (;;) {
    if (fs.existsSync(path.join(d, DIR, 'site.json')) || fs.existsSync(path.join(d, DIR, 'tests')) || fs.existsSync(path.join(d, DIR, 'flows'))) return d;
    if (!git && fs.existsSync(path.join(d, '.git'))) git = d;
    const up = path.dirname(d);
    if (up === d) return git;
    d = up;
  }
}

/** A project root sent by a client is used only when it is an absolute path to a folder that exists. */
export function validRoot(p) {
  const s = String(p || '');
  if (!s || !path.isAbsolute(s)) return '';
  try { return fs.statSync(s).isDirectory() ? path.resolve(s) : ''; } catch { return ''; }
}

export const folderOf = (root) => path.join(root, DIR);
const sub = (root, kind) => path.join(folderOf(root), kind);
const read = (f) => { try { const t = fs.readFileSync(f, 'utf8'); return t.length > MAX_FILE ? null : t; } catch { return null; } };
const mdFiles = (dir) => { try { return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort(); } catch { return []; } };

/** The text of a flow, or null. */
export const flowText = (root, name) => read(path.join(sub(root, 'flows'), flowName(name) + '.md'));
/** Every flow as { name: text } (sqiril-test sends this with each test when it runs outside an agent). */
export const flowsMap = (root) => Object.fromEntries(mdFiles(sub(root, 'flows')).map((f) => [f.slice(0, -3), read(path.join(sub(root, 'flows'), f))]).filter(([, t]) => t != null));

/** Every test as { name: text }. */
export const testsMap = (root) => Object.fromEntries(mdFiles(sub(root, 'tests')).map((f) => [f.slice(0, -3), read(path.join(sub(root, 'tests'), f))]).filter(([, t]) => t != null));
export const testNames = (root) => mdFiles(sub(root, 'tests')).map((f) => f.slice(0, -3));
export const testFile = (root, name) => path.join(sub(root, 'tests'), flowName(name) + '.md');
export function testText(root, name) {
  const t = read(testFile(root, name));
  if (t == null) throw new Error(`No test "${name}" in ${path.join(DIR, 'tests')}. There are: ${testNames(root).join(', ') || 'none yet'}.`);
  return t;
}

/** A test as markdown with its flows filled in, ready to run. flows: { name: text } to use instead of the project's own files. */
export function specFor(markdown, root, flows = null) {
  const spec = parseTestMd(markdown);
  return expandFlows(spec, (n) => (flows ? flows[n] ?? null : root ? flowText(root, n) : null));
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text.endsWith('\n') ? text : text + '\n');
  return file;
}

/** Save a test after checking that it reads (and that its flows exist and get their inputs). Returns the file. */
export function saveTest(root, markdown) {
  const spec = specFor(markdown, root);
  const name = flowName(spec.name);
  if (!name) throw new Error('The test title must contain letters or digits.');
  return write(testFile(root, name), markdown.replace(/\r/g, ''));
}

/**
 * Save a flow. It must read as a test (the same sentences), may use {inputs}, has no Expect lines that would stop the Copilot,
 * and gets a front matter with its description and inputs. Returns the file.
 */
export function saveFlow(root, name, markdown, description = '') {
  const n = flowName(name);
  if (!n) throw new Error('Give the flow a name (letters, digits, -).');
  const fm = frontMatter(markdown);
  const inputs = placeholders(fm.body);
  const sample = Object.fromEntries(inputs.map((k) => [k, `sample ${k}`]));
  const others = { ...flowsMap(root), [n]: markdown };
  try { specFor(`# check\n\n1. Do flow ${JSON.stringify(n)}${inputs.map((k, i) => `${i ? ' and' : ' with'} ${k} ${JSON.stringify(sample[k])}`).join('')}\n`, root, others); } catch (e) { throw new Error(`flows/${n}.md: ${e.message.replace(/^step 1 \(Do flow "[^"]+"\): (in the flow, )?/, '')}`); }
  const desc = String(description || fm.meta.description || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!desc) throw new Error('Give the flow a one-line description (what task it does), so the Copilot knows when to use it.');
  const head = ['---', `description: ${desc}`, ...(inputs.length ? [`inputs: ${inputs.join(', ')}`] : []), 'source: project', '---'].join('\n');
  return write(path.join(sub(root, 'flows'), n + '.md'), `${head}\n${fm.body.replace(/\r/g, '').replace(/^\n+/, '')}`);
}

/**
 * Check the whole folder: site.json, every flow and every test. Returns { ok, errors[], warnings[], summary }.
 * Each problem names its file.
 */
export function check(root) {
  const errors = [], warnings = [], dir = folderOf(root);
  if (!fs.existsSync(dir)) return { ok: false, errors: [`There is no ${DIR} folder in ${root}.`], warnings, summary: '' };
  let site = null;
  const sj = read(path.join(dir, 'site.json'));
  if (sj == null) warnings.push('site.json: missing. Without it Sqiril cannot tell which pages the knowledge is for (add "matches", e.g. ["http://localhost:5173/*", "https://myapp.com/*"]).');
  else {
    try { site = JSON.parse(sj); } catch (e) { errors.push(`site.json: not valid JSON (${e.message}).`); }
    if (site) {
      if (!site.name) errors.push('site.json: "name" is required.');
      if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(String(site.id || ''))) errors.push('site.json: "id" is required (letters, digits, dots, dashes), e.g. "myapp.com".');
      const m = Array.isArray(site.matches) ? site.matches : [];
      if (!m.length) errors.push('site.json: "matches" needs at least one address pattern, e.g. "http://localhost:5173/*".');
      for (const g of m) if (!/^https?:\/\//i.test(String(g))) errors.push(`site.json: pattern "${g}" must start with http:// or https://.`);
    }
  }
  if (read(path.join(dir, 'GUIDE.md')) == null) warnings.push('GUIDE.md: missing. A few lines on how the app works (main pages, the words it uses) help the Copilot and whoever writes the next test.');
  const flows = flowsMap(root);
  for (const [n, text] of Object.entries(flows)) {
    const fm = frontMatter(text), at = `flows/${n}.md`;
    if (!fm.meta.description) warnings.push(`${at}: no "description:" in the front matter; the Copilot uses it to know when the flow fits.`);
    const inputs = placeholders(fm.body);
    try { specFor(`# check\n\n1. Do flow "${n}"${inputs.map((k, i) => `${i ? ' and' : ' with'} ${k} "x"`).join('')}\n`, root, flows); } catch (e) { errors.push(`${at}: ${e.message.replace(/^step 1 \(Do flow "[^"]+"\): (in the flow, )?/, '')}`); }
    if (/^\s*(\d+[.)]|[-*])\s+expect\b/im.test(fm.body)) warnings.push(`${at}: has Expect lines. Keep checks in tests, so the Copilot following the flow on the real site is not stopped by one.`);
  }
  const tests = testNames(root);
  for (const n of tests) {
    const at = `tests/${n}.md`;
    const text = read(path.join(sub(root, 'tests'), n + '.md')) ?? '';
    try { const s = specFor(text, root, flows); if (!s.steps.some((x) => x.do === 'expect')) warnings.push(`${at}: no Expect line, so it can only fail when a step cannot be done.`); } catch (e) { errors.push(`${at}: ${e.message}`); continue; }
    const own = parseTestMd(text).steps;
    if (!own.some((x) => x.do === 'flow') && own.filter((x) => !['expect', 'reset_site', 'mock'].includes(x.do)).length >= 5) warnings.push(`${at}: 5 or more steps and no Do flow. Make the task a flow (flow_from_test), so it becomes site knowledge the Copilot can use too.`);
  }
  const summary = `${DIR} in ${root}: ${site?.name ? `"${site.name}" for ${(site.matches || []).join(', ')}; ` : ''}${Object.keys(flows).length} flow(s), ${tests.length} test(s).`;
  return { ok: !errors.length, errors, warnings, summary, site };
}

/** The parts of the folder that make the published site file. */
export const parts = (root) => ({ site: read(path.join(folderOf(root), 'site.json')), guide: read(path.join(folderOf(root), 'GUIDE.md')) || '', flows: flowsMap(root), tests: testsMap(root) });

/**
 * Write <root>/<folder>/.well-known/sqiril.json (folder: the one your site serves as is, e.g. "public"). stats: see buildSiteFile.
 * Returns { file, site }.
 */
export function publish(root, folder, stats = {}) {
  const rel = String(folder || '').replace(/^[/\\]+/, '');
  if (!rel || rel.split(/[/\\]/).includes('..')) throw new Error('Give the folder your site serves as is, inside the project (e.g. "public" or "static").');
  const dir = path.join(root, rel);
  if (!fs.existsSync(dir)) throw new Error(`There is no folder ${rel} in ${root}. Give the folder your site serves as is (e.g. "public").`);
  const site = buildSiteFile(parts(root), stats);
  const file = path.join(dir, ...WELL_KNOWN.split('/').filter(Boolean));
  write(file, JSON.stringify(site, null, 2));
  return { file, site };
}

/**
 * Cut steps of a saved test into a new flow, and use it in the test (see site-file flowFromTest). Both are checked before anything
 * is written. Returns { flowFile, testFile, from, to }.
 */
export function flowFromTest(root, { test, flow, description, inputs, from, to }) {
  const r = cutFlow(testText(root, test), { flow, inputs, from, to });
  if (flowText(root, r.name) != null) throw new Error(`There is already a flow "${r.name}". Pick another name, or use it in the test with Do flow.`);
  const flows = { ...flowsMap(root), [r.name]: r.flowMd };
  try { specFor(r.testMd, root, flows); } catch (e) { throw new Error(`The test would not read with the flow: ${e.message}`); }
  const flowFile = saveFlow(root, r.name, r.flowMd, description);
  try { return { flowFile, testFile: write(testFile(root, test), r.testMd), from: r.from, to: r.to }; } catch (e) { fs.rmSync(flowFile, { force: true }); throw e; }
}
