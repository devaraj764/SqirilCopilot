// How accurate is what the Brain learns from a conversation? Runs the real learner (learn.js learnMemory) on the conversations in
// test/eval/memory-cases.json and scores what it kept against what a good memory should keep, should not keep, and how it matches names.
//
//   node scripts/memory-eval.mjs                  the model you set up in a throwaway data folder (see below)
//   node scripts/memory-eval.mjs --only alias     only cases whose id contains "alias"
//
// Model, from the environment (nothing is read from your real settings or keys, and the key is never printed):
//   SQIRIL_EVAL_URL, SQIRIL_EVAL_MODEL, SQIRIL_EVAL_KEY     an OpenAI-compatible Model API
//   SQIRIL_EVAL_PROVIDER (claude-code, codex, gemini...)    a coding agent already signed in on this computer; SQIRIL_EVAL_MODEL optional
// Everything is written to a throwaway data folder, never to ~/.sqiril-copilot.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CASES = path.join(HERE, '..', 'test', 'eval', 'memory-cases.json');

const norm = (t) => String(t ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const snake = (t) => String(t ?? '').toLowerCase().trim().replace(/[\s-]+/g, '_');

/** Run one case: seed the memory, let the learner read the conversation, then score what changed. `core` carries the core's modules. */
export async function runCase(c, { mem, learn, db, ask, settings = {} }) {
  db.exec('DELETE FROM relations; DELETE FROM entities WHERE id <> 1; DELETE FROM keywords; DELETE FROM mentions;');
  for (const e of c.seedEntities || []) { const id = mem.entity(e.name, e.type || 'thing'); if (e.aliases?.length) db.prepare('UPDATE entities SET aliases = ? WHERE id = ?').run(e.aliases.map((a) => String(a).toLowerCase()).join(','), id?.id ?? id); }
  const seedIds = [];
  for (const r of c.seed || []) seedIds.push(mem.relate({ subj: r.subj, pred: r.pred, obj: r.obj || '', value: r.value || '', text: r.text || '', source: 'user', pinned: r.pinned ? 1 : 0 }));
  // what the learner adds is told apart by time, not id: a forgotten fact frees its id and the next one takes it
  db.exec('UPDATE relations SET created = created - 600000, updated = updated - 600000; UPDATE entities SET created = created - 600000, updated = updated - 600000 WHERE id <> 1;');
  const cutoff = Date.now() - 300000;
  let error = '';
  try {
    await learn.learnMemory({ history: c.history || [], goal: c.goal, ok: false, page: { trace: [], sawPrivate: false }, settings, ask });
  } catch (e) { error = String(e.message || e).slice(0, 200); }
  const live = mem.relations({ limit: 2000 });
  const fresh = live.filter((r) => r.created > cutoff);
  const names = db.prepare('SELECT name FROM entities WHERE created > ? AND id <> 1').all(cutoff).map((r) => r.name);
  const blob = [...fresh.map((r) => `${r.subj_name} ${r.pred} ${r.obj_name || ''} ${r.value || ''} ${r.text || ''}`), ...names].join('\n');

  const missed = [];
  for (const x of c.expect || []) {
    const hit = fresh.find((r) => norm(r.subj_name) === norm(x.subj)
      && (!x.obj || norm(r.obj_name) === norm(x.obj) || norm(r.obj_name).includes(norm(x.obj)))
      && (!x.value || new RegExp(x.value, 'i').test(`${r.value || ''} ${r.text || ''} ${r.obj_name || ''}`))
      && (!x.preds?.length || x.preds.includes(snake(r.pred)))
      && (!x.pinned || r.pinned) && (!x.expires || r.expires > 0) && (!x.source || r.source === x.source));
    if (!hit) missed.push(`${x.subj} ${x.preds?.length ? x.preds.join('|') : '…'} ${x.obj || x.value || ''}${x.pinned ? ' [pinned]' : ''}${x.expires ? ' [expires]' : ''}`.trim());
  }
  const forbidHits = (c.forbid || []).filter((f) => new RegExp(f, 'i').test(blob));
  const duplicated = (c.mustNotCreate || []).filter((n) => db.prepare('SELECT 1 FROM entities WHERE lower(name) = ?').get(n.toLowerCase()));
  const notGone = (c.expectGone || []).filter((i) => live.some((r) => r.id === seedIds[i] && r.created <= cutoff));
  let dup = false;
  if (c.noDuplicate) {
    const d = c.noDuplicate;
    dup = live.filter((r) => norm(r.subj_name) === norm(d.subj) && (!d.obj || norm(r.obj_name) === norm(d.obj)) && (!d.value || new RegExp(d.value, 'i').test(`${r.value || ''} ${r.text || ''}`))).length > 1;
  }
  const extras = fresh.length - ((c.expect || []).length - missed.length);
  return { id: c.id, error, expected: (c.expect || []).length, found: (c.expect || []).length - missed.length, missed, forbidHits, duplicated, notGone, dup, extras: Math.max(0, extras), made: fresh.map((r) => `${r.subj_name} ${r.pred} ${r.obj_name || JSON.stringify(r.value)}`),
    pass: !error && !missed.length && !forbidHits.length && !duplicated.length && !notGone.length && !dup };
}

/** Totals for a list of case results. */
export function summarize(results) {
  const exp = results.reduce((n, r) => n + r.expected, 0), found = results.reduce((n, r) => n + r.found, 0);
  return {
    cases: results.length, passed: results.filter((r) => r.pass).length, errors: results.filter((r) => r.error).length,
    recall: exp ? found / exp : 1, expected: exp, found,
    forbidden: results.reduce((n, r) => n + r.forbidHits.length, 0),
    duplicateEntities: results.reduce((n, r) => n + r.duplicated.length, 0),
    notReplaced: results.reduce((n, r) => n + r.notGone.length, 0),
    storedTwice: results.filter((r) => r.dup).length,
    extras: results.reduce((n, r) => n + r.extras, 0),
  };
}

export const loadCases = () => JSON.parse(fs.readFileSync(CASES, 'utf8')).cases;

// ── command line ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const KEY = process.env.SQIRIL_EVAL_KEY || '';
  const hide = (t) => (KEY ? String(t).split(KEY).join('<key>') : String(t));
  await import(pathToFileURL(path.join(HERE, '..', 'test', 'helpers.mjs')).href); // a throwaway data folder
  const core = (p) => import(pathToFileURL(path.join(HERE, '..', 'packages', 'core', p)).href);
  const [{ getDb }, settings, mem, learn, { askJson }] = await Promise.all([core('lib/base/db.js'), core('lib/base/settings.js'), core('lib/brain/memory.js'), core('lib/brain/learn.js'), core('lib/agent/llm.js')]);
  const url = process.env.SQIRIL_EVAL_URL || '', model = process.env.SQIRIL_EVAL_MODEL || '', agent = process.env.SQIRIL_EVAL_PROVIDER || '';
  if (url) await settings.save({ provider: 'api', apiConnections: [{ id: 'eval', name: 'eval', url, model }], apiKeys: { eval: KEY }, apiActive: 'eval' });
  else if (agent) await settings.save({ provider: agent, models: model ? { [agent]: model } : {} });
  else { console.log('Set SQIRIL_EVAL_URL + SQIRIL_EVAL_MODEL + SQIRIL_EVAL_KEY, or SQIRIL_EVAL_PROVIDER (a coding agent already signed in).'); process.exit(2); }
  const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : '';
  const cases = loadCases().filter((c) => !only || c.id.includes(only));
  const cfg = settings.load();
  console.log(`${cases.length} conversations · ${url ? `${new URL(url).host} · ${model}` : `${agent}${model ? ' · ' + model : ''}`}\n`);
  const results = [];
  for (const c of cases) {
    const r = await runCase(c, { mem, learn, db: getDb(), ask: askJson, settings: cfg });
    results.push(r);
    const why = [r.error && `ERROR ${hide(r.error)}`, ...r.missed.map((m) => `missed: ${m}`), ...r.forbidHits.map((f) => `kept what it should not (${f})`), ...r.duplicated.map((n) => `made a new entity “${n}”`), ...r.notGone.map(() => 'old fact not replaced'), r.dup && 'stored twice'].filter(Boolean);
    console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.id}${why.length ? '\n        ' + why.join('\n        ') : ''}${r.pass ? '' : '\n        kept: ' + (r.made.join(' | ') || 'nothing')}`);
  }
  const s = summarize(results);
  console.log(`\n${s.passed}/${s.cases} passed · expected facts found ${s.found}/${s.expected} (${Math.round(s.recall * 100)}%) · kept what it should not ${s.forbidden} · duplicate entities ${s.duplicateEntities} · old fact not replaced ${s.notReplaced} · stored twice ${s.storedTwice} · extra facts ${s.extras}${s.errors ? ` · errors ${s.errors}` : ''}`);
  process.exit(0);
}
