// Makes a site map by doing the task once with a planner (the AI) and writing down what really happened, from the start to the end.
// Code does the looking and the doing; the planner only DECIDES. Each turn:
//   1. code lists what is on the page, numbered, with real identifiers (candidates.js);
//   2. the planner (env.plan) answers with a number and what to do: click 7, type "..." into 3, select, ask the user, hand over, done;
//   3. code builds locator bundles for that element, PROVES each one with resolve (it must find that same element), and keeps the best as the target and
//      the others as alternates, so the map can survive a change that breaks one identifier;
//   4. code does it (act.js), then looks again and writes down what changed (the address, the title, a new heading) as the step's expectation.
// The planner never writes a selector and never runs anything. A risky step (the planner says so, or the name sounds risky) is written into the map but NOT done unless
// the user approves (env.confirm). A password or card field becomes a handoff step: Sqiril never types it. A typed value the planner names as an input ("query") becomes a
// {placeholder}, with the question to ask for it. The map is checked with validateMap, then replayed by the runner with no AI and nobody to ask: a map that cannot run
// by itself is returned as a draft, with the reason.
//   env.navigate(url)   env.plan(ctx) -> decision   env.confirm?({step, question, reason})   env.ask?(q)   env.fetchHtml?(url) -> raw html (marks ssr / csr)
//   decision: { do: 'click'|'type'|'select', pick, text?|option?, input?, question?, why?, goal?, risk?, optional?, on_fail? } | { do: 'navigate', url }
//           | { do: 'ask', input, question } | { do: 'confirm', question } | { do: 'handoff', say } | { do: 'done', summary? } | { do: 'stop', reason }
import { pageLimits, limitsText } from '../browser/limits.js';
import { listCandidates, formatCandidates, bundlesFor } from '../browser/candidates.js';
import { resolveElement, resolveScript, normalize } from '../browser/resolve.js';
import { actElement } from '../browser/act.js';
import { validateMap, riskOf, renderKind } from './site-map.js';
import { runMap } from './map-runner.js';
import { pressKeys } from '../browser/input.js';

const WAIT = 1500;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sig = (l) => `${l.url}|${l.title}|${(l.items || []).map((x) => `${x.role}:${x.name}:${x.landmark}`).join('\n')}`;
/** The list once the page has stopped changing: a page that draws its results a moment after a click is looked at when they are there (two looks 250 ms apart agree, at most about 2 s). It is slow on purpose: exploring happens once per map, and a faster poll looked before a page that draws 300 ms after a click had drawn it). */
async function settledList(wc) {
  let prev = await listCandidates(wc);
  for (let i = 0; i < 8; i++) { await sleep(250); const cur = await listCandidates(wc); if (sig(cur) === sig(prev)) return cur; prev = cur; }
  return prev;
}
const slug = (s) => String(s || 'task').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'task';

export async function explore({ goal, start, host = '', name, wc, env, maxSteps = 25, verify = true } = {}) {
  if (!wc || !env || typeof env.plan !== 'function') throw new Error('explore needs wc and env.plan.');
  const steps = [], inputs = {}, used = {}, notes = [], history = [];
  let n = 0, badTurns = 0, stoppedBefore = null, incomplete = false, firstRisky = null; // firstRisky: the first step with an effect, done or not: checking the map stops there, so nothing is done twice
  const id = (base) => { let k = slug(base), i = 2; const have = new Set(steps.map((s) => s.id)); while (have.has(k)) k = `${slug(base)}-${i++}`; return k; };
  const htmlFor = new Map();
  const renderOf = async (url, bundle) => {
    if (!env.fetchHtml) return undefined;
    const key = String(url).split('#')[0];
    if (!htmlFor.has(key)) htmlFor.set(key, await env.fetchHtml(key).catch(() => null));
    const k = renderKind(htmlFor.get(key), bundle);
    return k === 'unknown' ? undefined : k;
  };

  if (start) { await env.navigate(start); steps.push({ id: id('open'), do: 'navigate', url: start }); }

  for (let turn = 0; turn < maxSteps; turn++) {
    const before = await settledList(wc);
    const lim = await pageLimits(wc).catch(() => null);
    const decision = await env.plan({ limits: lim ? limitsText(lim) : '', goal, url: before.url, title: before.title, page: formatCandidates(before), candidates: before.items, history: history.slice(-12), turn });
    if (!decision || decision.do === 'stop') { notes.push(decision?.reason || 'the planner stopped'); incomplete = true; break; }
    if (decision.do === 'done') break;

    if (decision.do === 'navigate') {
      try { await env.navigate(String(decision.url)); } catch (e) { history.push({ failed: 'navigate', why: String(e.message).slice(0, 100) }); continue; }
      steps.push({ id: id('open'), do: 'navigate', url: String(decision.url) }); history.push({ did: 'navigate', url: decision.url }); continue;
    }
    if (decision.do === 'ask') {
      const key = String(decision.input || '').toLowerCase();
      const a = env.ask ? await env.ask({ kind: 'input', input: key, question: decision.question }) : null;
      if (a == null) { notes.push(`needs the user: ${decision.question}`); incomplete = true; break; }
      used[key] = String(a); steps.push({ id: id(`ask-${key}`), do: 'ask', input: key, question: String(decision.question) }); history.push({ did: 'ask', input: key }); continue;
    }
    if (decision.do === 'confirm') { steps.push({ id: id('confirm'), do: 'confirm', question: String(decision.question) }); history.push({ did: 'confirm' }); continue; }
    if (decision.do === 'handoff') {
      const a = env.ask ? await env.ask({ kind: 'handoff', question: decision.say, choices: ['done', 'cancel'] }) : null;
      steps.push({ id: id('handoff'), do: 'handoff', say: String(decision.say) });
      if (a !== 'done') { notes.push('the user has to do a step by hand before this can go on'); incomplete = true; break; }
      history.push({ did: 'handoff' }); continue;
    }
    if (decision.do === 'press' && decision.pick == null) { // real keys to whatever has the cursor now
      const keys = String(decision.keys || '').trim();
      if (!/^[\w+\- ]{1,120}$/.test(keys)) { history.push({ failed: 'press', why: 'keys must look like Enter, Escape or "Down Down Enter"' }); if (++badTurns > 3) { incomplete = true; break; } continue; }
      const ps = { id: id('press'), do: 'press', keys };
      const why = riskOf(ps, null);
      if (why) { ps.risk = decision.risk || 'posts'; firstRisky ||= ps.id; const ok = env.confirm ? await env.confirm({ step: ps.id, question: `Press ${keys} for real while writing the map? (${why})`, reason: why }) : false; if (ok !== true) { steps.push(ps); stoppedBefore = ps.id; incomplete = true; notes.push(`stopped before "${ps.id}": ${why}. The step is in the map, not done.`); break; } }
      await pressKeys(wc, keys, { noFocus: true }); steps.push(ps); history.push({ did: 'press', keys }); continue;
    }
    if (!['click', 'type', 'select', 'check', 'hover', 'scroll', 'press'].includes(decision.do)) { history.push({ failed: String(decision.do), why: 'not an action I know' }); if (++badTurns > 3) { incomplete = true; notes.push('the planner kept giving unusable answers'); break; } continue; }

    // An element step.
    const c = before.items.find((x) => x.n === Number(decision.pick));
    if (!c || c.heading) { history.push({ failed: decision.do, why: `there is no usable element number ${decision.pick}` }); if (++badTurns > 3) { incomplete = true; notes.push('the planner kept choosing elements that are not there'); break; } continue; }
    if (c.secret) {
      const say = `Fill in the "${c.name || 'secret'}" field yourself in the tab (Sqiril never types passwords or card details), then say done.`;
      const a = env.ask ? await env.ask({ kind: 'handoff', question: say, choices: ['done', 'cancel'] }) : null;
      steps.push({ id: id(`handoff-${c.name}`), do: 'handoff', say });
      if (a !== 'done') { notes.push('a password or card field needs the user'); incomplete = true; break; }
      history.push({ did: 'handoff', name: c.name }); continue;
    }
    if (c.limit) { history.push({ failed: decision.do, why: `"${c.name}" is ${c.limit === 'file-input' ? 'a file input: code cannot choose files, use the upload tool or hand over' : 'not something code can act on'}` }); notes.push(`"${c.name}" needs another tool (${c.limit}); it is not in the map`); if (++badTurns > 3) { incomplete = true; break; } continue; }
    if (c.disabled) { history.push({ failed: decision.do, why: `"${c.name}" is disabled` }); if (++badTurns > 3) { incomplete = true; break; } continue; }

    // Locators for it, each proved to find THIS element, steadiest first.
    const proven = [];
    for (const { bundle, grade } of bundlesFor(c, before.items)) {
      let r = null, same = false;
      try {
        r = await wc.executeJavaScript(resolveScript(normalize(bundle), { keep: true }));
        same = !!(r && r.ok) && await wc.executeJavaScript(`window.__sqiril_found === window.__sqiril_cands[${c.n - 1}]`); // the very element that was listed, not a look-alike
      } catch { /* not proven */ }
      if (same) proven.push({ bundle, grade: r.grade || grade });
    }
    if (!proven.length) { history.push({ failed: decision.do, why: `no stable locator for "${c.name}" could be proved` }); if (++badTurns > 3) { incomplete = true; notes.push('no stable locator could be proved'); break; } continue; }
    const [primary, ...rest] = proven;

    const step = { id: id(`${decision.do}-${c.name || c.role}`), do: decision.do, target: primary.bundle, alternates: rest.slice(0, 3).map((x) => x.bundle), ...(c.name ? { label: c.name.slice(0, 80) } : {}) };
    if (decision.goal) step.goal = String(decision.goal).slice(0, 300);
    if (decision.why) step.why = String(decision.why).slice(0, 300);
    if (decision.optional) step.optional = true;
    if (decision.on_fail) step.on_fail = decision.on_fail;
    let action = { kind: 'click' };
    if (decision.do === 'check') { step.on = decision.on !== false; action = { kind: 'check', on: step.on }; }
    else if (decision.do === 'hover') action = { kind: 'hover' };
    else if (decision.do === 'scroll') { step.to = ['top', 'bottom', 'up', 'down', 'into-view'].includes(decision.to) ? decision.to : 'into-view'; action = { kind: 'scroll', to: step.to }; }
    else if (decision.do === 'press') { step.keys = String(decision.keys || '').trim(); action = { kind: 'focus' }; }
    if (decision.do === 'type') {
      const key = decision.input ? String(decision.input).toLowerCase().replace(/[^a-z0-9_]/g, '_') : '';
      step.text = key ? `{${key}}` : String(decision.text ?? '');
      if (key) { inputs[key] = { ask: String(decision.question || `What should go in "${c.name}"?`).slice(0, 200) }; used[key] = String(decision.text ?? ''); }
      action = { kind: 'type', text: String(decision.text ?? '') };
    } else if (decision.do === 'select') {
      const key = decision.input ? String(decision.input).toLowerCase().replace(/[^a-z0-9_]/g, '_') : '';
      step.option = key ? `{${key}}` : String(decision.option ?? '');
      if (key) { inputs[key] = { ask: String(decision.question || `Which "${c.name}"?`).slice(0, 200) }; used[key] = String(decision.option ?? ''); }
      action = { kind: 'select', option: String(decision.option ?? '') };
    }
    const render = await renderOf(before.url, primary.bundle); if (render) step.render = render;

    // Risk: written into the map, and not done without the user's approval.
    const why = riskOf({ do: decision.do, risk: decision.risk, label: c.name, keys: step.keys }, primary.bundle);
    if (why) {
      step.risk = decision.risk || 'changes';
      firstRisky ||= step.id;
      const ok = env.confirm ? await env.confirm({ step: step.id, question: `Do "${c.name}" for real while writing the map? (${why})`, reason: why }) : false;
      if (ok !== true) { steps.push(step); stoppedBefore = step.id; incomplete = true; notes.push(`stopped before "${step.id}": ${why}. The step is in the map, not done.`); break; }
    }

    const done = await actElement(wc, { ...primary.bundle, wait: WAIT }, action);
    if (done.ok && decision.do === 'press') { await pressKeys(wc, step.keys, { noFocus: true }); await sleep(100); }
    if (!done.ok) { history.push({ failed: decision.do, name: c.name, code: done.code }); if (++badTurns > 3) { incomplete = true; notes.push(`kept failing: ${done.code}`); break; } continue; }

    // What the page did, as this step's expectation: only things that can be stable.
    const after = await settledList(wc);
    const expect = {};
    try {
      const a = new URL(before.url), b = new URL(after.url);
      if (a.pathname !== b.pathname) expect.url_contains = b.pathname.split('/').filter(Boolean).pop() || b.pathname;
      else if (a.hash !== b.hash && b.hash) expect.url_contains = b.hash;
    } catch { /* an address that does not parse says nothing */ }
    if (after.title && after.title !== before.title) expect.title_contains = after.title.slice(0, 60);
    const seen = new Set(before.items.filter((x) => x.heading).map((x) => x.name));
    const fresh = after.items.find((x) => x.heading && x.name && !seen.has(x.name));
    if (fresh) { const r = await resolveElement(wc, { role: fresh.role, name: fresh.name }).catch(() => null); if (r && r.ok) expect.appears = { role: fresh.role, name: fresh.name }; }
    if (!Object.keys(expect).length && done.changed) expect.changed = true;
    if (Object.keys(expect).length) step.expect = expect;
    steps.push(step); n++; badTurns = 0;
    history.push({ did: decision.do, name: c.name, now: after.title });
  }

  const renders = steps.map((s) => s.render).filter(Boolean);
  const map = { version: 1, name: name || goal || 'task', host, ...(renders.length && renders.every((r) => r === renders[0]) ? { render: renders[0] } : {}), inputs, steps, source: 'generated' };
  const v = validateMap(map);
  if (!v.ok) return { ok: false, errors: v.errors, map, notes };
  const out = { ok: true, map: { ...v.map, source: 'generated' }, notes, incomplete, ...(stoppedBefore ? { stoppedBefore } : {}), verified: false };
  if (!verify || !env.navigate || !steps.length) return out;

  // Prove it: run the map again by code alone, with nobody to ask and no AI. A map that needs help to run is a draft, and says why.
  // Nobody can approve here (no confirm): the replay stops at the first risky step, so a purchase the user approved while exploring is not made a second time.
  const replay = await runMap(v.map, { wc, env: { navigate: env.navigate }, inputs: used });
  out.replay = { status: replay.status, reason: replay.reason, stoppedAt: replay.stoppedAt, steps: replay.steps.length };
  out.verified = replay.status === 'done' ? true : firstRisky && replay.status === 'needs_user' && replay.stoppedAt === firstRisky ? 'up-to-the-risky-step' : false;
  if (out.verified === false) notes.push(`the map did not run by itself when replayed (${replay.status}${replay.reason ? ': ' + replay.reason : ''}), so it is a draft`);
  out.inputsUsed = used;
  return out;
}
