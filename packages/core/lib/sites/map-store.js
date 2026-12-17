// Keeps site maps, learns from every run, and keeps the site's flows in step. The rules are the ones flows already live by:
//  - A map Sqiril generated (source: "generated") is updated by Sqiril, but ONLY after a run that finished (status done), and only with locators that were proved by that run.
//  - A map a person wrote or edited (source: "user") is never rewritten: what the run learned is kept as a SUGGESTION until they accept or dismiss it.
//  - A failed run counts against a map only when the map was at fault (a locator that finds nothing or too much, a page that never reached the expected state).
//    Waiting for the user, an approval that was refused, a budget that ran out and a covered or disabled element are not the map's fault.
//  - A repair found by the AI replaces the target only when it is a steady locator (grade A or B). A weak one (text only) is kept as an alternate. The old target is kept as an alternate too.
//  - An alternate that rescues a step in two finished runs becomes the target: the map follows the site without asking the AI again.
//  - Flows: a map's steps can be written as flow lines, and a changed map PROPOSES the new text through the flow suggestions (accepted or dismissed by the user, with undo), never by overwriting.
// Statistics live in the pack's hidden .health folder (.health/<name>.json), never inside a person's file. applyRun is pure: it takes what was stored and the run's report, and returns what to store.
import fs from 'node:fs';
import path from 'node:path';
import { app } from '../base/app-shim.js';
import { hostKey } from './site-shared.js';
import { validateMap } from './site-map.js';
import { runMap } from './map-runner.js';
import { FAILING_AFTER } from './flow-health.js';
import * as flowHealth from './flow-health.js';
import { proposedFlowText, packDirFor } from './site-packs.js';

export const MAPS_FAULT = new Set(['NO_MATCH', 'TIMEOUT', 'AMBIGUOUS', 'UNSUPPORTED', 'MISMATCH']);
export const PROMOTE_AFTER = 2; // finished runs in which the same alternate rescued a step
const STEADY = new Set(['A', 'B']);
const MAX_ALTERNATES = 5, MAX_HISTORY = 30;

const safe = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 80);
const clone = (x) => JSON.parse(JSON.stringify(x));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Maps live in the site's pack, beside GUIDE.md and flows/: <pack>/maps/<name>.map.json. What Sqiril keeps about them (statistics, waiting suggestions, the map before an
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
export function removeMap({ dir, host, name }) { for (const f of [mapFile(dir, host, name), healthFile(dir, host, name), sugFile(dir, host, name)]) fs.rmSync(f, { force: true }); }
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

// ------------------------------------------------------------------ flows
/** A map's steps as flow lines in the wording flows use, so a flow can follow the map. Lines code can run are written in the runnable forms; the rest are plain sentences (a flow stops there for the model). */
export function mapToFlowSteps(map) {
  const q = (s) => String(s).replace(/["“”]/g, "'");
  const out = [];
  for (const s of map.steps || []) {
    const name = s.label || (s.target && (s.target.name || s.target.text));
    if (s.do === 'navigate') out.push(`Go to ${s.url}`);
    else if (s.do === 'click' && s.who !== 'ai' && name) out.push(`Click "${q(name)}"`);
    else if (s.do === 'type' && s.who !== 'ai' && name) out.push(`Type ${/^\{[a-z][a-z0-9_]*\}$/i.test(s.text) ? s.text : `"${q(s.text)}"`} into "${q(name)}"`);
    else if (s.do === 'select' && name) out.push(`Choose "${q(s.option)}" in the "${q(name)}" list`);
    else if (s.do === 'wait_for' && name) out.push(`Wait until "${q(name)}" shows`);
    else if (s.do === 'ask') out.push(`Ask the user: ${s.question}`);
    else if (s.do === 'confirm') out.push(`Ask the user to approve: ${s.question}`);
    else if (s.do === 'handoff') out.push(`Ask the user to do this themselves: ${s.say}`);
    else out.push(s.goal || s.why || `${s.do} (${s.id})`);
  }
  return out;
}

/** Propose the flow text that matches the map, through the flow suggestions (accept / dismiss / undo are the ones flows already have). Never writes the flow itself. */
export function suggestFlowUpdate({ packPath, flowName, map, note }) {
  const p = proposedFlowText(packPath, flowName, mapToFlowSteps(map), undefined);
  if (!p) return { suggested: false, why: 'the flow could not be read' };
  const stepsOf = (t) => String(t).split('\n').map((l) => /^\s*\d+[.)]\s+(.*)$/.exec(l)).filter(Boolean).map((m) => m[1].trim());
  if (JSON.stringify(stepsOf(p.old)) === JSON.stringify(mapToFlowSteps(map).map((x) => x.trim()))) return { suggested: false, why: 'the flow already says this' };
  if (!flowHealth.canSuggest(packPath, flowName)) return { suggested: false, why: 'a fix is already waiting for this flow, or one was dismissed lately' };
  flowHealth.saveSuggestion(packPath, flowName, { text: p.next, old: p.old, reason: 'adapted', note: note || 'the site map for this task changed', failsAt: 0 });
  return { suggested: true };
}

// ------------------------------------------------------------------ one call: run, learn, keep
/**
 * Run a saved map and learn from it. env is the runner's (navigate, ask, confirm, ai). `flow` ({ packPath, flowName }) names a flow to keep in step.
 * Returns { report, status, changes, suggestion, flow }.
 */
export async function runAndLearn({ dir, host, name, wc, env, inputs, flow, from = 0 }) {
  const stored = loadMap({ dir, host, name });
  if (!stored) throw new Error(`There is no map "${name}" for ${host}.`);
  const report = await runMap(stored, { wc, env, inputs, from });
  const stats = loadStats({ dir, host, name });
  if (report.status === 'invalid') return { report, status: 'invalid', changes: [], suggestion: null, flow: null };
  const res = applyRun(stored, stats, report);
  writeJson(healthFile(dir, host, name), res.stats);
  let flowResult = null;
  if (res.map !== stored) writeJson(mapFile(dir, host, name), res.map);
  if (res.suggestion) writeJson(sugFile(dir, host, name), { at: new Date().toISOString(), note: `${res.changes.length} change${res.changes.length > 1 ? 's' : ''} learned from a finished run`, changes: res.changes, map: res.suggestion.map });
  if (flow && res.changes.length) flowResult = suggestFlowUpdate({ packPath: flow.packPath, flowName: flow.flowName, map: res.suggestion ? res.suggestion.map : res.map, note: 'the site map for this task changed' });
  return { report, status: res.status, changes: res.changes, suggestion: res.suggestion, skipped: res.skipped, flow: flowResult };
}
