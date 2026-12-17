// Keeps site maps and learns from every run. The rules:
//  - A map Sqiril generated (source: "generated") is updated by Sqiril, but ONLY after a run that finished (status done), and only with locators that were proved by that run.
//  - A map a person wrote or edited (source: "user") is never rewritten: what the run learned is kept as a SUGGESTION until they accept or dismiss it.
//  - A failed run counts against a map only when the map was at fault (a locator that finds nothing or too much, a page that never reached the expected state).
//    Waiting for the user, an approval that was refused, a budget that ran out and a covered or disabled element are not the map's fault.
//  - A repair found by the AI replaces the target only when it is a steady locator (grade A or B). A weak one (text only) is kept as an alternate. The old target is kept as an alternate too.
//  - An alternate that rescues a step in two finished runs becomes the target: the map follows the site without asking the AI again.
// Statistics live in the pack's hidden .health folder (.health/<name>.json), never inside a person's file. applyRun is pure: it takes what was stored and the run's report, and returns what to store.
import fs from 'node:fs';
import path from 'node:path';
import { app } from '../base/app-shim.js';
import { hostKey } from './site-shared.js';
import { validateMap } from './site-map.js';
import { runMap } from './map-runner.js';
import { packDirFor, packsRoot } from './site-packs.js';
import { defang } from '../safety/action-guard.js';

export const MAPS_FAULT = new Set(['NO_MATCH', 'TIMEOUT', 'AMBIGUOUS', 'UNSUPPORTED', 'MISMATCH']);
export const PROMOTE_AFTER = 2; // finished runs in which the same alternate rescued a step
export const FAILING_AFTER = 2; // runs in a row that failed through the map's own fault
const STEADY = new Set(['A', 'B']);
const MAX_ALTERNATES = 5, MAX_HISTORY = 30;

const safe = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 80);
const clone = (x) => JSON.parse(JSON.stringify(x));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Maps live in the site's pack, beside GUIDE.md: <pack>/maps/<name>.map.json. What Sqiril keeps about them (statistics, waiting suggestions, the map before an
// accepted suggestion) is in hidden folders of the pack (.health, .suggestions, .prev), which the pack's file list does not show and nothing shares. `dir` is for tests: a
// folder that stands in for the packs folder.
// A site that cannot have a pack (localhost, an address of numbers) keeps its maps in <data>/site-maps/<host>/ instead: a bare folder among the packs would show up as a broken pack.
const hostDir = (dir, host) => (dir ? path.join(dir, hostKey(host) || 'unknown') : packDirFor(host) || path.join(app.getPath('userData'), 'site-maps', hostKey(host) || 'unknown'));
const mapsDir = (dir, host) => path.join(hostDir(dir, host), 'maps');
const mapFile = (dir, host, name) => path.join(mapsDir(dir, host), `${safe(name)}.map.json`);
const healthFile = (dir, host, name) => path.join(hostDir(dir, host), '.health', `${safe(name)}.json`);
const sugFile = (dir, host, name) => path.join(hostDir(dir, host), '.suggestions', `${safe(name)}.json`);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 1) + '\n'); };

// ------------------------------------------------------------------ files
/** Save a map after checking it. `source` says who owns it: "generated" (Sqiril may update it) or "user" (Sqiril only suggests). */
export function saveMap({ dir, host, map, source = 'generated' }) {
  const v = validateMap(map);
  if (!v.ok) throw new Error(`The map is not valid: ${v.errors.slice(0, 3).join(' ')}`);
  if (!['generated', 'user'].includes(source)) throw new Error('source must be "generated" or "user".');
  const old = readJson(mapFile(dir, host, v.map.name), null);
  writeJson(mapFile(dir, host, v.map.name), { ...v.map, source, ...(old?.history ? { history: old.history } : {}) });
  return v.map.name;
}
export const loadMap = ({ dir, host, name }) => readJson(mapFile(dir, host, name), null);
export function listMaps({ dir, host }) {
  try { return fs.readdirSync(mapsDir(dir, host)).filter((f) => f.endsWith('.map.json')).map((f) => f.replace(/\.map\.json$/, '')); } catch { return []; }
}
export function removeMap({ dir, host, name }) { for (const f of [mapFile(dir, host, name), healthFile(dir, host, name), sugFile(dir, host, name), path.join(hostDir(dir, host), '.prev', `${safe(name)}.map.json`)]) fs.rmSync(f, { force: true }); }
export const loadStats = ({ dir, host, name }) => readJson(healthFile(dir, host, name), { runs: 0, ok: 0, failStreak: 0, lastRun: null, lastChange: null, steps: {} });
export const getSuggestion = ({ dir, host, name }) => readJson(sugFile(dir, host, name), null);
export function dismissSuggestion({ dir, host, name }) { fs.rmSync(sugFile(dir, host, name), { force: true }); }
/** Take what Sqiril suggested for a person's map: the map file becomes the suggested map (the earlier one is kept in .prev for undo). */
export function acceptSuggestion({ dir, host, name }) {
  const s = getSuggestion({ dir, host, name }); if (!s) throw new Error('There is no suggestion waiting for this map.');
  const cur = readJson(mapFile(dir, host, name), null);
  if (cur) writeJson(path.join(hostDir(dir, host), '.prev', `${safe(name)}.map.json`), cur);
  writeJson(mapFile(dir, host, name), { ...s.map, source: 'user' });
  fs.rmSync(sugFile(dir, host, name), { force: true });
}

/** Undo an accepted suggestion: the map from before it comes back (the one that was replaced is dropped). */
export function restoreMap({ dir, host, name }) {
  const f = path.join(hostDir(dir, host), '.prev', `${safe(name)}.map.json`);
  const prev = readJson(f, null); if (!prev) throw new Error('There is nothing to undo for this map.');
  writeJson(mapFile(dir, host, name), prev); fs.rmSync(f, { force: true });
}
/**
 * A repaired map (what was done by hand after the map stopped, written as steps). A person's map only gets a suggestion to accept; a map Sqiril made is replaced, with the one
 * before it kept for undo, and it counts as unproven again (the next run decides). Returns 'suggested' or 'replaced'.
 */
export function replaceSteps({ dir, host, name, map, changes, at = new Date().toISOString() }) {
  const stored = loadMap({ dir, host, name }); if (!stored) throw new Error(`There is no map "${name}" for ${host}.`);
  const v = validateMap(map); if (!v.ok) throw new Error(`The repaired map is not valid: ${v.errors[0]}`);
  if (stored.source === 'user') { writeJson(sugFile(dir, host, name), { at, note: 'The map stopped, and the task was finished by hand: here is the map with those steps', changes, map: v.map }); return 'suggested'; }
  writeJson(path.join(hostDir(dir, host), '.prev', `${safe(name)}.map.json`), stored);
  writeJson(mapFile(dir, host, name), { ...v.map, source: 'generated', history: [...(stored.history || []), ...changes.map((c) => ({ at, ...c }))].slice(-MAX_HISTORY) });
  const st = loadStats({ dir, host, name }); st.failStreak = 0; st.lastChange = st.runs; writeJson(healthFile(dir, host, name), st);
  return 'replaced';
}
export const canUndo = ({ dir, host, name }) => fs.existsSync(path.join(hostDir(dir, host), '.prev', `${safe(name)}.map.json`));

// ------------------------------------------------------------------ what a person sees
/** A locator in words: how Sqiril finds the element. */
export function describeBundle(b) {
  if (!b) return 'nothing';
  const parts = [];
  if (b.testid) parts.push(`test id ${b.testid}`);
  if (b.id) parts.push(`id #${b.id}`);
  if (b.role || b.name) parts.push(`${b.role || 'element'}${b.name ? ` "${b.name}"` : ''}`);
  if (b.href) parts.push(`link to ${b.href}`);
  if (b.text && !b.name) parts.push(`text "${b.text}"`);
  if (b.landmark) parts.push(`in ${b.landmark}`);
  if (b.nth != null) parts.push(`number ${Number(b.nth) + 1} of the matches`);
  return parts.join(', ') || 'nothing';
}
const EXPECT_WORDS = (e) => {
  if (!e) return '';
  const out = [];
  if (e.url_contains) out.push(`the address has "${e.url_contains}"`);
  if (e.title_contains) out.push(`the title has "${e.title_contains}"`);
  if (e.text_contains) out.push(`the page says "${e.text_contains}"`);
  if (e.appears) out.push(`${describeBundle(e.appears)} shows`);
  if (e.changed === true && !out.length) out.push('the page changes');
  return out.join(' and ');
};
/** One step as a person reads it. */
export function stepView(step, n) {
  const name = step.label || (step.target && (step.target.name || step.target.text)) || '';
  const q = (x) => `"${String(x == null ? '' : x).replace(/["“”]/g, "'")}"`;
  const val = (t) => (/^\{[a-z][a-z0-9_]*\}$/i.test(String(t)) ? String(t) : q(t));
  let text;
  if (step.who === 'ai') text = `AI step: ${step.goal || step.why || step.do}`;
  else if (step.do === 'navigate') text = `Go to ${step.url}`;
  else if (step.do === 'click') text = `Click ${name ? q(name) : describeBundle(step.target)}`;
  else if (step.do === 'type') text = `Type ${val(step.text)} into ${name ? q(name) : describeBundle(step.target)}${step.submit ? ' and press Enter' : ''}`;
  else if (step.do === 'select') text = `Choose ${q(step.option)} in ${name ? q(name) : describeBundle(step.target)}`;
  else if (step.do === 'check') text = `${step.on === false ? 'Clear' : 'Tick'} ${name ? q(name) : describeBundle(step.target)}`;
  else if (step.do === 'hover') text = `Hover over ${name ? q(name) : describeBundle(step.target)}`;
  else if (step.do === 'focus') text = `Put the cursor in ${name ? q(name) : describeBundle(step.target)}`;
  else if (step.do === 'scroll') text = `Scroll ${step.to === 'top' ? 'to the top of' : step.to === 'bottom' ? 'to the bottom of' : step.to === 'up' ? 'up in' : step.to === 'down' ? 'down in' : 'to'} ${name ? q(name) : describeBundle(step.target)}`;
  else if (step.do === 'tool') text = `The agent does this with its ${step.method} tool: ${step.say}`;
  else if (step.do === 'press') text = `Press ${step.keys}${step.target ? ` in ${name ? q(name) : describeBundle(step.target)}` : ''}`;
  else if (step.do === 'point') text = `Click by position (${Math.round((step.at?.x ?? 0.5) * 100)}%, ${Math.round((step.at?.y ?? 0.5) * 100)}%) inside ${name ? q(name) : describeBundle(step.target)}${step.text ? ' and type ' + val(step.text) : ''}`;
  else if (step.do === 'wait_for') text = `Wait until ${name ? q(name) : describeBundle(step.target)} shows`;
  else if (step.do === 'ask') text = `Ask you: ${step.question}`;
  else if (step.do === 'confirm') text = `Ask you to approve: ${step.question}`;
  else if (step.do === 'handoff') text = `You do this yourself: ${step.say}`;
  else text = `${step.do} (${step.id})`;
  return { n, id: step.id, text, who: step.who || 'code', risk: step.risk || '', optional: !!step.optional, expect: EXPECT_WORDS(step.expect), how: step.target ? describeBundle(step.target) : '', backups: (step.alternates || []).length };
}
const KIND_WORDS = { repair: 'was repaired', 'repair-kept-as-alternate': 'got a backup way to find it', 'promoted-alternate': 'switched to a backup that kept working' };
const changeView = (c) => c.kind === 'replaced-by-hand' ? { step: c.step, text: `${c.step} was replaced by ${c.n || 1} step${c.n > 1 ? 's' : ''} done by hand after the map stopped there` } : ({ step: c.step, text: `${c.step} ${KIND_WORDS[c.kind] || c.kind}: now found by ${describeBundle(c.to)}${c.from ? `; before: ${describeBundle(c.from)}` : ''}` });
/** A saved map as the panel shows it: readable steps, inputs, health, what Sqiril changed, and a waiting suggestion. Null when there is no such map. */
export function viewMap({ dir, host, name }) {
  const m = loadMap({ dir, host, name }); if (!m) return null;
  const st = loadStats({ dir, host, name }), sug = getSuggestion({ dir, host, name });
  return {
    name: m.name, goal: m.goal || '', source: m.source === 'user' ? 'user' : 'generated', health: healthOf(st),
    runs: st.runs, ok: st.ok, failStreak: st.failStreak, lastRun: st.lastRun || null,
    inputs: Object.entries(m.inputs || {}).map(([k, v]) => ({ name: k, ask: v.ask, required: v.required !== false, ...(v.default != null ? { default: v.default } : {}) })),
    steps: (m.steps || []).map((s, i) => stepView(s, i + 1)),
    history: (m.history || []).slice(-5).reverse().map((h) => ({ at: h.at || null, ...changeView(h) })),
    suggestion: sug ? { at: sug.at || null, note: sug.note || '', changes: (sug.changes || []).map(changeView) } : null,
    canUndo: canUndo({ dir, host, name }),
  };
}
/** What the Copilot is told when the operation that fits its task has a saved map of the same name: use the map, not the steps. '' when there is none, or when it keeps failing (then the operation is the better guide). */
export function mapHint({ dir, host, name }) {
  const m = loadMap({ dir, host, name }); if (!m || !Array.isArray(m.steps) || !m.steps.length) return '';
  const st = loadStats({ dir, host, name }); if (healthOf(st) === 'failing') return '';
  const inputs = Object.entries(m.inputs || {}).map(([k, v]) => `{${k}}${v.ask ? ` (${String(v.ask).replace(/\s+/g, ' ').slice(0, 60)})` : ''}`).join(', ');
  return `\n\nThis operation has a saved map, "${m.name}" (${m.steps.length} steps, ${st.runs ? `run ${st.runs} time${st.runs === 1 ? '' : 's'}, ${healthOf(st)}` : 'not run yet'}): it does the whole task in code, with no model turn per step, so it is much faster than following the steps yourself. Call map_run with map "${m.name}"${inputs ? ` and these inputs, filled in from the request (ask the user for any you cannot tell): ${inputs}` : ''} instead of doing the steps one by one. If it stops, it says why and where: do that step yourself as the operation says, then map_run again with from, or finish by hand.`;
}
export const viewMaps = ({ dir, host }) => listMaps({ dir, host }).map((name) => viewMap({ dir, host, name })).filter(Boolean);

// ------------------------------------------------------------------ learning from a run
/** What the run says about the map's health: 'new', 'healthy', 'drifting' (it needed repairing lately), 'failing'. */
export const healthOf = (stats) => (!stats.runs ? 'new' : stats.failStreak >= FAILING_AFTER ? 'failing' : stats.lastChange && stats.lastChange === stats.runs ? 'drifting' : 'healthy');

const lastAttempt = (s) => (s.attempts || []).at(-1) || {};
/** Was this finished-or-not run the map's fault? null when it should not count either way. */
export function blame(report) {
  if (report.status === 'done') return false;
  if (report.status !== 'stopped') return null; // waiting for the user, invalid: not the map's fault
  const failed = (report.steps || []).at(-1);
  if (!failed) return null;
  if (/did not reach the expected state/.test(failed.reason || '')) return true;
  return MAPS_FAULT.has(lastAttempt(failed).code) ? true : null;
}

const promote = (step, bundle, changes, kind, grade, note) => {
  const from = step.target || null;
  step.alternates = [from, ...(step.alternates || [])].filter((b) => b && !same(b, bundle)).slice(0, MAX_ALTERNATES);
  step.target = bundle;
  changes.push({ step: step.id, kind, from, to: bundle, grade, note });
};

/**
 * stored: the map as saved. stats: its sidecar. report: runMap's result. Returns { map, stats, changes, suggestion, status }.
 * `map` is what to save (unchanged for a person's map or an unfinished run); `suggestion` is { map, changes } for a person's map that the run would change.
 */
export function applyRun(stored, stats, report, at = new Date().toISOString()) {
  const st = clone(stats || { runs: 0, ok: 0, failStreak: 0, lastRun: null, lastChange: null, steps: {} });
  st.runs++; st.lastRun = at;
  const fault = blame(report);
  if (report.status === 'done') { st.ok++; st.failStreak = 0; } else if (fault) st.failStreak++;
  for (const s of report.steps || []) {
    const e = (st.steps[s.id] ||= { ok: 0, fail: 0, viaAlt: {} });
    if (s.status === 'ok' || s.status === 'skipped') e.ok++; else if (s.status === 'failed') e.fail++;
  }

  const next = clone(stored), changes = [], skipped = [];
  if (report.status === 'done') {
    const byId = new Map(next.steps.map((s) => [s.id, s]));
    for (const r of report.repairs || []) {
      const step = byId.get(r.id); if (!step) continue;
      if (STEADY.has(r.grade)) { promote(step, r.to, changes, 'repair', r.grade, 'the AI found a steady locator and the run finished'); if (r.label) step.label = String(r.label).slice(0, 80); }
      else { step.alternates = [r.to, ...(step.alternates || [])].filter((b, i, a) => a.findIndex((x) => same(x, b)) === i).slice(0, MAX_ALTERNATES); changes.push({ step: step.id, kind: 'repair-kept-as-alternate', from: step.target || null, to: r.to, grade: r.grade, note: 'a weak locator (text only) is kept as an alternate, not made the target' }); }
    }
    // An alternate that keeps rescuing a step becomes the target without asking the AI again.
    for (const s of report.steps || []) {
      const a = lastAttempt(s), step = byId.get(s.id);
      if (!step || s.status !== 'ok' || a.code !== 'OK' || !Number.isInteger(a.loc) || a.loc < 1) continue;
      const e = st.steps[s.id]; e.viaAlt[a.loc] = (e.viaAlt[a.loc] || 0) + 1;
      if (e.viaAlt[a.loc] >= PROMOTE_AFTER && step.alternates[a.loc - 1]) { promote(step, step.alternates[a.loc - 1], changes, 'promoted-alternate', '', `an alternate rescued this step in ${e.viaAlt[a.loc]} finished runs`); e.viaAlt = {}; }
    }
  } else if ((report.repairs || []).length) skipped.push('the run did not finish, so what the AI found was not kept');

  // What was learned came from the page and the AI: it must still make a valid map, or it is dropped.
  if (changes.length) {
    const v = validateMap(next);
    if (v.ok) next.steps = v.map.steps;
    else { changes.length = 0; skipped.push(`what was learned did not make a valid map (${v.errors[0]}), so it was not kept`); }
  }
  let suggestion = null, map = stored;
  if (changes.length) {
    if (stored.source === 'user') suggestion = { map: next, changes };
    else { next.history = [...(stored.history || []), ...changes.map((c) => ({ at, ...c }))].slice(-MAX_HISTORY); map = next; st.lastChange = st.runs; }
  }
  return { map, stats: st, changes, suggestion, skipped, status: healthOf(st) };
}

// ------------------------------------------------------------------ one call: run, learn, keep
/**
 * Run a saved map and learn from it. env is the runner's (navigate, ask, confirm, ai).
 * Returns { report, status, changes, suggestion, skipped }.
 */
export async function runAndLearn({ dir, host, name, wc, env, inputs, from = 0 }) {
  const stored = loadMap({ dir, host, name });
  if (!stored) throw new Error(`There is no map "${name}" for ${host}.`);
  const report = await runMap(stored, { wc, env, inputs, from });
  const stats = loadStats({ dir, host, name });
  if (report.status === 'invalid') return { report, status: 'invalid', changes: [], suggestion: null };
  const res = applyRun(stored, stats, report);
  writeJson(healthFile(dir, host, name), res.stats);
  if (res.map !== stored) writeJson(mapFile(dir, host, name), res.map);
  if (res.suggestion) writeJson(sugFile(dir, host, name), { at: new Date().toISOString(), note: `${res.changes.length} change${res.changes.length > 1 ? 's' : ''} learned from a finished run`, changes: res.changes, map: res.suggestion.map });
  return { report, status: res.status, changes: res.changes, suggestion: res.suggestion, skipped: res.skipped };
}

/**
 * The saved maps that fit a request, chosen by code (the words of the request against each map's name, goal and site), as a block for the agent's first message.
 * The agent does not have to think of calling map_list: a map that fits is put in front of it, with what to do. Healthy maps only, at most three.
 * `dir` is for tests: a folder that stands in for the packs folder.
 */
export function mapsForGoal(goal, { dir } = {}) {
  const words = new Set(String(goal || '').toLowerCase().match(/[a-z0-9]{3,}/g) || []);
  if (!words.size) return '';
  const root = dir || packsRoot();
  let hosts = []; try { hosts = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name); } catch { return ''; }
  const found = [];
  for (const host of hosts) {
    const label = host.split('.').filter((w) => !['www', 'web', 'com', 'org', 'net', 'app', 'io', 'co'].includes(w)).join(' ');
    const siteHit = label.split(' ').some((w) => w.length >= 3 && words.has(w));
    for (const name of listMaps({ dir, host })) {
      const m = loadMap({ dir, host, name }); if (!m) continue;
      if (loadStats({ dir, host, name }).failStreak >= FAILING_AFTER) continue; // one that keeps failing is not put forward
      const own = new Set(`${m.name} ${m.goal || ''}`.toLowerCase().match(/[a-z0-9]{3,}/g) || []);
      let overlap = 0; for (const w of own) if (words.has(w) && !['the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'your', 'you', 'please'].includes(w)) overlap++;
      if (overlap >= 2 || (siteHit && overlap >= 1)) found.push({ host, m, score: overlap + (siteHit ? 2 : 0) });
    }
  }
  found.sort((a, b) => b.score - a.score);
  const lines = found.slice(0, 3).map(({ host, m }) => {
    const inputs = Object.entries(m.inputs || {}).map(([k, v]) => `{${k}}${v.ask ? ` (${String(v.ask).slice(0, 60)})` : ''}`).join(', ');
    return `- ${defang(host)}: map_run name="${defang(m.name)}"${m.goal ? ` — ${defang(String(m.goal).slice(0, 100))}` : ''}${inputs ? `; inputs: ${defang(inputs)}` : ''}`;
  });
  return lines.length ? `\n\n<saved_maps>\nSqiril has saved maps that fit this task. A map runs its steps in code, with no model turn per step, so try it BEFORE doing the task by hand: open the site if the tab is not on it, then call map_run with the name and the inputs it needs, filled from the request. If it stops, it says where and why: finish from there by hand.\n${lines.join('\n')}\n</saved_maps>` : '';
}
