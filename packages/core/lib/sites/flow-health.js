// How well each flow is doing, for every flow in a pack (learned, written, recorded or imported), and the fixes proposed for it.
// Plain fs, no other Sqiril module, so it is easy to test.
//
// Three things live here:
//  1. Observations: what the copilot reports DURING a run with the flow_report tool (a step did not match the page and it adapted,
//     or the flow failed, and why). They are the evidence a repair is written from, and they say whether a failure was the flow's
//     fault at all (a sign-in wall, a CAPTCHA, a site that was down or a user who stopped the run say nothing about the flow).
//  2. Health: the last runs of each flow, kept in <pack>/.health.json. Only a run where the flow itself was at fault counts against it.
//  3. Suggestions: a repaired version of a flow the user owns, kept in <pack>/.suggestions/<flow>.json until they accept or dismiss
//     it. Sqiril never rewrites a flow a person wrote. The earlier text is kept in <pack>/.prev/ so an accepted fix can be undone.
import fs from 'node:fs';
import path from 'node:path';

export const CAUSES = ['flow', 'login', 'blocked', 'site', 'user', 'other'];
/** Causes that say nothing about the flow: the run is not counted for or against it. */
export const NOT_THE_FLOWS_FAULT = new Set(['login', 'blocked', 'site', 'user', 'other']);
export const MAX_RUNS = 12;
export const FAILING_AFTER = 2; // flow-caused failed runs in a row
const SUGGEST_PAUSE = 7 * 24 * 3600 * 1000; // after "Dismiss", do not propose a fix for the same step again for a week

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 1) + '\n'); };
const safeName = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 80);

// ---- 1. Observations: this run only, in memory ----
const obs = []; // { flow, step, outcome: 'adapted' | 'failed', cause, saw, did, url }
export const resetObservations = () => { obs.length = 0; };
export const observations = (flow) => obs.filter((o) => !flow || o.flow === flow);

/**
 * The copilot's report on a step of a flow. outcome: adapted (the step did not match the page, it found another way and went on)
 * or failed (it could not do the step and gave up the flow). cause: why, when it failed (default flow: the steps no longer fit the page).
 */
export function report({ flow, step, outcome, cause, saw, did, url }) {
  const f = safeName(flow);
  if (!f) throw new Error('flow is required');
  const o = outcome === 'failed' ? 'failed' : 'adapted';
  const c = CAUSES.includes(cause) ? cause : 'flow';
  const item = { flow: f, step: Math.max(0, Math.floor(Number(step) || 0)), outcome: o, cause: o === 'failed' ? c : 'flow', saw: clip(saw, 300), did: clip(did, 300), url: clip(url, 200) };
  // The same step reported twice keeps the later report.
  const i = obs.findIndex((x) => x.flow === f && x.step === item.step && x.outcome === item.outcome);
  if (i >= 0) obs[i] = item; else obs.push(item);
  if (obs.length > 60) obs.shift();
  return item;
}

/**
 * What this run says about one flow. runOk: the run ended without "[not done]".
 *  skip: the failure was not the flow's fault (do not count the run at all)
 *  ok: false when the copilot gave up on the flow, even if it then finished the task another way
 *  adapted: steps it had to work around (the flow's text has drifted from the page)
 */
export function verdict(flow, runOk) {
  const mine = observations(flow);
  const failed = mine.filter((o) => o.outcome === 'failed');
  const external = failed.find((o) => NOT_THE_FLOWS_FAULT.has(o.cause));
  const own = failed.filter((o) => !NOT_THE_FLOWS_FAULT.has(o.cause));
  const adapted = mine.filter((o) => o.outcome === 'adapted');
  if (external && !own.length) return { skip: true, ok: false, cause: external.cause, note: external.saw, adapted: [], failsAt: 0 };
  if (own.length) return { skip: false, ok: false, cause: 'flow', note: own[0].saw || own[0].did, adapted, failsAt: own[0].step, taskDone: runOk };
  return { skip: false, ok: !!runOk, cause: runOk ? '' : 'flow', note: adapted[0]?.saw || '', adapted, failsAt: adapted[0]?.step || 0 };
}

// ---- 2. Health: the last runs of each flow ----
const healthFile = (dir) => path.join(dir, '.health.json');
const load = (dir) => readJson(healthFile(dir), { flows: {} });

/** Add one run to a flow's record. run: { ok, failsAt, note, cause, adapted: [{step, saw, did}], taskDone }. Skipped runs are not stored. */
export function record(dir, flow, run) {
  if (run.skip) return summary(dir, flow);
  const h = load(dir), f = safeName(flow);
  const cur = h.flows[f] || { runs: [] };
  cur.runs = [...cur.runs, {
    at: new Date().toISOString(), ok: !!run.ok, failsAt: run.failsAt || 0, note: clip(run.note, 200), taskDone: run.taskDone === true,
    adapted: (run.adapted || []).slice(0, 4).map((a) => ({ step: a.step, saw: clip(a.saw, 200), did: clip(a.did, 200) })),
  }].slice(-MAX_RUNS);
  h.flows[f] = cur;
  writeJson(healthFile(dir), h);
  return summary(dir, flow);
}

/**
 * healthy: the last run worked and needed no workaround
 * drifting: it works, but the last runs had to work around steps that no longer match the page (a fix is worth proposing)
 * failing: it failed in the last FAILING_AFTER runs in a row, or failed once and has not worked since
 * new: no run counted yet
 */
export function summary(dir, flow) {
  const f = load(dir).flows[safeName(flow)];
  const runs = f?.runs || [];
  if (!runs.length) return { state: 'new', runs: 0, okRuns: 0, failStreak: 0, note: '', failsAt: 0, lastOk: '', lastFail: '', pausedUntil: Number(f?.pausedUntil) || 0 };
  let streak = 0;
  for (let i = runs.length - 1; i >= 0 && !runs[i].ok; i--) streak++;
  const last = runs[runs.length - 1];
  const state = !last.ok ? 'failing' : last.adapted?.length ? 'drifting' : 'healthy';
  const lastBad = [...runs].reverse().find((r) => !r.ok || r.adapted?.length);
  return {
    state, runs: runs.length, okRuns: runs.filter((r) => r.ok).length, failStreak: streak,
    note: lastBad?.note || lastBad?.adapted?.[0]?.saw || '', failsAt: lastBad?.failsAt || lastBad?.adapted?.[0]?.step || 0,
    lastOk: [...runs].reverse().find((r) => r.ok)?.at || '', lastFail: [...runs].reverse().find((r) => !r.ok)?.at || '',
    pausedUntil: Number(f.pausedUntil) || 0,
  };
}

/** After a repair is accepted (or the flow is replaced), earlier runs say nothing about the new text. */
export function forget(dir, flow) {
  const h = load(dir), f = safeName(flow);
  if (h.flows[f]) { delete h.flows[f]; writeJson(healthFile(dir), h); }
}

export function removeFlow(dir, flow) {
  forget(dir, flow);
  fs.rmSync(path.join(dir, '.suggestions', `${safeName(flow)}.json`), { force: true });
}

// ---- 3. Suggestions: a repaired flow the user decides on ----
const sugFile = (dir, flow) => path.join(dir, '.suggestions', `${safeName(flow)}.json`);

/** Should a fix be proposed now? Not when one is waiting, or the user dismissed one lately. */
export function canSuggest(dir, flow) {
  if (fs.existsSync(sugFile(dir, flow))) return false;
  const s = summary(dir, flow);
  return !(s.pausedUntil && Date.now() < s.pausedUntil);
}

/** s: { text (the whole new flow file), note, failsAt, reason: 'failed' | 'adapted', old (the text it would replace) }. */
export function saveSuggestion(dir, flow, s) {
  writeJson(sugFile(dir, flow), { at: new Date().toISOString(), reason: s.reason === 'adapted' ? 'adapted' : 'failed', note: clip(s.note, 200), failsAt: s.failsAt || 0, text: String(s.text), old: String(s.old ?? '') });
}
export const getSuggestion = (dir, flow) => readJson(sugFile(dir, flow), null);
export function dismissSuggestion(dir, flow) {
  fs.rmSync(sugFile(dir, flow), { force: true });
  const h = load(dir), f = safeName(flow);
  h.flows[f] = { runs: [], ...(h.flows[f] || {}), pausedUntil: Date.now() + SUGGEST_PAUSE };
  writeJson(healthFile(dir), h);
}
export const clearSuggestion = (dir, flow) => fs.rmSync(sugFile(dir, flow), { force: true });

/** Keep the text a flow had before a fix, so the fix can be undone. */
export function keepPrevious(dir, flow, text) {
  const f = path.join(dir, '.prev', `${safeName(flow)}.md`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, String(text));
}
export const getPrevious = (dir, flow) => { try { return fs.readFileSync(path.join(dir, '.prev', `${safeName(flow)}.md`), 'utf8'); } catch { return null; } };
