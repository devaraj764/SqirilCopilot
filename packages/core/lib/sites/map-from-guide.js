// Writes an operation of a site's GUIDE.md as a site map, so the task can be done by code. Pure: no page, no model, no disk.
// The guide's steps are plain lines; the ones with a quoted name are exactly what a map needs:
//     Type {query} into "Search" and press Enter      Click "Price: low to high"      Choose {size} in "Size"      Go to /cart
// A line that names no element (Click the cheapest result) becomes a step the AI does, with the line as its goal. A line that only looks or waits (Check, Verify, Wait...)
// is left out. Any other line is a judgment a map cannot make, so there is no map at all, with the reason: a map that skipped it would do something else than the guide says.
// Elements are found by their NAME until the first run: the runner asks the AI when a name is not there, and a finished run keeps what the AI found as a steadier locator.
import { validateMap } from './site-map.js';
import { slug } from './site-guide.js';
import { riskFor } from './map-from-run.js';

const NAME = '"([^"]+)"';
const VAL = '(?:\\{([a-z][a-z0-9_]*)\\}|"([^"]*)")';
const TYPE = new RegExp(`^\\s*(?:Type|Enter|Fill in|Write)\\s+${VAL}\\s+(?:into|in)\\s+(?:the\\s+)?${NAME}(.*)$`, 'i');
const CHOOSE = new RegExp(`^\\s*(?:Choose|Select|Pick)\\s+${VAL}\\s+(?:in|from)\\s+(?:the\\s+)?${NAME}`, 'i');
const GO = /^\s*(?:Go to|Open|Navigate to|Visit)\s+(https:\/\/\S+|\/\S*)\s*\.?\s*$/i;
const CLICK = new RegExp(`^\\s*(?:Click|Press|Tap|Open|Select|Choose)\\s+(?:on\\s+)?(?:the\\s+)?${NAME}`, 'i');
// More ways to act on an element, each with its own executor (browser/act.js): tick or clear a box or switch, hover, scroll a list that scrolls by itself, press keys.
const KEY = '(?:(?:Ctrl|Cmd|Alt|Shift)\\+)*(?:Enter|Return|Escape|Esc|Tab|Space|Backspace|Delete|Home|End|PageUp|PageDown|Up|Down|Left|Right|F\\d{1,2}|[A-Za-z0-9])';
const PRESS = new RegExp(`^\\s*Press\\s+(${KEY}(?:\\s+${KEY})*)(?:\\s+(?:in|on)\\s+(?:the\\s+)?${NAME})?\\s*\\.?\\s*$`, 'i');
const TICK = new RegExp(`^\\s*(?:(Tick|Turn on|Enable|Switch on)|(Untick|Uncheck|Turn off|Disable|Switch off)|Check\\s+the\\s+(?:box|checkbox|switch|option))\\s+(?:the\\s+)?${NAME}`, 'i');
const HOVER = new RegExp(`^\\s*(?:Hover|Move the (?:mouse|pointer))\\s+(?:over|on|to)\\s+(?:the\\s+)?${NAME}`, 'i');
const SCROLL = new RegExp(`^\\s*Scroll\\s+(?:(down|up)|to\\s+the\\s+(top|bottom))\\s+(?:of|in)\\s+(?:the\\s+)?${NAME}`, 'i');
const CLICKISH = /^\s*(?:Click|Press|Tap|Open|Select|Choose|Pick)\b/i;
const LOOKS = /^\s*(?:Check|Verify|Confirm|Make sure|Ensure|Wait|Note|Look|Read|See|Review|Scroll)\b/i;
const ENTER = /\b(?:and|then)\s+press\s+(?:Enter|Return)\b/i;
export const GUIDE_MAP_MAX_STEPS = 30;

const short = (s) => String(s).replace(/\s+/g, ' ').trim().slice(0, 60);
const keyOf = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9_]/g, '_');

/** operation: the form drafts and the guide's parser give ({ name, inputs: [{ name, note }], start, steps: [string], ask_first }). Returns { ok, map, left } or { ok: false, why }. */
export function mapFromOperation({ host, operation, origin }) {
  const op = operation || {};
  const steps = Array.isArray(op.steps) ? op.steps.map((s) => String(s)) : [];
  if (!steps.length) return { ok: false, why: 'the operation has no steps' };
  if (steps.length > GUIDE_MAP_MAX_STEPS) return { ok: false, why: `it has more than ${GUIDE_MAP_MAX_STEPS} steps` };
  const base = String(origin || (host ? `https://${host}` : '')).replace(/\/$/, '');
  const declared = new Map((op.inputs || []).map((i) => [keyOf(i.name), i]));
  const out = [], used = new Set(), left = [];
  const add = (s) => { out.push({ id: `g${out.length + 1}`, ...s }); };
  const urlOf = (u) => (/^https:\/\//i.test(u) ? u : /^\//.test(u) && base ? base + u : '');

  // Where it starts, when the guide says with an address or a path.
  const start = String(op.start || '').trim();
  if (steps.every((s) => !GO.test(s))) { const u = urlOf((/^(https:\/\/\S+|\/\S*)/.exec(start) || [])[1] || ''); if (u) add({ do: 'navigate', url: u }); }

  for (const [i, line] of steps.entries()) {
    const n = i + 1;
    let m;
    if ((m = TYPE.exec(line))) {
      const name = m[1] ? keyOf(m[1]) : '';
      if (name && !declared.has(name)) return { ok: false, why: `step ${n} uses {${m[1]}}, which the operation does not list under Inputs` };
      if (name) used.add(name);
      add({ do: 'type', target: { name: m[3] }, label: m[3], text: name ? `{${name}}` : m[2], ...(ENTER.test(m[4] || '') ? { submit: true } : {}) });
    } else if ((m = CHOOSE.exec(line))) {
      const name = m[1] ? keyOf(m[1]) : '';
      if (name && !declared.has(name)) return { ok: false, why: `step ${n} uses {${m[1]}}, which the operation does not list under Inputs` };
      if (name) used.add(name);
      add({ do: 'select', target: { name: m[3] }, label: m[3], option: name ? `{${name}}` : m[2] });
    } else if ((m = GO.exec(line))) {
      const u = urlOf(m[1]); if (!u) return { ok: false, why: `step ${n} goes to an address a map cannot use (${short(m[1])})` };
      add({ do: 'navigate', url: u });
    } else if ((m = PRESS.exec(line))) {
      const keys = m[1].replace(/\bEsc\b/gi, 'Escape').replace(/\bReturn\b/gi, 'Enter');
      add({ do: 'press', keys, ...(m[2] ? { target: { name: m[2] }, label: m[2] } : {}) });
    } else if ((m = TICK.exec(line))) {
      add({ do: 'check', target: { name: m[3] }, label: m[3], on: !m[2] });
    } else if ((m = HOVER.exec(line))) {
      add({ do: 'hover', target: { name: m[1] }, label: m[1] });
    } else if ((m = SCROLL.exec(line))) {
      add({ do: 'scroll', target: { name: m[3] }, label: m[3], to: m[2] ? m[2].toLowerCase() : m[1].toLowerCase() });
    } else if ((m = CLICK.exec(line))) {
      const risk = riskFor(m[1]);
      add({ do: 'click', target: { name: m[1] }, label: m[1], ...(risk ? { risk } : {}) });
    } else if (LOOKS.test(line)) {
      left.push(short(line));
    } else if (CLICKISH.test(line)) {
      add({ do: 'click', who: 'ai', goal: short(line).slice(0, 300) });
    } else {
      return { ok: false, why: `step ${n} ("${short(line)}") is a judgment, not an action a map can do` };
    }
  }
  if (!out.some((s) => s.do !== 'navigate' && s.do !== 'press' && s.do !== 'scroll' && s.do !== 'hover')) return { ok: false, why: 'there is nothing in it to click or type' };

  // What the guide says to ask first is asked before the last action, as a plain question to the user.
  const askFirst = String(op.ask_first || '').replace(/\s+/g, ' ').trim();
  if (askFirst) {
    const at = out.map((s) => s.do).lastIndexOf(out.at(-1).do);
    out.splice(at, 0, { id: 'ask-first', do: 'confirm', question: `Before the last step: ${askFirst}`.slice(0, 300) });
  }
  const inputs = {};
  for (const name of used) { const note = declared.get(name)?.note; inputs[name] = { ask: note ? `${String(note).replace(/[?.]$/, '')}?` : `What is the ${name.replace(/_/g, ' ')}?`, required: true }; }
  const v = validateMap({ version: 1, name: slug(op.name), host, goal: String(op.name || '').slice(0, 300), inputs, steps: out });
  if (!v.ok) return { ok: false, why: v.errors[0] };
  return { ok: true, map: v.map, left };
}
