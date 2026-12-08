// The file a website publishes for Sqiril at https://<site>/.well-known/sqiril.json: its own guide and flows, built from the
// project's .sqiril folder after its tests pass (sqiril-test --publish). Sqiril reads it when the Copilot works on that site
// (site-owner.js), so every Sqiril user gets the site's own knowledge, and because the file lives on the site, it is the site's word.
//   { "sqiril": 1, "id", "name", "description", "matches": [live patterns only], "guide",
//     "flows": [{ "name", "description", "inputs": [], "body": "numbered steps", "checks": ["the page shows \"Thank you\""] }],
//     "checked": "2026-12-06T10:00:00Z", "tests": { "passed": 12, "total": 12 } }
// Also here: the parts of a test that make knowledge (a flow's checks, a flow cut out of a test) and moving development addresses
// to the live site. No Electron here, so all of it is tested on its own.
import { parseTestMd, expandFlows, frontMatter, placeholders, flowName } from './test-md.js';

export const FORMAT = 1;
export const WELL_KNOWN = '/.well-known/sqiril.json';
const GUIDE_MAX = 8000, FLOW_MAX = 12000, FLOWS_MAX = 40, CHECKS_MAX = 6;

export const isDevHost = (h) => /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/i.test(h) || /\.(localhost|local|test)$/i.test(h);
/** Site packs exist only for secure public websites: https, and not localhost, *.local, *.test or a bare IP address. */
export const isPackUrl = (url) => { try { const u = new URL(String(url)); return u.protocol === 'https:' && !isDevHost(u.hostname) && !/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname) && !u.hostname.startsWith('['); } catch { return false; } };
const hostOf = (g) => { const m = /^https?:\/\/([^/]+)/i.exec(String(g || '')); return m ? m[1].replace(/:\d+$/, '').toLowerCase() : ''; };
const bare = (h) => h.replace(/^\*\.?/, '').replace(/^www\./, '');
export function globToRe(g) {
  const esc = String(g).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\\\.\*/g, '\\.*');
  return new RegExp('^' + esc.replace('://*\\.', '://(?:.*\\.)?').replace(/\*/g, '.*') + '$', 'i');
}
const matchesAny = (patterns, url) => patterns.some((g) => { try { return globToRe(g).test(url); } catch { return false; } });

/** The patterns that are not development addresses (localhost, *.local, *.test). */
export const liveMatches = (matches) => (matches || []).map(String).filter((g) => /^https:\/\//i.test(g) && !isDevHost(bare(hostOf(g))));

/** The address a pattern stands for, when it names one site: "https://*.myshop.com/*" -> "https://myshop.com", else ''. */
export function originOfGlob(g) {
  const m = /^(https?):\/\/([^/]+)/i.exec(String(g || ''));
  if (!m) return '';
  const host = m[2].replace(/^\*\./, '');
  return host.includes('*') ? '' : `${m[1].toLowerCase()}://${host.toLowerCase()}`;
}

const URLS = /https?:\/\/[^\s"'`)<>]+/g;
/**
 * Addresses in a flow that belong to the site (match one of its patterns) but to another of its addresses, moved to `origin`:
 * a flow written against http://localhost:5173 then works on https://myshop.com. Other addresses are left alone.
 */
export function localize(text, matches, origin) {
  if (!origin) return String(text || '');
  return String(text || '').replace(URLS, (u) => {
    let x; try { x = new URL(u); } catch { return u; }
    if (x.origin === origin || !matchesAny(matches, u)) return u;
    return origin + x.pathname + x.search + x.hash;
  });
}

/** A test's Expect line as something a person (or the Copilot) can look for, or '' for checks that only a test can do. */
export function checkPhrase(line) {
  const s = String(line || '').trim().replace(/^expect\s+/i, '');
  const Q = '"((?:[^"\\\\]|\\\\.)*)"';
  const rules = [
    [new RegExp(`^the text ${Q}$`, 'i'), (m) => `the page shows "${m[1]}"`],
    [new RegExp(`^no text ${Q}$`, 'i'), (m) => `the page does not show "${m[1]}"`],
    [new RegExp(`^the url to contain ${Q}$`, 'i'), (m) => `the address contains "${m[1]}"`],
    [new RegExp(`^the title to contain ${Q}$`, 'i'), (m) => `the page title contains "${m[1]}"`],
    [new RegExp(`^(?:the )?${Q} to be visible$`, 'i'), (m) => `"${m[1]}" is shown`],
    [new RegExp(`^(?:the )?${Q} to be hidden$`, 'i'), (m) => `"${m[1]}" is not shown`],
    [new RegExp(`^(?:the )?${Q} to have the value ${Q}$`, 'i'), (m) => `"${m[1]}" has the value "${m[2]}"`],
  ];
  for (const [re, f] of rules) { const m = re.exec(s); if (m) return f(m); }
  return '';
}

const STEP = /^\s*(?:\d+[.)]|[-*])\s+(.+)$/;
const stepOf = (text) => { try { return parseTestMd(`# x\n1. ${text}\n`).steps[0]; } catch { return null; } };

/**
 * How to tell a flow worked, from the tests that use it: the Expect lines right after each `Do flow "name"`, with the values the
 * test gave put back as {inputs} ("Thank you, a@b.c!" -> "Thank you, {email}!"). tests: { name: markdown }. Returns phrases.
 */
export function flowChecks(tests, name) {
  const out = [];
  for (const text of Object.values(tests || {})) {
    const steps = String(text || '').replace(/\r/g, '').split('\n').map((l) => STEP.exec(l)?.[1]).filter(Boolean);
    steps.forEach((t, i) => {
      if (!/^do flow\b/i.test(t)) return;
      const s = stepOf(t);
      if (!s || s.name !== flowName(name)) return;
      const given = Object.entries(s.with || {}).filter(([, v]) => String(v).length >= 2).sort((a, b) => b[1].length - a[1].length);
      for (let j = i + 1; j < steps.length && /^expect\b/i.test(steps[j]); j++) {
        let p = checkPhrase(steps[j]);
        if (!p) continue;
        for (const [k, v] of given) p = p.split(v).join(`{${k}}`);
        if (!out.includes(p)) out.push(p);
      }
    });
  }
  return out.slice(0, CHECKS_MAX);
}

/** The "Done when" lines added under a flow for the Copilot. */
export const doneNote = (checks) => (checks?.length ? `\n\nDone when:\n${checks.map((c) => `- ${c}`).join('\n')}` : '');

const kindOf = (t) => (/^expect\b/i.test(t) ? 'expect' : /^(start as a new visitor|when\b)/i.test(t) ? 'setup' : 'action');
const quote = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * Cut steps out of a test into a flow, and put a `Do flow` line in their place.
 * opts: { flow (name), inputs: { key: value as it appears in the test }, from, to (step numbers; by default the first run of steps
 * that are not Expect, When or "Start as a new visitor") }. Returns { flowMd, testMd, from, to }. Nothing is written here.
 */
export function flowFromTest(testMd, { flow, inputs = {}, from, to } = {}) {
  const name = flowName(flow);
  if (!name) throw new Error('Give the flow a name (letters, digits, -).');
  const lines = String(testMd || '').replace(/\r/g, '').split('\n');
  const steps = lines.map((l, i) => ({ i, m: STEP.exec(l) })).filter((x) => x.m).map((x) => ({ i: x.i, text: x.m[1].trim() }));
  if (!steps.length) throw new Error('The test has no steps.');
  let a = Number(from) || 0, b = Number(to) || 0;
  if (!a) { a = steps.findIndex((s) => kindOf(s.text) === 'action') + 1; if (!a) throw new Error('The test has no steps to make a flow of (only checks and setup).'); }
  if (!b) { b = a; while (b < steps.length && kindOf(steps[b].text) === 'action') b++; }
  if (a < 1 || b < a || b > steps.length) throw new Error(`Steps ${a} to ${b} are not in the test (it has ${steps.length}).`);
  const range = steps.slice(a - 1, b);
  const bad = range.map((s, k) => [a + k, kindOf(s.text)]).filter(([, k]) => k !== 'action');
  if (bad.length) throw new Error(`Steps ${bad.map(([n]) => n).join(', ')} are checks or setup (Expect, When, Start as a new visitor), which stay in the test. Choose steps without them (from and to).`);
  let body = range.map((s, k) => `${k + 1}. ${s.text}`).join('\n');
  const keys = Object.entries(inputs || {}).map(([k, v]) => [String(k).toLowerCase().replace(/[^a-z0-9_]/g, '_'), String(v)]).filter(([k, v]) => k && v);
  for (const [k, v] of [...keys].sort((x, y) => y[1].length - x[1].length)) {
    const esc = quote(v).slice(1, -1);
    if (!body.includes(esc)) throw new Error(`"${v}" (for {${k}}) is not in steps ${a} to ${b}.`);
    body = body.split(esc).join(`{${k}}`);
  }
  const start = lines.map((l) => /^\s*start\s*:\s*(\S+)\s*$/i.exec(l)?.[1]).find(Boolean);
  const flowMd = `${a === 1 && start ? `start: ${start}\n\n` : ''}${body}\n`;
  const doLine = `Do flow ${quote(name)}${keys.map(([k, v], j) => `${j ? ' and' : ' with'} ${k} ${quote(v)}`).join('')}`;
  const first = range[0].i, drop = new Set(range.slice(1).map((s) => s.i));
  let n = 0;
  const testOut = [];
  lines.forEach((l, i) => {
    if (drop.has(i)) return;
    const m = /^(\s*)(?:(\d+)([.)])|([-*]))\s+(.+)$/.exec(l);
    if (!m) { testOut.push(l); return; }
    n++;
    testOut.push(`${m[1]}${m[2] ? `${n}${m[3]}` : m[4]} ${i === first ? doLine : m[5]}`);
  });
  return { flowMd, testMd: testOut.join('\n'), from: a, to: b, name };
}

const SECRET = /\b(password|passwd|api[_-]?key|secret|token)\b\s*[:=]\s*['"]?[A-Za-z0-9_\-./+=]{6,}/i;
const sample = (inputs) => Object.fromEntries(inputs.map((k) => [k, 'x']));
/** Throws when a flow does not read (with the other flows of the same set). */
function checkFlow(name, body, all) {
  const inputs = placeholders(body);
  const s = sample(inputs);
  expandFlows(parseTestMd(`# check\n\n1. Do flow ${quote(name)}${inputs.map((k, i) => `${i ? ' and' : ' with'} ${k} ${quote(s[k])}`).join('')}\n`), (n) => all[n] ?? null);
}

/**
 * Build the published file from a project's parts: { site: site.json object or text, guide, flows: { name: md }, tests: { name: md } }.
 * stats: { checked: ISO date, passed, total } when the tests were just run. Throws with the file name on the first problem.
 */
export function buildSiteFile(parts, stats = {}) {
  let site = parts.site;
  if (typeof site === 'string') { try { site = JSON.parse(site); } catch (e) { throw new Error(`site.json: not valid JSON (${e.message}).`); } }
  if (!site || typeof site !== 'object') throw new Error('site.json is missing.');
  if (!site.name) throw new Error('site.json: "name" is required.');
  const all = Array.isArray(site.matches) ? site.matches.map(String) : [];
  const live = liveMatches(all);
  if (!live.length) throw new Error(`site.json: "matches" has only development addresses (${all.join(', ') || 'none'}). Add your live address, e.g. "https://myshop.com/*".`);
  const origin = live.map(originOfGlob).find(Boolean);
  if (!origin) throw new Error(`site.json: no live pattern names one site (${live.join(', ')}). Add one like "https://myshop.com/*".`);
  const bodies = Object.fromEntries(Object.entries(parts.flows || {}).map(([n, t]) => [flowName(n), String(t || '')]));
  const flows = [];
  for (const [n, text] of Object.entries(bodies).slice(0, FLOWS_MAX)) {
    const at = `flows/${n}.md`, fm = frontMatter(text);
    try { checkFlow(n, fm.body, bodies); } catch (e) { throw new Error(`${at}: ${e.message.replace(/^step 1 \(Do flow "[^"]+"\): (in the flow, )?/, '')}`); }
    const body = localize(fm.body.replace(/\r/g, '').trim(), all, origin);
    const stray = (body.match(URLS) || []).find((u) => { try { return isDevHost(new URL(u).hostname); } catch { return false; } });
    if (stray) throw new Error(`${at}: links to ${stray}, which is not one of the addresses in site.json "matches". Add the development address there, so it is moved to ${origin}.`);
    if (SECRET.test(body)) throw new Error(`${at}: contains what looks like a password or token. Use an {input} instead.`);
    if (body.length > FLOW_MAX) throw new Error(`${at}: longer than ${FLOW_MAX} characters.`);
    const description = String(fm.meta.description || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!description) throw new Error(`${at}: no "description:" in the front matter (flow_save writes one); Sqiril users' Copilot needs it to know when the flow fits.`);
    flows.push({ name: n, description, inputs: placeholders(body), body, checks: flowChecks(parts.tests, n) });
  }
  const guide = String(parts.guide || '').replace(/\r/g, '').trim();
  if (guide.length > GUIDE_MAX) throw new Error(`GUIDE.md: longer than ${GUIDE_MAX} characters.`);
  if (SECRET.test(guide)) throw new Error('GUIDE.md: contains what looks like a password or token.');
  if (!guide && !flows.length) throw new Error('Nothing to publish: add a GUIDE.md or flows.');
  const out = { sqiril: FORMAT, id: String(site.id || bare(hostOf(live[0]))), name: String(site.name), description: String(site.description || ''), matches: live, guide: localize(guide, all, origin), flows };
  if (stats.checked) Object.assign(out, { checked: stats.checked, tests: { passed: Number(stats.passed) || 0, total: Number(stats.total) || 0 } });
  return out;
}

const noHeads = (s) => String(s || '').replace(/^(##\s*Flow:)/gim, '#$1').replace(/^---\s*$/gm, '—');
const sameSite = (host) => (g) => { const h = bare(hostOf(g)), b = bare(host); return !!h && !h.includes('*') && (h === b || h.endsWith('.' + b)); };

/**
 * Read a published file fetched from `host`, keeping only what is safe: patterns for that host (a site speaks only for itself),
 * flows that read as the test sentences and stay on the site, short checks. Returns { pack, problems[] }, or throws when unusable.
 */
export function parseSiteFile(data, host) {
  let d = data;
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch { throw new Error('not valid JSON'); } }
  if (!d || typeof d !== 'object' || d.sqiril !== FORMAT) throw new Error(`not a Sqiril site file (needs "sqiril": ${FORMAT})`);
  const problems = [];
  const matches = (Array.isArray(d.matches) ? d.matches.map(String) : []).filter((g) => /^https?:\/\//i.test(g)).filter(sameSite(host));
  if (!matches.length) matches.push(`https://${bare(host)}/*`, `https://*.${bare(host)}/*`);
  const raw = (Array.isArray(d.flows) ? d.flows : []).slice(0, FLOWS_MAX).filter((f) => f && typeof f === 'object');
  const bodies = Object.fromEntries(raw.map((f) => [flowName(f.name), String(f.body || '').slice(0, FLOW_MAX)]));
  const flows = [];
  for (const f of raw) {
    const name = flowName(f.name), body = bodies[name];
    if (!name || !body) continue;
    try { checkFlow(name, body, bodies); } catch (e) { problems.push(`${name}: ${e.message}`); continue; }
    const away = (body.match(URLS) || []).find((u) => { try { return !sameSite(host)(u); } catch { return true; } });
    if (away) { problems.push(`${name}: links to another site (${away.slice(0, 80)})`); continue; }
    const checks = (Array.isArray(f.checks) ? f.checks : []).map((c) => String(c).replace(/\s+/g, ' ').trim().slice(0, 200)).filter(Boolean).slice(0, CHECKS_MAX);
    flows.push({ name, description: String(f.description || '').replace(/\s+/g, ' ').trim().slice(0, 200) || name, inputs: placeholders(body), body, checks });
  }
  const checked = d.checked && !Number.isNaN(Date.parse(d.checked)) ? new Date(d.checked).toISOString() : '';
  const tests = d.tests && typeof d.tests === 'object' ? { passed: Number(d.tests.passed) || 0, total: Number(d.tests.total) || 0 } : null;
  const pack = { id: bare(host), name: String(d.name || bare(host)).replace(/\s+/g, ' ').trim().slice(0, 80), description: String(d.description || '').replace(/\s+/g, ' ').slice(0, 200), matches, guide: noHeads(String(d.guide || '').slice(0, GUIDE_MAX)).trim(), flows, checked, tests };
  if (!pack.guide && !flows.length) throw new Error(problems.length ? `no usable flows (${problems.join('; ')})` : 'empty');
  return { pack, problems };
}
