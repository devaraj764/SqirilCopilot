// Turns the numbered lines of a saved flow into browser actions that code can run without asking the model, so a flow that worked before
// runs the same way, fast, every time. This is a strict parser, not an AI: a line is run only when it matches one of the patterns below
// from its first word to its last. Anything else ("Wait until the download finishes", "Click X if it shows", "Open the page for {video}")
// stops the run at that line, and the model carries on from there with the lines that are left. No Electron or page imports: tests use it.

const QUOTE = '["“]([^"”]+)["”]';
const FIELD_WORDS = '(?:field|box|input|textbox|text box)';
const KEYS = { enter: 'Enter', return: 'Enter', tab: 'Tab', escape: 'Escape', esc: 'Escape', arrowdown: 'ArrowDown', arrowup: 'ArrowUp', backspace: 'Backspace', space: 'Space' };
const PLACEHOLDER = /\{([a-z][a-z0-9_]*)\}/gi;
const STEP = /^\s*(?:\d+[.)]|[-*])\s+(.*)$/;
const META = /^\s*(command|ask|when)\s*:/i;
const DONE_WHEN = /^\s*(?:#+\s*)?done when\b/i;
const START = /^\s*start\s*:\s*(\S+)\s*$/i;
const START_AT = /^\s*Start at (https?:\/\/\S+?)\.\s+These steps were recorded\b/i; // the line a recorded flow begins with
const START_REWRITTEN = /^\s*Start from (\S+) \(go there only if you are not already on that page\)\.?\s*$/i;

export const MAX_RUN = 15; // do_steps takes at most this many in one call

const PATTERNS = [
  // Click "Name" | Click on the button "Name" | Click the "Name" link
  [new RegExp(`^click(?:\\s+on)?\\s+(?:the\\s+)?(?:(?:button|link|tab|menu item|menuitem|checkbox|option|icon)\\s+)?${QUOTE}(?:\\s+(?:button|link|tab|icon|box|field))?(?:\\s+at\\s+the\\s+(?:top|bottom|left|right)\\b[^"]*|\\s+at\\s+\\(\\d+,\\s*\\d+\\)\\s+of\\s+a\\s+\\d+x\\d+\\s+page)?$`, 'i'),
    (m) => ({ tool: 'click', name: m[1] })],
  // Type "text" into "Field" | Type {key} into the "Field" field [and press Enter]
  [new RegExp(`^(?:type|enter|write)\\s+(?:${QUOTE}|\\{([a-z][a-z0-9_]*)\\})\\s+(?:into|in)\\s+(?:the\\s+)?${QUOTE}(?:\\s+${FIELD_WORDS})?(\\s*(?:,|and|,?\\s*then)?\\s*(?:and\\s+)?press(?:ing)?\\s+enter)?$`, 'i'),
    (m) => ({ tool: 'type', field: m[3], ...(m[1] != null ? { text: m[1] } : { text: `{${m[2]}}` }), ...(m[4] ? { submit: true } : {}) })],
  // Type {key} into the box | into that message box: the field that was just clicked (only allowed right after a click)
  [new RegExp(`^(?:type|enter|write)\\s+(?:${QUOTE}|\\{([a-z][a-z0-9_]*)\\})\\s+(?:into|in)\\s+(?:the|that)\\s+(?:[a-z]+\\s+)?${FIELD_WORDS}(\\s*(?:,|and|,?\\s*then)?\\s*(?:and\\s+)?press(?:ing)?\\s+enter)?$`, 'i'),
    (m) => ({ tool: 'type', focused: true, ...(m[1] != null ? { text: m[1] } : { text: `{${m[2]}}` }), ...(m[3] ? { submit: true } : {}) })],
  // Type "text" (as a recording writes it: a JSON string, into the field that was just clicked). It is typed exactly as recorded: no {placeholders}.
  [/^type\s+("(?:[^"\\]|\\.)*")$/i, (m) => { let t; try { t = JSON.parse(m[1]); } catch { return null; } return typeof t === 'string' && t ? { tool: 'type', focused: true, literal: true, text: t } : null; }],
  // Press Enter | Press Tab ...
  [new RegExp(`^press\\s+(${Object.keys(KEYS).join('|')})$`, 'i'), (m) => ({ tool: 'press_key', key: KEYS[m[1].toLowerCase()] })],
  // Go to https://... | Open {url}
  [/^(?:go to|open|navigate to|visit)\s+(?:the\s+)?(https?:\/\/\S+|\{[a-z][a-z0-9_]*\}|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/\S*)?)(?:\s+(?:and|then)\s+wait\s+(?:until|for)\b.*)?$/i,
    (m) => ({ tool: 'navigate', url: /^(https?:|\{)/i.test(m[1]) ? m[1] : `https://${m[1]}` })],
  [/^scroll\s+(up|down)(?:\s+\d+\s*px)?$/i, (m) => ({ tool: 'scroll', direction: m[1].toLowerCase() })],
  [/^wait\s+(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|secs?|seconds?)$/i, (m) => ({ tool: 'wait', ms: Math.min(5000, Math.round(parseFloat(m[1]) * (/^m/i.test(m[2]) ? 1 : 1000))) })],
];

/** Fill {key} in a string from `inputs`. Returns { text } or { missing: 'key' }. */
function fill(str, inputs) {
  let missing = '';
  const text = String(str).replace(PLACEHOLDER, (all, k) => {
    const v = inputs[k] ?? inputs[k.toLowerCase()];
    if (v == null || String(v) === '') { missing ||= k; return all; }
    return String(v);
  });
  return missing ? { missing } : { text };
}

const WAIT_UNTIL = /^wait\s+(?:until|for|till)\b/i;

/** One flow line (without its number) -> { step } | { skip } (a "wait until..." that the next step's own look-for-it covers) | { why } when code should not run it. */
export function compileLine(line, inputs = {}) {
  const s = String(line).trim().replace(/[.;]+$/, '').replace(/^(?:then|next|now)[,:]?\s+/i, '');
  if (WAIT_UNTIL.test(s) && !/\b(?:if|unless)\b/i.test(s)) return { skip: true };
  if (/^\(the page changed to\b.*\)$/i.test(s)) return { skip: true }; // a note a recording leaves between steps
  for (const [re, make] of PATTERNS) {
    const m = re.exec(s);
    if (!m) continue;
    const step = make(m);
    if (!step) continue;
    for (const k of ['name', 'field', 'text', 'url']) {
      if (step[k] == null || (k === 'text' && step.literal)) continue;
      const f = fill(step[k], inputs);
      if (f.missing) return { why: `the flow needs {${f.missing}}, which was not given` };
      step[k] = f.text;
    }
    delete step.literal;
    if (step.tool === 'navigate' && !/^https?:\/\/\S+$/i.test(step.url)) return { why: 'the address to open is not a full http(s) address' };
    return { step };
  }
  return { why: 'it needs a decision or a check that code cannot make' };
}

/**
 * The flow's body -> { start, steps, stop, rest }. hold(line) -> true keeps a step for the model (see run_flow: steps that need the user's approval).
 *  steps: actions for do_steps, in order, up to the first line that cannot run by itself or MAX_RUN actions
 *  lines: for each of those actions, the number of the flow line it came from (so a failure names the flow's own line)
 *  stop:  null when every step line compiled, else { n, line, why } for the first one that did not (n counts step lines from 1)
 *  rest:  the step lines from the stop on, as written, for the model to carry on with
 *  tail:  "wait until..." lines at the very end: nothing to run, the model checks that they came true
 *  start: the address the flow begins at (a "start:" line), if it has one
 */
export function compileFlow(body, inputs = {}, max = MAX_RUN, { hold } = {}) {
  const steps = [], lines = [], rest = [], pending = [];
  let start = '', stop = null, n = 0;
  for (const raw of String(body || '').split('\n')) {
    if (DONE_WHEN.test(raw)) break; // everything after this is what to check, not what to do
    const sm = START.exec(raw) || START_REWRITTEN.exec(raw) || START_AT.exec(raw);
    if (sm) { if (!start) start = sm[1]; continue; }
    if (META.test(raw) || /^\s*(#|:::)/.test(raw)) continue;
    const m = STEP.exec(raw);
    if (!m) continue; // prose between the steps
    n++;
    if (stop) { rest.push(`${n}. ${m[1].trim()}`); continue; }
    if (steps.length >= max) { stop = { n, line: m[1].trim(), why: `a single run does the first ${max} steps` }; rest.push(`${n}. ${m[1].trim()}`); continue; }
    // A step that posts, sends, buys or deletes is never run by code: the model asks the user first, then does it.
    const c = hold && hold(m[1]) ? { why: 'it posts, sends, buys or deletes something: ask the user first (confirm_with_user), then do it' } : compileLine(m[1], inputs);
    if (c.skip) { pending.push(`${n}. ${m[1].trim()}`); continue; }
    if (c.step && c.step.focused && steps.at(-1)?.tool !== 'click') c.why = 'it types into a field that no step has clicked yet', c.step = null;
    if (c.step) { delete c.step.focused; pending.length = 0; steps.push(c.step); lines.push(n); continue; }
    stop = { n, line: m[1].trim(), why: c.why };
    rest.push(...pending, `${n}. ${m[1].trim()}`); pending.length = 0;
  }
  // "Wait until ..." lines with no step after them are what the flow expects at the end: the model checks them.
  return { start, steps, lines, stop, rest, tail: stop ? [] : pending, total: n };
}

/**
 * The wording rule for writing a flow, in one place: the prompts that make flows use it, so a flow runs by itself (run_flow) instead of
 * needing the model for every step.
 */
export const RUNNABLE_STYLE = `Write each plain action so that code can run it, in exactly these forms (the label in quotes, as shown on the page):
  Click "Label"            Type {input} into "Field label"  (add "and press Enter" if it submits)
  Go to the-site.com       Press Enter / Tab / Escape       Scroll down / up       Wait 2 seconds
Put anything that needs a look or a decision in its own line ("Check that ...", "If ..., then ..."), never inside an action line: do not write 'Click "Send" and check it was sent'. Lines like "Wait until the results list appears" are fine: they are skipped when another step follows and checked at the end.`;

const ACTION_START = /^(?:then\s+)?(?:click|type|enter|write|go to|open|navigate to|visit|press|scroll|wait)\b/i;
const NEEDS_LOOK = /\b(?:if|unless|otherwise|check|make sure|ensure|verify|confirm|ask|find|choose|pick|decide|whichever|first|last|any|each|every)\b/i;

/** Action lines of a flow that are written loosely, though a plain form would do: [{ n, line }] (n counts the step lines from 1). */
export function looseSteps(steps) {
  const out = [];
  (Array.isArray(steps) ? steps : []).forEach((raw, i) => {
    const line = String(raw).replace(/^\s*(?:\d+[.)]|[-*])\s+/, '').trim();
    if (!ACTION_START.test(line) || NEEDS_LOOK.test(line)) return; // not an action, or one that really needs a look
    if (compileLine(line, new Proxy({}, { get: (_, k) => (typeof k === 'string' ? 'x' : undefined) })).why) out.push({ n: i + 1, line });
  });
  return out;
}
