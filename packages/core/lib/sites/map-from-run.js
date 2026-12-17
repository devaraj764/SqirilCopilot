// Builds a site map from what the Copilot actually did in a finished task, so the next run can be done by code. Pure: no page, no model, no disk.
//   learn:     what page-tools recorded, in order: [{ do: 'goto', url } | { do: 'click'|'type'|'select', url, bundles: [{ bundle, grade }], label, option?, submit? }]
//   operation: the drafted operation in input form ({ name, inputs: [{ name, note }], steps: ['Type {query} into "Search"', ...] })
// Nothing a person typed is ever in a map: the typed text was not even recorded, and a typed or chosen value becomes an {input}: the one the operation names for that
// field, or, when it names none, one made from the field's name (message, query...). A click the operation does not name (a chat, a result: it can differ from task to
// task) becomes a step the AI does, so code runs everything around it and the AI is called for that one choice. A second site, or a box ticked that the operation does not
// name, still gives no map at all, with the reason: a half map would do the wrong thing on the next run. The map is built from real, steady identifiers, and it is still checked
// the first time it runs (the runner repairs a locator that has gone, and asks before anything risky).
import { validateMap, RISKY_WORDS } from './site-map.js';
import { slug } from './site-guide.js';

/** A name for the input of a typed field, from what the field is called: message, query, or the field's own words. Never one already taken. */
function inputNameFor(label, taken) {
  const l = norm(label);
  let base = /message|reply|comment|note|post|write|say/.test(l) ? 'message' : /search|find|query|filter/.test(l) ? 'query' : l.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24).replace(/_+$/, '') || 'text';
  if (!/^[a-z]/.test(base)) base = `text_${base}`;
  let name = base, i = 2; while (taken.has(name)) name = `${base}_${i++}`;
  return name;
}
const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const pathOf = (u) => { try { const x = new URL(u); return x.origin + x.pathname; } catch { return ''; } };
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
export const MAP_MAX_STEPS = 40;

export const riskFor = (words) => !RISKY_WORDS.test(words) ? undefined : /\b(delete|remove|unsubscribe)\b/i.test(words) ? 'deletes' : /\b(buy|pay|purchase|place order|order now|checkout|confirm payment|transfer|subscribe)\b/i.test(words) ? 'buys' : /\b(post|publish)\b/i.test(words) ? 'posts' : /\bsend\b/i.test(words) ? 'sends' : 'changes';

/** The steps for what was recorded: { ok: true, steps, used } or { ok: false, why }. `prefix` names the step ids (s1, s2... or fix1, fix2... for a repair). */
function stepsFromRun({ host, operation, learn, prefix = 's' }) {
  if (!Array.isArray(learn) || !learn.length) return { ok: false, why: 'nothing was recorded' };
  if (learn.length > MAP_MAX_STEPS) return { ok: false, why: `it took more than ${MAP_MAX_STEPS} actions` };
  const h = String(host || '').replace(/^www\./, '');
  if (learn.some((r) => hostOf(r.url) !== h)) return { ok: false, why: 'the task went through more than one site' };

  // What the operation says about each typed or chosen value, by the field's name, in order.
  const typed = new Map(), chosen = new Map(), quoted = new Set();
  for (const line of operation.steps || []) {
    for (const m of String(line).matchAll(/"([^"]+)"/g)) quoted.add(norm(m[1]));
    let m = /^\s*Type\s+\{([a-z][a-z0-9_]*)\}\s+into\s+(?:the\s+)?"([^"]+)"/i.exec(line);
    if (m) { const k = norm(m[2]); typed.set(k, [...(typed.get(k) || []), m[1].toLowerCase()]); continue; }
    m = /^\s*(?:Choose|Select)\s+(?:\{([a-z][a-z0-9_]*)\}|"([^"]*)")\s+in\s+(?:the\s+)?"([^"]+)"/i.exec(line);
    if (m) { const k = norm(m[3]); chosen.set(k, [...(chosen.get(k) || []), m[1] ? { input: m[1].toLowerCase() } : { literal: m[2] }]); }
  }
  const isQuoted = (label) => { const l = norm(label); return !!l && [...quoted].some((q) => q === l || (l.length >= 60 && q.startsWith(l.slice(0, 60)))); };

  const steps = [], used = new Set(), auto = new Map(); // auto: the inputs made here, name -> the field they fill
  const taken = new Set((operation.inputs || []).map((x) => String(x.name || '').toLowerCase().replace(/[^a-z0-9_]/g, '_')));
  let last = '';
  for (let i = 0; i < learn.length; i++) {
    const r = learn[i], next = learn[i + 1], id = `${prefix}${steps.length + 1}`;
    if (r.do === 'goto') {
      const u = pathOf(r.url);
      if (!u) return { ok: false, why: 'it used an address that is not a web page' };
      if (u === last) continue; // the same page again
      steps.push({ id, do: 'navigate', url: u }); last = u; continue;
    }
    if (r.do === 'tool') { // an upload: the map stops here for the agent; the operation's file input (when it lists one) says which file
      const fileInput = (operation.inputs || []).map((x) => String(x.name || '').toLowerCase().replace(/[^a-z0-9_]/g, '_')).find((n) => /^(file|image|photo|picture|attachment|document|path|meme)/.test(n));
      const named = Array.isArray(r.bundles) && r.bundles.length && isQuoted(r.label);
      if (fileInput) used.add(fileInput);
      steps.push({ id, do: 'tool', method: r.method, say: `Attach ${fileInput ? `{${fileInput}}` : 'the file this task is about'} with upload_file${named ? `, aimed at "${r.label}"` : ''}. The user approves it.`, ...(named ? { target: r.bundles[0].bundle, alternates: r.bundles.slice(1, 4).map((b) => b.bundle), label: r.label } : {}) });
      last = ''; continue;
    }
    if (r.do === 'press') { // real keys: the element with the cursor is kept only when the operation names it (otherwise it may be a different one next time)
      const named = Array.isArray(r.bundles) && r.bundles.length && isQuoted(r.label);
      const ps = { id, do: 'press', keys: r.keys, ...(named ? { target: r.bundles[0].bundle, alternates: r.bundles.slice(1, 4).map((b) => b.bundle), label: r.label } : {}) };
      if (/\b(enter|return)\b/i.test(r.keys) && !/search/i.test(`${r.label || ''}`)) ps.risk = 'posts'; // Enter may send what was typed: asked first, like a click on Send
      steps.push(ps); last = ''; continue;
    }
    if (!Array.isArray(r.bundles) || !r.bundles.length) return { ok: false, why: 'an element had no steady identifier' };
    const target = r.bundles[0].bundle, alternates = r.bundles.slice(1, 4).map((b) => b.bundle);
    const step = { id, do: r.do, target, ...(alternates.length ? { alternates } : {}), ...(r.label ? { label: r.label } : {}) };
    if (r.do === 'check') {
      if (!isQuoted(r.label)) return { ok: false, why: `it ${r.on === false ? 'cleared' : 'ticked'} "${String(r.label || 'an unnamed box').slice(0, 40)}", which the operation does not name` };
      step.on = r.on !== false;
    } else if (r.do === 'click') {
      const risk = riskFor(`${target.name || ''} ${target.text || ''} ${r.label || ''}`);
      const steady = !!(r.bundles[0].bundle.testid || r.bundles[0].bundle.id); // a fixed control (a Send button) has a test id or an id; a row or a result is found only by its words
      if (!isQuoted(r.label) && !steady) { // not named in the operation and found by its words: it may be a different one next time (a chat, a search result), so the AI picks it and code does the rest
        const what = String(r.label || '').replace(/\s+/g, ' ').trim().slice(0, 60);
        steps.push({ id, do: 'click', who: 'ai', goal: `Click the right element for this task${what ? ` (when this was recorded it was "${what}")` : ''}`, ...(r.label ? { label: r.label } : {}), ...(risk ? { risk } : {}) });
        last = ''; continue;
      }
      if (risk) step.risk = risk;
    } else if (r.do === 'type') {
      const q = typed.get(norm(r.label)); let name = q?.shift();
      if (!name) { name = inputNameFor(r.label, taken); taken.add(name); auto.set(name, String(r.label || '').slice(0, 60)); } // a map never keeps what a person typed: it asks for it
      step.text = `{${name}}`; used.add(name); if (r.submit) step.submit = true;
    } else if (r.do === 'select') {
      const q = chosen.get(norm(r.label)); const c = q?.shift();
      if (!c) return { ok: false, why: `the choice made in "${String(r.label || 'a list').slice(0, 40)}" is not in the operation` };
      if (c.input) { step.option = `{${c.input}}`; used.add(c.input); }
      else if (norm(c.literal) === norm(r.option)) step.option = String(r.option);
      else return { ok: false, why: `the operation says to choose "${c.literal}" in "${r.label}" but "${r.option}" was chosen` };
    } else return { ok: false, why: `an action a map cannot repeat (${r.do})` };
    if (next && pathOf(next.url) && pathOf(next.url) !== pathOf(r.url) && r.do !== 'select') step.expect = { changed: true };
    steps.push(step); last = '';
  }
  if (!steps.some((s) => s.do !== 'navigate' && s.do !== 'press' && s.do !== 'tool')) return { ok: false, why: 'there was nothing to click or type' };
  return { ok: true, steps, used, auto, host: h };
}

const askOf = (operation, name, auto) => auto?.has(name) && !(operation.inputs || []).some((x) => String(x.name || '').toLowerCase().replace(/[^a-z0-9_]/g, '_') === name) ? `What should I type into "${auto.get(name)}"?` :
  askOf0(operation, name);
const askOf0 = (operation, name) => { const note = (operation.inputs || []).find((x) => String(x.name || '').toLowerCase().replace(/[^a-z0-9_]/g, '_') === name)?.note; return note ? `${String(note).replace(/[?.]$/, '')}?` : `What is the ${name.replace(/_/g, ' ')}?`; };

/** Returns { ok: true, map } or { ok: false, why }. */
export function mapFromRun({ host, operation, learn }) {
  const r = stepsFromRun({ host, operation, learn });
  if (!r.ok) return r;
  const inputs = {};
  for (const name of r.used) inputs[name] = { ask: askOf(operation, name, r.auto), required: true };
  const v = validateMap({ version: 1, name: slug(operation.name), host: r.host, goal: operation.name, inputs, steps: r.steps });
  if (!v.ok) return { ok: false, why: v.errors[0] };
  return { ok: true, map: v.map };
}

/**
 * A saved map stopped at step `stopIndex` (its own fault) and the task was finished by hand. The by-hand steps replace the step it stopped at: if the Copilot then ran the
 * map again from step `nextFrom`, the steps from there on stay; if it did not, the by-hand steps are the end of the map. Same rules as a new map (every typed value an input
 * the map already has, every click named in the operation, one site), so a repair never keeps what a person typed. { ok: true, map, changes } or { ok: false, why }.
 */
export function repairMapFromRun({ map, stopIndex, nextFrom = null, operation, learn, host }) {
  if (!map || !Array.isArray(map.steps) || !Number.isInteger(stopIndex) || stopIndex < 0 || stopIndex >= map.steps.length) return { ok: false, why: 'it is not known where the map stopped' };
  if (nextFrom != null && (!Number.isInteger(nextFrom) || nextFrom <= stopIndex || nextFrom > map.steps.length)) return { ok: false, why: 'the map was started again from somewhere the repair cannot place' };
  const r = stepsFromRun({ host: host || map.host, operation, learn, prefix: 'fix' });
  if (!r.ok) return r;
  const have = new Set(Object.keys(map.inputs || {}));
  const missing = [...r.used].find((n) => !have.has(n));
  if (missing) return { ok: false, why: `the by-hand steps use {${missing}}, which the map does not ask for` };
  const old = map.steps[stopIndex];
  const steps = [...map.steps.slice(0, stopIndex), ...r.steps, ...(nextFrom != null ? map.steps.slice(nextFrom) : [])];
  const v = validateMap({ ...map, steps });
  if (!v.ok) return { ok: false, why: v.errors[0] };
  const to = r.steps.find((x) => x.target)?.target;
  return { ok: true, map: v.map, changes: [{ step: old.id, kind: 'replaced-by-hand', n: r.steps.length, ...(old.target ? { from: old.target } : {}), ...(to ? { to } : {}) }] };
}
