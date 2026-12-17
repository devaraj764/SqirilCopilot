// A site map: the steps of a task on a site, from start to end, written so that CODE can run most of it and says plainly where the AI or the user comes in.
// This file is the format and its checks only (no page, no browser, no model): a map is data, and it is checked before anything runs.
//
// { version: 1, name, host, render?: 'ssr'|'csr', budget?: { steps, ms },
//   inputs?: { key: { ask: 'question', required?: true, default? } },
//   steps: [ { id, do, who?, target?, alternates?, label?, goal?, why?, text?, submit?, option?, url?, input?, question?, say?, risk?, expect?, on_fail?, retries?, render?, optional? } ] }
//
// do:   navigate | click | type | select | wait_for   (code runs them)      ask | confirm | handoff   (the user)
// who:  code (default for the first group) | ai (a judgment: the AI chooses among elements the code found) | user (always, for ask / confirm / handoff)
// target / alternates: locator bundles for resolve.js (testid, id, role, name, landmark, href, text, nth). alternates are tried in order when the target is not found.
// expect: what must be true after the step: url_contains, title_contains, text_contains, appears (a bundle), changed (true), within (ms).
// risk: sends | buys | deletes | posts | changes. A risky step always asks the user first, and so does a click whose target name sounds risky and has no risk written down.
// on_fail: ai (ask the AI to choose another element) | ask (ask the user) | stop | skip. Defaults: code -> ai, ai -> ask, user -> stop.
// Placeholders {name} in text, option, url and in a bundle's strings are filled from the inputs. A secret is never an input: Sqiril never types passwords or card details, use a handoff step.

export const VERSION = 1;
// Code steps. click/type/select/check/hover/focus/scroll act on ONE element found by a locator. press sends real keys to what has focus (after focusing its target, when it has one).
// point is the last resort: a real mouse click aimed INSIDE the box of a found element (a canvas, a frame from another site, a closed component), at a spot given as fractions of its size.
export const DO = ['navigate', 'click', 'type', 'select', 'check', 'hover', 'focus', 'scroll', 'press', 'point', 'tool', 'wait_for', 'ask', 'confirm', 'handoff'];
// tool hands ONE step to the agent's own tool, by name (an upload needs the user's approval and the browser's file chooser): the run stops there as a handover and carries on after it.
export const TOOL_METHODS = ['upload-tool', 'coordinates', 'screenshot', 'frame-tools'];
export const ON_ELEMENT = ['click', 'type', 'select', 'check', 'hover', 'focus', 'scroll', 'point', 'wait_for'];
export const AI_DO = ['click', 'type', 'select', 'check', 'hover', 'wait_for'];
export const USER_DO = ['ask', 'confirm', 'handoff'];
export const RISKS = ['sends', 'buys', 'deletes', 'posts', 'changes'];
export const ON_FAIL = ['ai', 'ask', 'stop', 'skip'];
const BUNDLE_KEYS = ['testid', 'id', 'role', 'name', 'landmark', 'href', 'text', 'nth'];
const IDENTIFIERS = ['testid', 'id', 'role', 'name', 'href', 'text'];
const EXPECT_KEYS = ['url_contains', 'title_contains', 'text_contains', 'appears', 'changed', 'within'];
export const MAX_STEPS = 200;
const PLACEHOLDER = /\{([a-z][a-z0-9_]*)\}/gi;

/** A click whose name sounds like it spends, sends or removes something. A writer should mark it with `risk`; if not, the runner asks anyway. */
export const SEARCHY = /\b(search|find|filter|query|look ?up|lookup|go to|zip|postcode|pin ?code|city|location)\b/i;
export const RISKY_WORDS = /\b(buy|pay|purchase|place order|order now|checkout|send|post|publish|delete|remove|submit|transfer|subscribe|unsubscribe|confirm payment)\b/i;

const str = (v, n = 300) => (v == null ? '' : String(v).slice(0, n));
const names = (s) => [...String(s || '').matchAll(PLACEHOLDER)].map((m) => m[1].toLowerCase());
const SAFE_URL = /^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)|\{[a-z][a-z0-9_]*\})/i;

function bundleOf(b, at, errors, { needIdentifier = true } = {}) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) { errors.push(`${at}: a locator must be an object such as {"role":"button","name":"Save"}.`); return null; }
  const out = {};
  for (const k of BUNDLE_KEYS) if (b[k] != null && str(b[k]) !== '') out[k] = k === 'nth' ? b[k] : str(b[k], 200);
  if (out.nth != null && !(Number.isInteger(out.nth) && out.nth >= 0 && out.nth < 100)) { errors.push(`${at}: nth must be a whole number from 0 to 99.`); delete out.nth; }
  const unknown = Object.keys(b).filter((k) => !BUNDLE_KEYS.includes(k));
  if (unknown.length) errors.push(`${at}: unknown locator field${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')}. Use ${BUNDLE_KEYS.join(', ')}.`);
  if (needIdentifier && !IDENTIFIERS.some((k) => out[k] != null)) { errors.push(`${at}: a locator needs at least one of ${IDENTIFIERS.join(', ')} (landmark and nth only narrow).`); return null; }
  return out;
}

/** Check a map and return { ok, errors, map }. map is the cleaned copy (unknown keys dropped, defaults filled). Nothing is thrown for a bad map: the errors say what to fix. */
export function validateMap(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, errors: ['The map must be an object.'], map: null };
  if (raw.version !== VERSION) errors.push(`version must be ${VERSION}.`);
  const map = { version: VERSION, name: str(raw.name, 120), host: str(raw.host, 200), inputs: {}, steps: [], budget: { steps: 100, ms: 180000 } };
  if (!map.name) errors.push('name is required.');
  if (raw.goal != null && str(raw.goal, 300)) map.goal = str(raw.goal, 300);
  if (raw.render != null) { if (['ssr', 'csr'].includes(raw.render)) map.render = raw.render; else errors.push('render must be "ssr" or "csr".'); }
  if (raw.budget != null) {
    const s = Number(raw.budget.steps), m = Number(raw.budget.ms);
    if (raw.budget.steps != null) { if (Number.isInteger(s) && s >= 1 && s <= 500) map.budget.steps = s; else errors.push('budget.steps must be a whole number from 1 to 500.'); }
    if (raw.budget.ms != null) { if (Number.isFinite(m) && m >= 1000 && m <= 600000) map.budget.ms = Math.floor(m); else errors.push('budget.ms must be from 1000 to 600000.'); }
  }
  for (const [k, v] of Object.entries(raw.inputs || {})) {
    if (!/^[a-z][a-z0-9_]*$/i.test(k)) { errors.push(`inputs.${k}: use letters, digits and underscores.`); continue; }
    if (v && v.secret) { errors.push(`inputs.${k}: Sqiril never types secrets. Use a handoff step so the user types it themselves.`); continue; }
    map.inputs[k.toLowerCase()] = { ask: str(v?.ask, 200) || `What is ${k}?`, required: v?.required !== false, ...(v?.default != null ? { default: str(v.default, 200) } : {}) };
  }
  const steps = Array.isArray(raw.steps) ? raw.steps : null;
  if (!steps || !steps.length) errors.push('steps must be a list with at least one step.');
  else if (steps.length > MAX_STEPS) errors.push(`a map has at most ${MAX_STEPS} steps.`);
  const known = new Set(Object.keys(map.inputs)), ids = new Set();
  for (const [i, s] of (steps || []).slice(0, MAX_STEPS).entries()) {
    const at = `steps[${i}]${s?.id ? ` (${s.id})` : ''}`;
    if (!s || typeof s !== 'object') { errors.push(`${at}: a step must be an object.`); continue; }
    const id = str(s.id, 60);
    if (!/^[a-z][a-z0-9_-]*$/i.test(id)) errors.push(`${at}: id is required (letters, digits, - and _).`);
    else if (ids.has(id)) errors.push(`${at}: the id "${id}" is used twice.`); else ids.add(id);
    if (!DO.includes(s.do)) { errors.push(`${at}: do must be one of ${DO.join(', ')}.`); continue; }
    const user = USER_DO.includes(s.do);
    let who = s.who || (user ? 'user' : 'code');
    if (!['code', 'ai', 'user'].includes(who)) { errors.push(`${at}: who must be code, ai or user.`); who = 'code'; }
    if (user && who !== 'user') errors.push(`${at}: ${s.do} is always the user's, so who must be "user".`);
    if (!user && who === 'user') errors.push(`${at}: ${s.do} cannot be the user's step; use ask, confirm or handoff.`);
    if (who === 'ai' && !AI_DO.includes(s.do)) errors.push(`${at}: only ${AI_DO.join(', ')} can be an AI step.`);
    const step = { id, do: s.do, who, alternates: [], retries: 1 };
    if (s.risk != null) { if (RISKS.includes(s.risk)) step.risk = s.risk; else errors.push(`${at}: risk must be one of ${RISKS.join(', ')}.`); }
    if (s.on_fail != null && !ON_FAIL.includes(s.on_fail)) errors.push(`${at}: on_fail must be one of ${ON_FAIL.join(', ')}.`);
    step.on_fail = ON_FAIL.includes(s.on_fail) ? s.on_fail : who === 'code' ? 'ai' : who === 'ai' ? 'ask' : 'stop';
    if (s.retries != null) { if (Number.isInteger(s.retries) && s.retries >= 0 && s.retries <= 3) step.retries = s.retries; else errors.push(`${at}: retries must be 0 to 3.`); }
    if (s.optional) step.optional = true;
    if (['ssr', 'csr'].includes(s.render)) step.render = s.render;
    if (s.why) step.why = str(s.why, 300);
    if (s.goal) step.goal = str(s.goal, 300);
    if (s.label) step.label = str(s.label, 80); // the element's visible name, kept for messages when the locator is an id or a test id
    if (ON_ELEMENT.includes(s.do) || ((s.do === 'press' || s.do === 'tool') && s.target != null)) {
      if (s.target != null) step.target = bundleOf(s.target, `${at}.target`, errors);
      else if (who !== 'ai') errors.push(`${at}: a ${s.do} step needs a target (a locator), or who:"ai" with a goal.`);
      if (who === 'ai' && !step.goal) errors.push(`${at}: an AI step needs a goal saying what to find.`);
      for (const [j, a] of (Array.isArray(s.alternates) ? s.alternates : []).slice(0, 5).entries()) { const b = bundleOf(a, `${at}.alternates[${j}]`, errors); if (b) step.alternates.push(b); }
    }
    if (s.do === 'type') { if (typeof s.text === 'string') step.text = s.text.slice(0, 5000); else errors.push(`${at}: type needs text (a string; {name} fills an input).`); if (s.submit === true) step.submit = true; /* press Enter after typing */ }
    if (s.do === 'select') { if (s.option != null && str(s.option)) step.option = str(s.option, 200); else errors.push(`${at}: select needs option.`); }
    if (s.do === 'tool') { step.method = TOOL_METHODS.includes(s.method) ? s.method : ''; if (!step.method) errors.push(`${at}: tool needs method: one of ${TOOL_METHODS.join(', ')}.`); step.say = str(s.say, 300); if (!step.say) errors.push(`${at}: tool needs say (what the agent has to do with its tool).`); }
    if (s.do === 'check') step.on = s.on !== false; // true (the default) checks it, false clears it
    if (s.do === 'scroll') { if (s.to == null || ['into-view', 'top', 'bottom', 'down', 'up'].includes(s.to)) step.to = s.to || 'into-view'; else errors.push(`${at}: scroll "to" must be into-view, top, bottom, down or up.`); }
    if (s.do === 'press') { const k = str(s.keys, 120); if (k && /^[\w+\- ]+$/.test(k)) step.keys = k; else errors.push(`${at}: press needs keys such as "Enter", "Escape" or "Down Down Enter".`); }
    if (s.do === 'point') {
      const at2 = s.at && typeof s.at === 'object' ? s.at : { x: 0.5, y: 0.5 };
      const fx = Number(at2.x ?? 0.5), fy = Number(at2.y ?? 0.5);
      if (![fx, fy].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) errors.push(`${at}: point "at" must be fractions of the element's size, x and y between 0 and 1.`);
      else step.at = { x: fx, y: fy };
      step.click = ['click', 'double', 'right'].includes(s.click) ? s.click : 'click';
      if (s.text != null) { if (typeof s.text === 'string') step.text = s.text.slice(0, 5000); else errors.push(`${at}: point text must be a string.`); } // typed with real keys after the click
    }
    if (s.do === 'navigate') { if (SAFE_URL.test(str(s.url))) step.url = str(s.url, 500); else errors.push(`${at}: navigate needs an https:// address (or a {input}).`); }
    if (s.do === 'ask') {
      const key = str(s.input, 40).toLowerCase();
      if (!/^[a-z][a-z0-9_]*$/.test(key)) errors.push(`${at}: ask needs input (the name the answer is kept under).`); else { step.input = key; known.add(key); }
      step.question = str(s.question, 300); if (!step.question) errors.push(`${at}: ask needs question.`);
    }
    if (s.do === 'confirm') { step.question = str(s.question, 300); if (!step.question) errors.push(`${at}: confirm needs question.`); }
    if (s.do === 'handoff') { step.say = str(s.say, 300); if (!step.say) errors.push(`${at}: handoff needs say (what the user should do themselves).`); }
    if (s.expect != null) {
      const e = {}, x = s.expect;
      if (!x || typeof x !== 'object') errors.push(`${at}.expect must be an object.`);
      else {
        for (const k of Object.keys(x)) if (!EXPECT_KEYS.includes(k)) errors.push(`${at}.expect: unknown field ${k}. Use ${EXPECT_KEYS.join(', ')}.`);
        for (const k of ['url_contains', 'title_contains', 'text_contains']) if (x[k] != null) e[k] = str(x[k], 200);
        if (x.appears != null) { const b = bundleOf(x.appears, `${at}.expect.appears`, errors); if (b) e.appears = b; }
        if (x.changed != null) e.changed = x.changed === true;
        if (x.within != null) { if (Number.isFinite(Number(x.within)) && Number(x.within) >= 100 && Number(x.within) <= 15000) e.within = Math.floor(Number(x.within)); else errors.push(`${at}.expect.within must be 100 to 15000 ms.`); }
      }
      step.expect = e;
    }
    for (const field of ['text', 'option', 'url', 'question', 'say']) for (const n of names(step[field])) if (!known.has(n)) errors.push(`${at}: {${n}} is not an input of this map (declare it in inputs, or an earlier ask step).`);
    map.steps.push(step);
  }
  return { ok: !errors.length, errors, map };
}

/** Fill {name} in a string. Returns { text } or { missing: 'name' }. */
export function fillText(s, answers = {}) {
  let missing = '';
  const text = String(s == null ? '' : s).replace(PLACEHOLDER, (all, k) => { const v = answers[k.toLowerCase()]; if (v == null || String(v) === '') { missing ||= k; return all; } return String(v); });
  return missing ? { missing } : { text };
}

/** A bundle with its strings filled from the answers. */
export function fillBundle(b, answers = {}) {
  if (!b) return { bundle: null };
  const out = {};
  for (const [k, v] of Object.entries(b)) { if (typeof v !== 'string') { out[k] = v; continue; } const f = fillText(v, answers); if (f.missing) return { missing: f.missing }; out[k] = f.text; }
  return { bundle: out };
}

/** Does this step need the user's approval before it acts? Declared risk, or a click that sounds risky. Returns the reason or ''. */
export function riskOf(step, bundle) {
  if (step.risk) return `it ${step.risk} something`;
  // The words come from the locator, the step's visible label, or (the runner looks it up) the element itself: a locator that is only an id says nothing on its own.
  const words = `${bundle?.name || ''} ${bundle?.text || ''} ${step.label || ''}`.trim();
  if (step.do === 'press' && !step.risk && /\b(enter|return)\b/i.test(step.keys || '') && !SEARCHY.test(words)) return `pressing Enter${bundle?.name || step.label ? ` in "${bundle?.name || step.label}"` : ''} may send what was typed`;
  if (step.do === 'point' && !step.risk) return 'a click by position cannot know what is under it';
  if (step.do === 'click' && RISKY_WORDS.test(words)) return `"${bundle?.name || bundle?.text || step.label}" sounds like it spends, sends or removes something`;
  // Enter in a field sends what is in it (a message, a comment) unless the field only searches or filters.
  if (step.do === 'type' && step.submit && !SEARCHY.test(words)) return `pressing Enter in "${bundle?.name || step.label || 'the field'}" may send what was typed`;
  return '';
}

/**
 * Was the element already in the HTML the server sent (no JavaScript run), or does a script draw it later? Give the raw HTML and the step's locator.
 * 'ssr' when the id, test id, or visible name is in the raw text; 'csr' when it is not; 'unknown' when the locator has nothing to look for.
 * A guide for choosing how long to wait, not a proof: a name that also appears in a script or a title can say 'ssr' for an element that is drawn later.
 */
export function renderKind(rawHtml, bundle) {
  const html = String(rawHtml || '');
  if (!bundle) return 'unknown';
  const has = (needle) => needle && html.toLowerCase().includes(String(needle).toLowerCase());
  const body = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
  const inBody = (needle) => needle && body.toLowerCase().includes(String(needle).toLowerCase());
  if (bundle.testid) return has(`"${bundle.testid}"`) && inBody(bundle.testid) ? 'ssr' : 'csr';
  if (bundle.id) return inBody(`id="${bundle.id}"`) || inBody(`id='${bundle.id}'`) ? 'ssr' : 'csr';
  const name = bundle.name || bundle.text;
  if (name) return inBody(`>${name}<`) || inBody(`aria-label="${name}"`) || inBody(`>${name}`) ? 'ssr' : 'csr';
  if (bundle.href) return inBody(`href="${bundle.href}"`) ? 'ssr' : 'csr';
  return 'unknown';
}
