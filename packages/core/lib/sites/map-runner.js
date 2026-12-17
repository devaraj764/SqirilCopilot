// Runs a site map (site-map.js) on a page. Code does every step it can; the AI and the user are asked only where the map says so or where a step fails.
// The page is reached through `wc` (anything with executeJavaScript, like the page tools use). Everything else comes in through `env`, so this file knows no browser,
// no model and no chat window:
//   env.navigate(url)          open an address and wait for it to load (required for a navigate step)
//   env.ask({ kind, question, choices?, input? })  -> string | null    ask the user; null means there is nobody to ask right now
//   env.confirm({ step, question, reason }) -> true | false | null     approval for a risky step; null means nobody to ask
//   env.ai({ step, code, candidates, page, limits, url, title, answer? }) -> { bundle } | { ask } | { skip } | { use, why } | { stop, reason } | null
//     `use` names another way in (see browser/limits.js METHODS) for something locators cannot reach; it is accepted only if this page really has such a limit.
//   env.sleep(ms), env.now()   (for tests)
// Where code cannot go (a canvas, a frame, a file input, a rich editor, a captcha) the run stops with status 'handover' and says which tool is the way in; the agent that
// called the runner does that step by hand and runs again from `after`. A captcha always goes to the user. What the AI can do is narrow on purpose: it may only CHOOSE a locator (or ask the user a question, skip an optional step, name another way in, or stop). The click or typing is still done by
// code, through the same checks as every other step: a risky step still asks the user, a password or card field is still refused.
// An action is never repeated once it has happened. Retries cover only the failures that come BEFORE acting (not there yet, covered, replaced, hidden, disabled).
// Self-repair is reported, not saved: `repairs` lists the locators the AI found, for the caller to keep after a run that succeeded.
import { validateMap, fillText, fillBundle, riskOf } from './site-map.js';
import { actElement } from '../browser/act.js';
import { resolveElement } from '../browser/resolve.js';
import { scoutPage } from '../browser/scout.js';
import { pageLimits, limitsText, METHODS, METHOD_TOOLS } from '../browser/limits.js';
import { clickAt, pressKeys, typeKeys } from '../browser/input.js';

const STATE = `(() => ({ url: location.href, title: document.title, text: (document.body ? document.body.innerText : '').slice(0, 200000) }))()`;
const RETRYABLE = new Set(['STALE', 'COVERED', 'HIDDEN', 'DISABLED']); // failures that happen before anything is done, so trying again is safe
const MOVE_ON = new Set(['NO_MATCH', 'AMBIGUOUS', 'TIMEOUT']); // not found as written: try the next locator
const WAIT = { ssr: 500, csr: 3000, unknown: 1500 };
const real = { sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: () => Date.now() };

export async function runMap(raw, { wc, env = {}, inputs = {}, from = 0 } = {}) {
  const v = validateMap(raw);
  if (!v.ok) return { ok: false, status: 'invalid', errors: v.errors, steps: [], repairs: [] };
  const map = v.map, sleep = env.sleep || real.sleep, now = env.now || real.now;
  const answers = {};
  for (const [k, val] of Object.entries(inputs)) answers[String(k).toLowerCase()] = String(val);
  const report = { steps: [], repairs: [] };
  const t0 = now();
  const finish = (status, extra = {}) => ({ ok: status === 'done', status, ...extra, steps: report.steps, repairs: report.repairs, answers: { ...answers }, ms: now() - t0 });
  const state = async () => wc.executeJavaScript(STATE);
  const ask = async (q) => (env.ask ? env.ask(q) : null);

  // Inputs the map declares are asked for first, so the run does not stop half way for something known from the start.
  const needs = [];
  for (const [name, spec] of Object.entries(map.inputs)) {
    if (answers[name]) continue;
    if (spec.default != null) { answers[name] = spec.default; continue; }
    if (!spec.required) continue;
    const a = await ask({ kind: 'input', input: name, question: spec.ask });
    if (a == null || String(a).trim() === '') needs.push({ input: name, question: spec.ask }); else answers[name] = String(a).trim();
  }
  if (needs.length) return finish('needs_user', { reason: 'some inputs are missing', needs, resume: { from, inputs: { ...answers } } });

  let ran = 0;
  for (let i = from; i < map.steps.length; i++) {
    const step = map.steps[i];
    if (ran >= map.budget.steps) return finish('stopped', { reason: `the step budget (${map.budget.steps}) ran out`, stoppedAt: step.id, resume: { from: i, inputs: { ...answers } } });
    if (now() - t0 > map.budget.ms) return finish('stopped', { reason: `the time budget (${Math.round(map.budget.ms / 1000)} s) ran out`, stoppedAt: step.id, resume: { from: i, inputs: { ...answers } } });
    ran++;
    const t1 = now();
    let r;
    try { r = await runStep(step); } catch (e) { r = { status: 'failed', reason: String(e.message || e).slice(0, 200) }; }
    report.steps.push({ id: step.id, do: step.do, who: step.who, ms: now() - t1, ...r, attempts: r.attempts || [] });
    if (r.status === 'failed' || r.status === 'declined') return finish('stopped', { reason: r.reason, stoppedAt: step.id, resume: { from: i, inputs: { ...answers } } });
    if (r.status === 'handover') return finish('handover', { reason: r.reason, stoppedAt: step.id, handover: { step: step.id, method: r.method, tools: METHOD_TOOLS[r.method] || r.method, limits: r.limits || [] }, resume: { from: i, inputs: { ...answers } }, after: { from: i + 1, inputs: { ...answers } } });
    if (r.status === 'needs_user') return finish('needs_user', { reason: r.reason, stoppedAt: step.id, resume: { from: i, inputs: { ...answers } } });
  }
  return finish('done');

  // ------------------------------------------------------------------ one step
  async function runStep(step) {
    const render = step.render || map.render || 'unknown';
    const within = (step.expect && step.expect.within) || (render === 'csr' ? 3000 : 1500);
    const attempts = [];
    const ok = async (extra = {}) => {
      const e = await checkExpect(step, extra.ans, within);
      if (!e.met) {
        const c = await ask({ kind: 'failure', question: `After "${step.id}" the page does not show what was expected (${e.why}). Carry on anyway?`, choices: ['continue', 'stop'], step: step.id, code: 'EXPECT' });
        if (c === 'continue') return { status: 'ok', attempts, note: `expectation not met (${e.why}); the user chose to continue` };
        return c == null ? { status: 'needs_user', reason: `expectation not met: ${e.why}`, attempts } : { status: 'failed', reason: `the page did not reach the expected state: ${e.why}`, attempts };
      }
      const { ans, ...rest } = extra;
      return { status: 'ok', attempts, ...(ans ? { changed: ans.changed, after: ans.after && { url: ans.after.url, title: ans.after.title } } : {}), ...rest };
    };

    if (step.do === 'navigate') {
      const u = fillText(step.url, answers);
      if (u.missing) return { status: 'needs_user', reason: `the input {${u.missing}} is missing`, attempts };
      if (!env.navigate) return { status: 'failed', reason: 'this run has no way to open an address', attempts };
      await env.navigate(u.text);
      return await ok({});
    }
    if (step.do === 'ask') {
      if (answers[step.input]) return { status: 'ok', attempts, note: 'already answered' };
      const a = await ask({ kind: 'input', input: step.input, question: step.question });
      if (a == null || String(a).trim() === '') return { status: 'needs_user', reason: step.question, attempts };
      answers[step.input] = String(a).trim();
      return { status: 'ok', attempts };
    }
    if (step.do === 'confirm') {
      const c = env.confirm ? await env.confirm({ step: step.id, question: fillText(step.question, answers).text || step.question, reason: 'the map asks for approval here' }) : null;
      return c === true ? { status: 'ok', attempts } : c === false ? { status: 'declined', reason: 'the user did not approve', attempts } : { status: 'needs_user', reason: step.question, attempts };
    }
    if (step.do === 'handoff') {
      const a = await ask({ kind: 'handoff', question: step.say, choices: ['done', 'cancel'], step: step.id });
      return a === 'done' ? { status: 'ok', attempts, note: 'the user did it themselves' } : a == null ? { status: 'needs_user', reason: step.say, attempts } : { status: 'declined', reason: 'the user cancelled the handoff', attempts };
    }

    // A step only the agent's own tool can do (an upload): the run stops here as a handover, with where to carry on.
    if (step.do === 'tool') {
      const say = fillText(step.say, answers);
      return { status: 'handover', method: step.method, reason: say.text || step.say, attempts, limits: [] };
    }
    // Real keys to whatever has focus, when the step names no element to focus first.
    if (step.do === 'press' && !step.target) { await pressKeys(wc, step.keys, { noFocus: true }); return await ok({}); }

    // click, type, select, check, hover, focus, scroll, press (after focusing its element), point, wait_for
    const text = step.do === 'type' ? fillText(step.text, answers) : null, option = step.do === 'select' ? fillText(step.option, answers) : null;
    if (text?.missing || option?.missing) return { status: 'needs_user', reason: `the input {${(text || option).missing}} is missing`, attempts };
    // When the step has an expectation (an address, a title, text, an element) the check that follows waits for it itself, so acting need not also wait for quiet.
    const quick = step.expect && Object.keys(step.expect).some((k) => k !== 'changed' && k !== 'within') ? { settle: false } : {};
    const KIND = { check: { kind: 'check', on: step.on }, hover: { kind: 'hover' }, focus: { kind: 'focus' }, scroll: { kind: 'scroll', to: step.to }, press: { kind: 'focus' }, point: { kind: 'box' } };
    const action = KIND[step.do] ? { ...KIND[step.do], ...quick } : step.do === 'click' ? { kind: 'click', ...quick } : step.do === 'type' ? { kind: 'type', text: text.text, ...(step.submit ? { submit: true } : {}), ...quick } : step.do === 'select' ? { kind: 'select', option: option.text, ...quick } : null;
    const wait = WAIT[render] ?? WAIT.unknown;
    let approved = false;

    // One locator: ask first if the step is risky, then resolve and act, trying again only for failures that happen before acting.
    const tryBundle = async (b, loc) => {
      // A locator that is only an id or a test id has no words: look up the element's own name (read-only) so a risky click is recognised whoever chose the locator.
      let gate = b;
      if (!approved && step.do === 'click' && !(b.name || b.text)) { const peek = await resolveElement(wc, { ...b, wait }).catch(() => null); if (peek && peek.element && peek.element.name) gate = { ...b, name: peek.element.name }; }
      const why = !approved && riskOf(step, gate);
      if (why) {
        const c = env.confirm ? await env.confirm({ step: step.id, question: `Step "${step.id}": ${why}. Go ahead?`, reason: why }) : null;
        if (c !== true) return { halt: c === false ? { status: 'declined', reason: 'the user did not approve a risky step', attempts } : { status: 'needs_user', reason: `needs approval: ${why}`, attempts } };
        approved = true;
      }
      let ans;
      for (let n = 0; n <= step.retries; n++) {
        ans = action ? await actElement(wc, { ...b, wait }, action) : await resolveElement(wc, { ...b, wait });
        attempts.push({ via: ans.via || '', code: ans.code, loc }); // loc: 0 the target, 1.. the alternates, 'ai' a locator the AI chose
        if (ans.ok || !RETRYABLE.has(ans.code)) break;
        await sleep(300);
      }
      return { ans };
    };

    let last = null, lim = null;
    const locators = [step.target, ...step.alternates].filter(Boolean);
    const walk = async () => {
      for (const [j, b] of locators.entries()) {
        const f = fillBundle(b, answers);
        if (f.missing) return { done: { status: 'needs_user', reason: `the input {${f.missing}} is missing`, attempts } };
        const t = await tryBundle(f.bundle, j);
        if (t.halt) return { done: t.halt };
        last = t.ans;
        if (last.ok) {
          // The two that finish with REAL input, after the element was found and focused (press) or measured (point). Nothing here can check what was hit; the step's expectation does.
          if (step.do === 'press') { await pressKeys(wc, step.keys, { noFocus: true }); await sleep(100); }
          if (step.do === 'point') {
            const bx = last.box, v = last.view;
            if (!bx || bx.w < 2 || bx.h < 2) return { done: { status: 'failed', reason: 'the element has no size to aim at', attempts } };
            const px = Math.min(v.w - 1, Math.max(0, bx.x + bx.w * step.at.x)), py = Math.min(v.h - 1, Math.max(0, bx.y + bx.h * step.at.y));
            await clickAt(wc, px, py, { double: step.click === 'double', right: step.click === 'right', noFocus: true });
            if (step.text) await typeKeys(wc, fillText(step.text, answers).text ?? step.text, { noFocus: true });
            await sleep(150);
          }
          return { done: await ok({ ans: last }) };
        }
        if (last.code === 'SECRET') return { done: await handoff(last) };
        if (!MOVE_ON.has(last.code) && !RETRYABLE.has(last.code)) break; // UNSUPPORTED, MISMATCH...: another locator for the same element will not help
      }
      return {};
    };
    const handoff = async (a) => {
      const r = await ask({ kind: 'handoff', question: `The "${step.id}" field is a password or card field. Sqiril never types those: please fill it in yourself in the tab, then say done.`, choices: ['done', 'cancel'], step: step.id });
      return r === 'done' ? { status: 'ok', attempts, note: 'the user filled in a secret field themselves' } : r == null ? { status: 'needs_user', reason: 'a secret field needs the user', attempts } : { status: 'declined', reason: 'the user cancelled', attempts };
    };

    let w = await walk();
    if (w.done) return w.done;

    // Not done by the locators as written: first what code knows about where it cannot go, then the ladder on_fail names.
    const code = last ? last.code : 'AI_STEP';
    const failure = (why) => ({ status: 'failed', reason: why || `could not do "${step.id}": ${code}`, attempts, ...(lim ? { limits: lim.findings } : {}) });
    const handover = (method, why) => ({ status: 'handover', method, reason: why, attempts, limits: lim ? lim.findings : [] });
    // A refusal that names another way in (a file input, a rich editor) is a handover, not a missing element: no other locator or AI choice will help.
    if (last && last.method && METHODS.has(last.method) && step.on_fail !== 'skip') { lim = await pageLimits(wc).catch(() => null); return handover(last.method, `${last.why || 'code cannot do this step'}; the way in is ${METHOD_TOOLS[last.method]}`); }
    // Not found: is it because the page has parts no locator reaches? That is a different problem from an element that is gone.
    if (last && (last.code === 'NO_MATCH' || last.code === 'TIMEOUT')) lim = await pageLimits(wc).catch(() => null);
    const unreachable = (lim ? lim.findings : []).filter((f) => f.reach === 'none');
    if (step.on_fail === 'skip') return { status: 'skipped', attempts, note: `${code}; skipped as the map says` };
    if (unreachable.some((f) => f.kind === 'captcha')) return { status: 'needs_user', reason: 'a captcha or human check is on the page: only you can pass it', attempts, limits: lim.findings };
    if (step.on_fail === 'stop') return failure();
    if (step.on_fail === 'ai' || step.who === 'ai') { // an AI step goes to the AI first, whatever on_fail says: that is what who:"ai" means
      if (env.ai) {
        let answer;
        for (let turn = 0; turn < 3; turn++) {
          let page = ''; try { page = await scoutPage(wc); } catch { /* the AI decides without a map */ }
          const s = await state().catch(() => ({}));
          const d = await env.ai({ limits: lim ? limitsText(lim) : '', step: { id: step.id, do: step.do, goal: step.goal || '', why: step.why || '', text: text?.text, option: option?.text }, code, candidates: last?.candidates || [], page, url: s.url, title: s.title, ...(answer != null ? { answer } : {}) });
          if (!d || d.stop) return failure(d?.reason || 'the AI could not find a way');
          if (d.use) { // another way in: only one this page really needs, or the AI could talk the run into skipping its checks
            const m = String(d.use);
            if (METHODS.has(m) && (unreachable.some((f) => f.method === m) || last?.method === m)) return handover(m, String(d.why || `the AI chose ${m}`).slice(0, 200));
            return failure(`the AI named a way in (${m.slice(0, 30)}) that this page does not call for`);
          }
          if (d.skip) return step.optional ? { status: 'skipped', attempts, note: 'skipped on the AI\'s advice' } : failure('the AI wanted to skip a step that is not optional');
          if (d.ask) { const a = await ask({ kind: 'question', question: String(d.ask).slice(0, 300), step: step.id }); if (a == null) return { status: 'needs_user', reason: String(d.ask).slice(0, 300), attempts }; answer = String(a); answers[`${step.id}_answer`] = answer; continue; }
          if (d.bundle) {
            let t; try { t = await tryBundle(d.bundle, 'ai'); } catch (e) { return failure(`the AI gave an unusable locator: ${String(e.message).slice(0, 100)}`); }
            if (t.halt) return t.halt;
            last = t.ans;
            if (last.ok) { report.repairs.push({ id: step.id, from: step.target || null, to: d.bundle, via: last.via, grade: last.grade, ...(last.element && last.element.name ? { label: last.element.name } : {}) }); return await ok({ ans: last, repaired: true }); }
            if (last.code === 'SECRET') return await handoff(last);
          }
          break;
        }
      }
    }
    // Parts of the page no locator reaches: the agent has tools for them (screenshot and click_at, the snapshot, upload), so hand over before bothering the user.
    if (unreachable.length) return handover(unreachable[0].method, `locators cannot reach ${unreachable.map((f) => `${f.kind} (x${f.count})`).join(', ')} on this page`);
    // The user, when the map says so, or when the AI could not help.
    if (env.ask) {
      const c = await ask({ kind: 'failure', question: `I could not do "${step.id}" (${last ? last.code : code}${last?.why ? ': ' + last.why : ''}). What now?`, choices: ['retry', 'skip', 'stop'], step: step.id, code });
      if (c === 'retry') { w = await walk(); if (w.done) return w.done; return failure(); }
      if (c === 'skip') return { status: 'skipped', attempts, note: 'skipped by the user' };
      return c == null ? { status: 'needs_user', reason: `could not do "${step.id}": ${code}`, attempts } : failure('the user chose to stop');
    }
    return { status: 'needs_user', reason: `could not do "${step.id}" (${code}) and there is nobody to ask`, attempts };
  }

  // ------------------------------------------------------------------ what must be true afterwards
  async function checkExpect(step, ans, within) {
    const e = step.expect;
    if (!e || !Object.keys(e).length) return { met: true };
    if (e.changed === true && ans && ans.changed === false) return { met: false, why: 'nothing on the page changed' };
    const end = now() + within;
    let why = '';
    for (;;) {
      why = '';
      const s = await state().catch(() => null);
      if (!s) why = 'the page could not be read';
      else {
        const ex = (k, h) => { const f = fillText(e[k], answers); const needle = (f.text ?? e[k]).toLowerCase(); if (!h.toLowerCase().includes(needle)) why ||= `${k.replace('_contains', '')} does not contain "${needle.slice(0, 60)}"`; };
        if (e.url_contains) ex('url_contains', s.url);
        if (e.title_contains) ex('title_contains', s.title);
        if (e.text_contains) ex('text_contains', s.text);
        if (!why && e.appears) { const f = fillBundle(e.appears, answers); const r = f.bundle ? await resolveElement(wc, f.bundle).catch(() => null) : null; if (!r || !r.ok) why = `the expected element is not there (${r ? r.code : 'unreadable'})`; }
      }
      if (!why) return { met: true };
      if (now() >= end) return { met: false, why };
      await sleep(50);
    }
  }
}
