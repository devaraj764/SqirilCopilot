// What does the Brain hand to the Copilot for a task? Builds one realistic Brain (test/eval/recall-cases.json, "world") and runs the real
// recall() (packages/core/lib/brain/memory.js) on each task, then checks what came back against what a good memory should hand over
// (want), must leave out (avoid) and how many facts it should show at most (maxShown).
//
//   node scripts/recall-eval.mjs                 all tasks
//   node scripts/recall-eval.mjs --only flight   only tasks whose id contains "flight"
//   node scripts/recall-eval.mjs --verbose       also print what was handed over for every task
//   node scripts/recall-eval.mjs --ask           the questions the Copilot asks its memory mid-task, instead of the task starts (add --pick to let a model check)
//   node scripts/recall-eval.mjs --pick          also let a model check the candidates first (the way a real task does):
//                                                SQIRIL_EVAL_PROVIDER=claude-code [SQIRIL_EVAL_MODEL=sonnet], or SQIRIL_EVAL_URL + SQIRIL_EVAL_MODEL + SQIRIL_EVAL_KEY
//
// No model is called: recall() today is rules, names, trigger words and (when installed) meaning. Everything is written to a
// throwaway data folder, never to ~/.sqiril-copilot. Semantic search is off here, so this is the plain-words floor.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(HERE, '..', 'test', 'eval', 'recall-cases.json');
export const loadSet = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));

/** Fill an empty Brain with the world: entities (with aliases), then the facts. Replaced and expired ones go in first so they stay replaced. */
export function buildWorld(world, { mem, db }) {
  db.exec('DELETE FROM relations; DELETE FROM entities WHERE id <> 1; DELETE FROM keywords; DELETE FROM mentions;');
  const ids = {};
  for (const e of world.entities) {
    const r = mem.entity(e.name, e.type || 'thing'), id = r?.id ?? r; ids[e.name] = id;
    if (e.aliases?.length) db.prepare('UPDATE entities SET aliases = ? WHERE id = ?').run(e.aliases.map((a) => String(a).toLowerCase()).join(','), id);
  }
  for (const [name, words] of Object.entries(world.keywords || {})) if (ids[name]) mem.addKeywords(ids[name], words, 'user');
  const put = (r) => mem.relate({ subj: r.subj, pred: r.pred, obj: r.obj || '', objType: r.objType || 'thing', value: r.value || '', text: r.text || '', source: 'user', pinned: r.pinned ? 1 : 0, expires: r.expired ? Date.now() - 1000 : 0 });
  for (const r of world.relations.filter((x) => x.old || x.expired)) put(r);
  for (const r of world.relations.filter((x) => !x.old && !x.expired)) put(r);
  // spread the ages so "recent" means something: the first listed are the most recent, each next one a few hours older
  db.exec(`UPDATE relations SET updated = ${Date.now()} - id * 18000000, created = ${Date.now()} - id * 18000000`);
}

/** One question the Copilot asks its memory in the middle of a task (the search_knowledge tool), scored the same way. */
export async function runAsk(c, { askMemory, pick }) {
  const out = await askMemory(c.question, { pick });
  const lines = out.relations.map((r) => `- ${r.text}`), block = lines.join('\n');
  const missed = c.want.filter((w) => !new RegExp(w, 'i').test(block)), leaked = c.avoid.filter((w) => new RegExp(w, 'i').test(block));
  const found = c.want.length - missed.length, tooMany = lines.length > (c.maxShown ?? 99);
  return { id: c.id, verified: !!out.verified, goal: c.question, shown: lines.length, wanted: c.want.length, found, missed, leaked, tooMany, maxShown: c.maxShown, noise: Math.max(0, lines.length - found), lines, pass: !missed.length && !leaked.length && !tooMany };
}

/** The lines of facts, earlier tasks and saved items in the block recall() made. */
const factLines = (block) => String(block || '').split('\n').filter((l) => l.startsWith('- '));

/** Run one task and score it. */
export async function runTask(c, { recall, pick }) {
  const out = await recall(c.goal, c.host || '', { pick });
  const block = out.block || '', lines = factLines(block);
  const missed = c.want.filter((w) => !new RegExp(w, 'i').test(block));
  const leaked = c.avoid.filter((w) => new RegExp(w, 'i').test(block));
  const tooMany = lines.length > (c.maxShown ?? 99);
  const found = c.want.length - missed.length;
  return { id: c.id, verified: !!out.verified, goal: c.goal, shown: lines.length, wanted: c.want.length, found, missed, leaked, tooMany, maxShown: c.maxShown, noise: Math.max(0, lines.length - found), lines, pass: !missed.length && !leaked.length && !tooMany };
}

export function summarize(results) {
  const want = results.reduce((n, r) => n + r.wanted, 0), found = results.reduce((n, r) => n + r.found, 0), shown = results.reduce((n, r) => n + r.shown, 0);
  return {
    tasks: results.length, passed: results.filter((r) => r.pass).length, wanted: want, found, recall: want ? found / want : 1,
    leaked: results.reduce((n, r) => n + r.leaked.length, 0), overMax: results.filter((r) => r.tooMany).length,
    shown, meanShown: results.length ? shown / results.length : 0,
    precision: shown ? found / shown : 1, // of everything shown, how much was asked for; low means a pile
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  await import(pathToFileURL(path.join(HERE, '..', 'test', 'helpers.mjs')).href); // a throwaway data folder
  const core = (p) => import(pathToFileURL(path.join(HERE, '..', 'packages', 'core', p)).href);
  const [{ getDb }, mem] = await Promise.all([core('lib/base/db.js'), core('lib/brain/memory.js')]);
  const set = loadSet();
  buildWorld(set.world, { mem, db: getDb() });
  let pick;
  const usePick = process.argv.includes('--pick');
  if (usePick) {
    const [settings, { makePick }] = await Promise.all([core('lib/base/settings.js'), core('lib/brain/verify.js')]);
    const KEY = process.env.SQIRIL_EVAL_KEY || '', url = process.env.SQIRIL_EVAL_URL || '', model = process.env.SQIRIL_EVAL_MODEL || '', agent = process.env.SQIRIL_EVAL_PROVIDER || '';
    if (url) await settings.save({ provider: 'api', apiConnections: [{ id: 'eval', name: 'eval', url, model }], apiKeys: { eval: KEY }, apiActive: 'eval' });
    else if (agent) await settings.save({ provider: agent, models: model ? { [agent]: model } : {} });
    else { console.log('--pick needs SQIRIL_EVAL_PROVIDER (a coding agent already signed in) or SQIRIL_EVAL_URL + SQIRIL_EVAL_MODEL + SQIRIL_EVAL_KEY.'); process.exit(2); }
    pick = makePick(settings.load(), { timeoutMs: 60000 });
  }
  const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : '';
  const verbose = process.argv.includes('--verbose');
  const asking = process.argv.includes('--ask');
  const cases = (asking ? set.asks : set.cases).filter((c) => !only || c.id.includes(only));
  console.log(`${cases.length} ${asking ? 'questions' : 'tasks'} · a Brain of ${mem.relations({ limit: 5000 }).length} facts · plain words only (no semantic search) · ${usePick ? 'a model checks the candidates' : 'rules only'}\n`);
  const results = [];
  for (const c of cases) {
    const t0 = Date.now(), r = asking ? await runAsk(c, { askMemory: mem.askMemory, pick }) : await runTask(c, { recall: mem.recall, pick }); r.ms = Date.now() - t0;
    results.push(r);
    const why = [...r.missed.map((m) => `missing: ${m}`), ...r.leaked.map((m) => `should not be there: ${m}`), r.tooMany && `showed ${r.shown} facts, at most ${r.maxShown}`].filter(Boolean);
    console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.id}  (${r.shown} shown${usePick ? `${r.verified ? ', checked' : ', rules only'}, ${(r.ms / 1000).toFixed(1)}s` : ''})${why.length ? '\n        ' + why.join('\n        ') : ''}${verbose ? '\n' + r.lines.map((l) => '          ' + l).join('\n') : ''}`);
  }
  const s = summarize(results);
  console.log(`\n${s.passed}/${s.tasks} passed · wanted facts found ${s.found}/${s.wanted} (${Math.round(s.recall * 100)}%) · should-not-be-there ${s.leaked} · over the limit ${s.overMax} · facts shown per task ${s.meanShown.toFixed(1)} · of what was shown, asked for ${Math.round(s.precision * 100)}%`);
  process.exit(0);
}
