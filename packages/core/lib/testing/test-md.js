// Tests written as plain markdown: one numbered line per step, in a fixed set of sentences.
// This is a strict parser, not an AI: a line that does not match a pattern is an error that names the line.
// The result is the same spec the runner already uses (see webtest.js), so a test behaves the same either way.
// No Electron imports here: the command-line runner uses this file too.

const ROLES = ['button', 'link', 'checkbox', 'radio', 'tab', 'menuitem', 'textbox', 'combobox', 'slider', 'heading', 'dialog', 'switch', 'option'];
const KEYS = { enter: 'Enter', tab: 'Tab', escape: 'Escape', esc: 'Escape', arrowdown: 'ArrowDown', arrowup: 'ArrowUp', backspace: 'Backspace', space: 'Space' };
const Q = '"((?:[^"\\\\]|\\\\.)*)"';
const unq = (s) => s.replace(/\\(.)/g, '$1');
const q = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

// Screens a test can run on (header "device: phone"). Phone and tablet are mobile: touch, a mobile user agent, mobile layout.
export const DEVICES = { phone: { width: 390, height: 844, dpr: 3, mobile: true }, tablet: { width: 820, height: 1180, dpr: 2, mobile: true }, desktop: { width: 1366, height: 768, dpr: 1, mobile: false } };

/** "phone", "tablet 768x1024", "desktop", "1280x720" -> { name, width, height, dpr, mobile }; null when it is not one of those. */
export function parseDevice(text) {
  const m = /^(?:(phone|tablet|desktop)\b\s*)?(?:(\d{3,4})\s*[x×]\s*(\d{3,4}))?$/i.exec(String(text || '').trim());
  if (!m || (!m[1] && !m[2])) return null;
  const name = (m[1] || 'desktop').toLowerCase(), d = DEVICES[name];
  const width = m[2] ? +m[2] : d.width, height = m[3] ? +m[3] : d.height;
  if (width < 200 || height < 200 || width > 3840 || height > 3840) return null;
  return { name, width, height, dpr: d.dpr, mobile: d.mobile };
}

export const GRAMMAR = [
  'Start as a new visitor',
  'Go to https://example.com',
  'Click [button|link|...] "Name" [in "Card or row"] [number 2] [(if shown)]      (or a selector: Click `.css`)',
  'Hover over [button|link|...] "Name" [in "Card or row"] [(if shown)]      (opens menus and tooltips)',
  'Type "value" into "Field label" [key by key] [and press Enter] [(if shown)]      (key by key = real key presses)',
  'Press Enter | Tab | Escape | ArrowDown | ArrowUp | Backspace | Space',
  'Wait for the text "..." | Wait for the URL to contain "..." | Wait for "Name"',
  'Screenshot "name"',
  'Do flow "name" [with key "value" [and key "value" ...]]      (runs the steps of a saved flow, .sqiril/flows/name.md, with {key} filled in)',
  'When GET /api/x returns 500 [with {"json": 1} | with "text"] | When POST /api/x fails | When GET /api/x takes 3 seconds      (fakes that request from here on)',
  'Expect the text "..." | Expect no text "..." | Expect the URL to contain "..." | Expect the title to contain "..."',
  'Expect "Name" to be visible | to be hidden | to have the value "..."',
  'Expect the page to look like "name" | Expect "Name" to look like "name" [within 2%]      (compares with a saved screenshot)',
  'Expect POST /api/order returns 200 once   (or: Expect a request to /api/x [returns 200] [once|never|3 times])',
  'Expect no console errors | no console warnings | no failed requests | no accessibility errors',
  'Expect local storage "key" [equals "v" | is missing]   (same for session storage)',
  'Expect cookie "name" [equals "v"] [same site lax] [secure] [http only] [is missing]',
].join('\n');

// A target: [the] [role] ["Name" | text "Name" | labelled "Name" | `css`] [in "Container"] [number N]
function target(s, defKey) {
  const m = new RegExp(`^(?:the\\s+)?(?:(${ROLES.join('|')})\\s+)?(?:(text|labelled)\\s+)?(?:${Q}|\`([^\`]*)\`)(?:\\s+in\\s+${Q})?(?:\\s+number\\s+(\\d+))?$`, 'i').exec(s.trim());
  if (!m) return null;
  const t = {};
  if (m[1]) t.role = m[1].toLowerCase();
  if (m[4] != null) t.selector = m[4];
  else t[m[2] ? (m[2].toLowerCase() === 'text' ? 'text' : 'label') : defKey] = unq(m[3]);
  if (m[5] != null) t.within = unq(m[5]);
  if (m[6] != null) { if (+m[6] < 1) return null; t.index = +m[6] - 1; }
  return t;
}

function step(text) {
  let m;
  const t = text.trim().replace(/\.$/, '');
  if (/^start as a new visitor$/i.test(t)) return { do: 'reset_site' };
  if ((m = /^(?:go to|open|visit)\s+(https?:\/\/\S+)$/i.exec(t))) return { do: 'goto', url: m[1] };
  if ((m = /^click\s+(.+?)(\s*\(if shown\))?$/i.exec(t))) { const tg = target(m[1], 'text'); if (!tg) return null; return { do: 'click', ...tg, ...(m[2] ? { optional: true } : {}) }; }
  if ((m = /^hover(?:\s+over)?\s+(.+?)(\s*\(if shown\))?$/i.exec(t))) { const tg = target(m[1], 'text'); if (!tg) return null; return { do: 'hover', ...tg, ...(m[2] ? { optional: true } : {}) }; }
  if ((m = new RegExp(`^type\\s+${Q}\\s+into\\s+(.+?)(\\s+key by key)?(\\s+and press enter)?(\\s*\\(if shown\\))?$`, 'i').exec(t))) { const tg = target(m[2], 'label'); if (!tg) return null; return { do: 'type', ...tg, value: unq(m[1]), ...(m[3] ? { keys: true } : {}), ...(m[4] ? { submit: true } : {}), ...(m[5] ? { optional: true } : {}) }; }
  if ((m = /^press\s+(\w+)$/i.exec(t))) return KEYS[m[1].toLowerCase()] ? { do: 'press', key: KEYS[m[1].toLowerCase()] } : null;
  if ((m = new RegExp(`^wait for the text\\s+${Q}$`, 'i').exec(t))) return { do: 'wait_for', text_visible: unq(m[1]) };
  if ((m = new RegExp(`^wait for the url to contain\\s+${Q}$`, 'i').exec(t))) return { do: 'wait_for', url_contains: unq(m[1]) };
  if ((m = /^wait for\s+(.+)$/i.exec(t))) { const tg = target(m[1], 'text'); return tg ? { do: 'wait_for', ...tg } : null; }
  if ((m = new RegExp(`^screenshot\\s+${Q}$`, 'i').exec(t))) return { do: 'screenshot', name: unq(m[1]) };
  if ((m = /^when\s+(?:(get|post|put|patch|delete)\s+|a request to\s+)(\S+)\s+(.+)$/i.exec(t))) {
    const v = { do: 'mock', url_contains: m[2] }; if (m[1]) v.method = m[1].toUpperCase();
    let x;
    if (/^fails$/i.test(m[3])) v.fail = true;
    else if ((x = /^takes\s+(\d+(?:\.\d+)?)\s+seconds?$/i.exec(m[3]))) { v.delay_ms = Math.round(+x[1] * 1000); if (v.delay_ms > 30000) return null; }
    else if ((x = /^returns\s+(\d{3})(?:\s+with\s+(.+))?$/i.exec(m[3]))) {
      v.status = +x[1];
      if (x[2] != null) { const b = x[2].trim(), qm = new RegExp(`^${Q}$`).exec(b); if (qm) v.body = unq(qm[1]); else { try { JSON.parse(b); } catch { return null; } v.json = b; } }
    } else return null;
    return v;
  }
  if ((m = new RegExp(`^do flow\\s+${Q}(?:\\s+with\\s+(.+))?$`, 'i').exec(t))) {
    const name = flowName(unq(m[1])); if (!name) return null;
    const v = {}; let rest = (m[2] || '').trim(), x;
    while (rest) {
      if (!(x = new RegExp(`^(?:,\\s*|and\\s+)?(\\w+)\\s+${Q}\\s*`, 'i').exec(rest))) return null;
      v[x[1]] = unq(x[2]); rest = rest.slice(x[0].length);
    }
    return { do: 'flow', name, ...(Object.keys(v).length ? { with: v } : {}) };
  }
  if ((m = /^expect\s+(.+)$/i.exec(t))) { const e = expectation(m[1].trim()); return e ? { do: 'expect', expect: e } : null; }
  return null;
}

function expectation(s) {
  let m;
  if ((m = new RegExp(`^the text\\s+${Q}$`, 'i').exec(s))) return { text: unq(m[1]) };
  if ((m = new RegExp(`^no text\\s+${Q}$`, 'i').exec(s))) return { no_text: unq(m[1]) };
  if ((m = new RegExp(`^the url to contain\\s+${Q}$`, 'i').exec(s))) return { url_contains: unq(m[1]) };
  if ((m = new RegExp(`^the title to contain\\s+${Q}$`, 'i').exec(s))) return { title_contains: unq(m[1]) };
  if (/^no console errors$/i.test(s)) return { no_console_errors: true };
  if (/^no console warnings$/i.test(s)) return { no_console_warnings: true };
  if (/^no failed requests$/i.test(s)) return { no_failed_requests: true };
  if (/^no accessibility (?:errors|problems)$/i.test(s)) return { no_accessibility_errors: true };
  if ((m = new RegExp(`^(local|session) storage\\s+${Q}(?:\\s+(is missing)|\\s+equals\\s+${Q})?$`, 'i').exec(s))) {
    const v = { key: unq(m[2]) }; if (m[3]) v.exists = false; if (m[4] != null) v.equals = unq(m[4]);
    return { [m[1].toLowerCase() === 'local' ? 'local_storage' : 'session_storage']: v };
  }
  if ((m = new RegExp(`^cookie\\s+${Q}(.*)$`, 'i').exec(s))) {
    const v = { name: unq(m[1]) }; let rest = m[2].trim(), x;
    while (rest) {
      if ((x = /^is missing\b\s*/i.exec(rest))) v.exists = false;
      else if ((x = new RegExp(`^equals\\s+${Q}\\s*`, 'i').exec(rest))) v.equals = unq(x[1]);
      else if ((x = /^same site\s+(lax|strict|none)\b\s*/i.exec(rest))) v.same_site = x[1].toLowerCase();
      else if ((x = /^secure\b\s*/i.exec(rest))) v.secure = true;
      else if ((x = /^http only\b\s*/i.exec(rest))) v.http_only = true;
      else return null;
      rest = rest.slice(x[0].length);
    }
    return { cookie: v };
  }
  if ((m = /^(?:(get|post|put|patch|delete|head)\s+|a request to\s+)(\S+?)(?:\s+returns\s+(\d{3}))?(?:\s+(once|never|(\d+) times?))?$/i.exec(s))) {
    const v = { url_contains: m[2] }; if (m[1]) v.method = m[1].toUpperCase(); if (m[3]) v.status = +m[3];
    if (m[4]) v.count = /^once$/i.test(m[4]) ? 1 : /^never$/i.test(m[4]) ? 0 : +m[5];
    return { request_made: v };
  }
  if ((m = new RegExp(`^(.+?)\\s+to look like\\s+${Q}(?:\\s+within\\s+(\\d+(?:\\.\\d+)?\\s*%))?$`, 'i').exec(s))) {
    const name = unq(m[2]); if (!/[a-z0-9]/i.test(name)) return null;
    const v = { name }; if (m[3] != null) { const tol = +m[3].replace('%', '') / 100; if (!(tol <= 0.5)) return null; v.tolerance = tol; }
    if (/^the page$/i.test(m[1].trim())) return { look: v };
    const tg = target(m[1], 'text'); return tg ? { look: { ...v, target: tg } } : null;
  }
  if ((m = new RegExp(`^(.+?)\\s+to have the value\\s+${Q}$`, 'i').exec(s))) { const tg = target(m[1], 'label'); return tg ? { value: { target: tg, equals: unq(m[2]) } } : null; }
  if ((m = /^(.+?)\s+to be (visible|hidden)$/i.exec(s))) { const tg = target(m[1], 'text'); return tg ? { [m[2].toLowerCase()]: tg } : null; }
  return null;
}

/** A flow's file name: "Check out" -> "check-out". '' when nothing is left. */
export const flowName = (s) => String(s || '').trim().toLowerCase().replace(/\.md$/, '').replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

/** A leading "---" front matter block: { meta: { key: value }, body, offset (lines it took) }. */
export function frontMatter(text) {
  const t = String(text || '').replace(/\r/g, '');
  const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(t);
  if (!m) return { meta: {}, body: t, offset: 0 };
  const meta = {};
  for (const l of m[1].split('\n')) { const kv = /^([A-Za-z_]+):\s*(.*)$/.exec(l); if (kv) meta[kv[1].toLowerCase()] = kv[2].trim(); }
  return { meta, body: t.slice(m[0].length), offset: m[0].split('\n').length - (m[0].endsWith('\n') ? 1 : 0) };
}

/** Read a markdown test (or flow). Returns { name, start, device?, steps }, or throws "line N: ..." for the first line it cannot read. */
export function parseTestMd(md, { title = '' } = {}) {
  const fm = frontMatter(md);
  const lines = [...Array(fm.offset).fill(''), ...fm.body.split('\n')];
  const spec = { name: '', start: '', steps: [] };
  for (const [i, raw] of lines.entries()) {
    const line = raw.trim(), at = `line ${i + 1}`;
    if (!line || /^(>|\/\/|<!--)/.test(line) || /^#{2,}\s/.test(line) || /^-{3,}$/.test(line)) continue; // blank lines, comments, section headings
    let m;
    if ((m = /^#\s+(.+)$/.exec(line))) { if (!spec.name) spec.name = m[1].trim(); continue; }
    if ((m = /^start\s*:\s*(\S+)$/i.exec(line))) { spec.start = m[1]; continue; }
    if ((m = /^device\s*:\s*(.+)$/i.exec(line))) { if (!parseDevice(m[1])) throw new Error(`${at}: device must be phone, tablet or desktop, optionally with a size (phone 360x740), or a size like 1280x720; got "${m[1]}".`); spec.device = m[1].trim().toLowerCase(); continue; }
    if ((m = /^(?:\d+[.)]|[-*])\s+(.+)$/.exec(line))) {
      const s = step(m[1]);
      if (!s) throw new Error(`${at}: I do not understand "${m[1]}". The sentences I know are:\n${GRAMMAR}`);
      spec.steps.push(s);
      continue;
    }
    throw new Error(`${at}: expected a numbered step ("1. Click ..."), "start: <url>", "device: phone", a "# Title" or a "> note", got "${line.slice(0, 60)}".`);
  }
  if (!spec.name) spec.name = title;
  if (!spec.name) throw new Error('The test needs a title: a first line like "# Buy a mug".');
  if (!spec.steps.length) throw new Error('The test has no steps: add numbered lines like "1. Click \\"Add to cart\\"".');
  return spec;
}

const tgText = (s, defKey) => {
  const quoted = s.selector ? '`' + s.selector + '`' : (s.text != null && defKey !== 'text' ? 'text ' : s.label != null && defKey !== 'label' ? 'labelled ' : '') + q(s.text ?? s.label ?? '');
  return [s.role, quoted].filter(Boolean).join(' ') + (s.within ? ` in ${q(s.within)}` : '') + (Number.isInteger(s.index) ? ` number ${s.index + 1}` : '');
};

function expectText(k, v) {
  switch (k) {
    case 'text': return `the text ${q(v)}`;
    case 'no_text': return `no text ${q(v)}`;
    case 'url_contains': return `the URL to contain ${q(v)}`;
    case 'title_contains': return `the title to contain ${q(v)}`;
    case 'no_console_errors': return 'no console errors';
    case 'no_console_warnings': return 'no console warnings';
    case 'no_failed_requests': return 'no failed requests';
    case 'no_accessibility_errors': return 'no accessibility errors';
    case 'visible': case 'hidden': return `${tgText(typeof v === 'string' ? { text: v } : v, 'text')} to be ${k}`;
    case 'value': return `${tgText(v.target || {}, 'label')} to have the value ${q(v.equals)}`;
    case 'look': return `${v.target ? tgText(v.target, 'text') : 'the page'} to look like ${q(v.name)}${v.tolerance != null ? ` within ${+(v.tolerance * 100).toFixed(3)}%` : ''}`;
    case 'local_storage': case 'session_storage': return `${k === 'local_storage' ? 'local' : 'session'} storage ${q(v.key)}${v.exists === false ? ' is missing' : v.equals != null ? ` equals ${q(v.equals)}` : ''}`;
    case 'cookie': return `cookie ${q(v.name)}${v.exists === false ? ' is missing' : ''}${v.equals != null ? ` equals ${q(v.equals)}` : ''}${v.same_site ? ` same site ${v.same_site}` : ''}${v.secure ? ' secure' : ''}${v.http_only ? ' http only' : ''}`;
    case 'request_made': return `${v.method ? String(v.method).toUpperCase() + ' ' : 'a request to '}${v.url_contains}${v.status != null ? ` returns ${v.status}` : ''}${v.count != null ? (v.count === 1 ? ' once' : v.count === 0 ? ' never' : ` ${v.count} times`) : ''}`;
    default: return null;
  }
}

/** Write a spec as markdown. Throws if a step cannot be said in the fixed sentences (then keep it as JSON). */
export function specToMd(spec) {
  const out = [`# ${spec.name}`];
  if (spec.start) out.push(`start: ${spec.start}`);
  if (spec.device) out.push(`device: ${spec.device}`);
  out.push('');
  spec.steps.forEach((s, n) => {
    let t;
    switch (s.do) {
      case 'reset_site': t = 'Start as a new visitor'; break;
      case 'goto': t = `Go to ${s.url}`; break;
      case 'click': t = `Click ${tgText(s, 'text')}${s.optional ? ' (if shown)' : ''}`; break;
      case 'hover': t = `Hover over ${tgText(s, 'text')}${s.optional ? ' (if shown)' : ''}`; break;
      case 'type': t = `Type ${q(s.value)} into ${tgText(s, 'label')}${s.keys ? ' key by key' : ''}${s.submit ? ' and press Enter' : ''}${s.optional ? ' (if shown)' : ''}`; break;
      case 'press': t = `Press ${s.key}`; break;
      case 'wait_for': t = s.text_visible ? `Wait for the text ${q(s.text_visible)}` : s.url_contains ? `Wait for the URL to contain ${q(s.url_contains)}` : `Wait for ${tgText(s, 'text')}`; break;
      case 'screenshot': t = `Screenshot ${q(s.name || 'step')}`; break;
      case 'flow': t = `Do flow ${q(s.name)}${Object.entries(s.with || {}).map(([k, v], i) => `${i ? ' and' : ' with'} ${k} ${q(v)}`).join('')}`; break;
      case 'mock': t = `When ${s.method ? s.method + ' ' : 'a request to '}${s.url_contains} ${s.fail ? 'fails' : s.delay_ms != null ? `takes ${s.delay_ms / 1000} seconds` : `returns ${s.status}${s.json != null ? ' with ' + s.json : s.body != null ? ' with ' + q(s.body) : ''}`}`; break;
      case 'expect': {
        const parts = Object.entries(s.expect).map(([k, v]) => expectText(k, v));
        if (parts.length !== 1 || parts[0] == null) { // one check per line; split several into several lines
          Object.entries(s.expect).forEach(([k, v]) => { const x = expectText(k, v); if (x == null) throw new Error(`step ${n + 1}: cannot write check "${k}" as markdown`); out.push(`${out.filter((l) => /^\d+\. /.test(l)).length + 1}. Expect ${x}`); });
          return;
        }
        t = `Expect ${parts[0]}`; break;
      }
      default: throw new Error(`step ${n + 1}: cannot write "${s.do}" as markdown`);
    }
    if (s.timeout_ms) throw new Error(`step ${n + 1}: timeout_ms cannot be written as markdown`);
    out.push(`${out.filter((l) => /^\d+\. /.test(l)).length + 1}. ${t}`);
  });
  return out.join('\n') + '\n';
}

/** {key} placeholders in a flow's text, in order of first use. */
export const placeholders = (text) => [...new Set([...String(text || '').matchAll(/\{(\w+)\}/g)].map((m) => m[1]))];

/**
 * Replace every "Do flow" step with the steps of that flow. flowText(name) returns the flow file's text, or null when there is none.
 * The flow's {key} placeholders are filled from the step's "with" values (in quoted text they are escaped, so a value may hold quotes);
 * a missing one is an error. A flow's "start:" becomes a "Go to" step. Flows may use flows, up to 3 deep, never themselves.
 */
export function expandFlows(spec, flowText, depth = 0, chain = []) {
  if (!spec.steps.some((s) => s.do === 'flow')) return spec;
  const steps = [];
  spec.steps.forEach((s, n) => {
    if (s.do !== 'flow') { steps.push(s); return; }
    const at = `step ${n + 1} (Do flow "${s.name}")`;
    if (chain.includes(s.name)) throw new Error(`${at}: the flow uses itself (${[...chain, s.name].join(' -> ')}).`);
    if (depth >= 3) throw new Error(`${at}: flows can use other flows only 3 deep.`);
    const text = flowText(s.name);
    if (text == null) throw new Error(`${at}: there is no flow "${s.name}" (.sqiril/flows/${s.name}.md).`);
    const given = s.with || {}, need = placeholders(frontMatter(text).body);
    const missing = need.filter((k) => given[k] == null);
    if (missing.length) throw new Error(`${at}: the flow needs ${missing.map((k) => `${k} "..."`).join(' and ')} (Do flow "${s.name}" with ${need.map((k) => `${k} "..."`).join(' and ')}).`);
    const unknown = Object.keys(given).filter((k) => !need.includes(k));
    if (unknown.length) throw new Error(`${at}: the flow has no {${unknown.join('}, {')}}; it takes ${need.length ? need.map((k) => `{${k}}`).join(', ') : 'no inputs'}.`);
    // Fill quoted text with escaped values and bare text (addresses) as is.
    const filled = text.split('\n').map((line) => line.replace(/"((?:[^"\\]|\\.)*)"/g, (qm) => qm.replace(/\{(\w+)\}/g, (m, k) => (k in given ? given[k].replace(/\\/g, '\\\\').replace(/"/g, '\\"') : m))).replace(/\{(\w+)\}/g, (m, k) => (k in given ? given[k] : m))).join('\n');
    let sub;
    try { sub = parseTestMd(filled, { title: s.name }); } catch (e) { throw new Error(`${at}: in the flow, ${e.message}`); }
    sub = expandFlows(sub, flowText, depth + 1, [...chain, s.name]);
    if (sub.start) steps.push({ do: 'goto', url: sub.start });
    steps.push(...sub.steps);
  });
  return { ...spec, steps };
}
