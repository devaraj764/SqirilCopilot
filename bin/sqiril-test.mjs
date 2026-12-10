// Runs UI tests in Sqiril Copilot, with no AI, in your Chrome. Exit code 1 if any test fails, 2 if Sqiril could not be reached.
// Start it with `sqiril-copilot test` (the core must be running, with Chrome open and the extension paired).
//   sqiril-copilot test [folder | test.md | test.json ...]   (default: the project's .sqiril/tests) [--grep=text] [--failed] [--lenient] [--slow[=ms]] [--report=file.html] [--junit=file.xml] [--update-screens] [--keep] [--publish[=folder]] [key=value ...]
// Several paths can be given (so a shell glob such as tests/checkout-*.md works), and a folder includes its subfolders.
// --grep=text: only tests whose file path or "# Title" contains the text (case ignored). --failed: only the tests that failed
// the last time they ran (kept in .sqiril/.last-run.json, which can stay out of git).
// --report writes one HTML page with every test, its steps and, for a failure, the screenshot, the last requests and console
// messages. --junit writes JUnit XML, which CI systems (GitHub, GitLab, Jenkins) show as test results.
// Visual checks ("Expect the page to look like "home"") compare with PNGs in __screens__/<test file name>/ next to the tests: a
// missing one is created (commit it), a changed one is written beside it as <name>.actual.png and <name>.diff.png.
// --update-screens: pictures that look different pass and become the new baselines (look at the diff in git before committing).
// Strict by default: a step whose label was reworded FAILS instead of passing as "healed" (use --lenient to allow healing).
// {key} placeholders in a test's "start" and step urls are replaced by --set key=value.
// --publish=public: when every test passed, write public/.well-known/sqiril.json (the folder your site serves as is) from the
// project's .sqiril folder, so Sqiril users' Copilot gets your guide and flows from your live site, marked as checked today.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const slow = Number((args.find((a) => a.startsWith('--slow=')) || '').slice(7)) || (args.includes('--slow') ? 500 : 0); // watch it: pause before each step
const flag = (n) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
// Without a target: the project's .sqiril/tests (from this folder or one above it).
const findUp = (from, rel) => { let d = path.resolve(from); for (;;) { if (fs.existsSync(path.join(d, rel))) return path.join(d, rel); const up = path.dirname(d); if (up === d) return ''; d = up; } };
const given = args.filter((a) => !a.startsWith('--') && !/^\w+=/.test(a));
const targets = given.length ? given : [findUp('.', path.join('.sqiril', 'tests'))].filter(Boolean);
const target = targets[0]; // where the project's .sqiril folder (flows, site file, last run) is looked for
const vars = Object.fromEntries(args.filter((a) => /^\w+=/.test(a)).map((a) => a.split(/=(.*)/s).slice(0, 2)));
if (!target) { console.error('No .sqiril/tests folder here. Usage: sqiril-copilot test [folder|test.md|test.json ...] [--grep=text] [--failed] [--lenient] [--slow[=ms]] [--report=file.html] [--junit=file.xml] [--update-screens] [--keep] [--publish=folder] [key=value ...]'); process.exit(2); }

// The tests to run: every .md and .json file in the folders (subfolders included, not __screens__), and the files given.
const missing = targets.filter((t) => !fs.existsSync(t));
if (missing.length) { console.error(`Not found: ${missing.join(', ')}`); process.exit(2); }
const walkTests = (d) => fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap((e) => {
  if (e.name.startsWith('.') || e.name.startsWith('_')) return [];
  const f = path.join(d, e.name);
  return e.isDirectory() ? walkTests(f) : /\.(json|md)$/.test(e.name) ? [f] : [];
});
let files = [...new Set(targets.flatMap((t) => (fs.statSync(t).isDirectory() ? walkTests(t) : [t])).map((f) => path.resolve(f)))];
const sqirilHome = findUp(fs.statSync(target).isDirectory() ? target : path.dirname(target), '.sqiril');
const lastRunFile = sqirilHome ? path.join(sqirilHome, '.last-run.json') : '';
const lastRun = (() => { try { return JSON.parse(fs.readFileSync(lastRunFile, 'utf8')); } catch { return {}; } })(); // { "tests/a.md": "fail", ... }
const keyOf = (f) => (sqirilHome ? path.relative(sqirilHome, f) : f).split(path.sep).join('/');
const grep = flag('grep')?.toLowerCase();
if (grep) {
  const titleOf = (f) => { try { const t = fs.readFileSync(f, 'utf8'); return f.endsWith('.md') ? (/^#\s+(.+)$/m.exec(t)?.[1] || '') : (JSON.parse(t).name || ''); } catch { return ''; } };
  files = files.filter((f) => keyOf(f).toLowerCase().includes(grep) || titleOf(f).toLowerCase().includes(grep));
  if (!files.length) { console.error(`No test's file name or title contains "${flag('grep')}".`); process.exit(2); }
}
if (args.includes('--failed')) {
  files = files.filter((f) => lastRun[keyOf(f)] === 'fail');
  if (!files.length) { console.log('No failed tests from the last run.'); process.exit(0); }
}

// The core must be running (sqiril-copilot) with Chrome open and the extension paired: the tests run in that Chrome, in a tab of their own.
const DATA = path.join(os.homedir(), '.sqiril-copilot'); // where the core keeps its pairing token
const PORT = Number(process.env.SQIRIL_PORT || 17871);
const readToken = () => { try { return fs.readFileSync(path.join(DATA, 'token'), 'utf8').trim(); } catch { return ''; } };
const token = readToken();
if (!token) { console.error('Sqiril Copilot has not been started on this computer yet. Run: sqiril-copilot'); process.exit(2); }
const { WebSocket } = await import('ws');
// One control-panel connection to the core, to switch the agent endpoint on (and back off if this run turned it on).
const ui = await new Promise((ok, bad) => {
  const w = new WebSocket(`ws://127.0.0.1:${PORT}/ui?token=${token}`, { headers: { origin: `http://127.0.0.1:${PORT}` } });
  w.once('open', () => ok(w)); w.once('error', () => bad(new Error('x'))); w.once('close', (c) => bad(new Error('closed ' + c)));
}).catch(() => { console.error(`Sqiril Copilot is not running on port ${PORT}. Start it with: sqiril-copilot`); process.exit(2); });
const waiting = new Map(); let rid = 0, extension = false;
ui.on('message', (m) => { const j = JSON.parse(String(m)); if (j.type === 'status') extension = !!j.extension; if (j.type === 'rpc-result') waiting.get(j.id)?.(j); });
const rpc = (ch, ...a) => new Promise((ok, bad) => { const i = ++rid; waiting.set(i, (j) => (j.error ? bad(new Error(j.error)) : ok(j.result))); ui.send(JSON.stringify({ type: 'rpc', id: i, ch, args: a })); });
await new Promise((r) => setTimeout(r, 300));
if (!extension) { console.error('Chrome is not connected to Sqiril Copilot. Open Chrome with the extension installed and paired.'); process.exit(2); }
const before = await rpc('connect:get');
const conn = before.enabled ? before : await rpc('connect:set', true);
const startedHere = !before.enabled;
const ping = async () => true;
let id = 0;
// The project this run belongs to (the folder holding .sqiril), so the control panel's Web testing page lists it.
const sqirilDir = findUp(fs.statSync(target).isDirectory() ? target : path.dirname(target), '.sqiril');
const projectRoot = sqirilDir ? path.dirname(sqirilDir) : '';
const call = async (name, a) => {
  const r = await fetch(conn.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + conn.token, ...(projectRoot ? { 'x-sqiril-project': encodeURIComponent(projectRoot) } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: a } }) });
  if (!r.ok) throw new Error(`Sqiril answered ${r.status}`);
  const j = await r.json();
  return { text: j.result.content.map((x) => x.text).join('\n'), error: !!j.result.isError };
};
// Markdown tests go to Sqiril as written (it parses them and names a line it does not understand); JSON tests as a spec.
// "Do flow" steps: the flows of the .sqiril folder the tests are in (or above them), sent with each test.
const flowsDir = findUp(fs.statSync(target).isDirectory() ? target : path.dirname(target), path.join('.sqiril', 'flows'));
const flows = flowsDir ? Object.fromEntries(fs.readdirSync(flowsDir).filter((x) => x.endsWith('.md')).map((x) => [x.slice(0, -3), fs.readFileSync(path.join(flowsDir, x), 'utf8')])) : {};
const readTest = (f) => (f.endsWith('.md') ? { markdown: fs.readFileSync(f, 'utf8'), flows } : { spec: JSON.parse(fs.readFileSync(f, 'utf8')), flows });
const fill = (v) => (typeof v === 'string' ? v.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m) : Array.isArray(v) ? v.map(fill) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)])) : v);

const reportFile = flag('report'), junitFile = flag('junit');
const results = [];
let failed = 0;
const t0 = Date.now();
const update = args.includes('--update-screens');
const screensOf = (f) => path.join(path.dirname(f), '__screens__', path.basename(f).replace(/\.(md|json)$/, ''));
const readBaselines = (dir) => { try { return Object.fromEntries(fs.readdirSync(dir).filter((x) => x.endsWith('.png') && !/\.(actual|diff)\.png$/.test(x)).map((x) => [x.slice(0, -4), fs.readFileSync(path.join(dir, x)).toString('base64')])); } catch { return {}; } };
/** Write what the visual checks produced; returns lines for the console. */
function saveScreens(dir, images) {
  const out = [];
  for (const [n, x] of Object.entries(images || {})) {
    const at = (s) => path.join(dir, `${n}${s}.png`);
    if (x.status === 'same') { for (const s of ['.actual', '.diff']) fs.rmSync(at(s), { force: true }); continue; }
    fs.mkdirSync(dir, { recursive: true });
    if (x.status === 'new') { fs.writeFileSync(at(''), Buffer.from(x.png, 'base64')); out.push(`  new baseline: ${at('')} (commit it)`); }
    if (x.status === 'changed' && update) { fs.writeFileSync(at(''), Buffer.from(x.png, 'base64')); for (const s of ['.actual', '.diff']) fs.rmSync(at(s), { force: true }); out.push(`  updated baseline: ${at('')}`); }
    else if (x.status === 'changed') { fs.writeFileSync(at('.actual'), Buffer.from(x.png, 'base64')); if (x.diff) fs.writeFileSync(at('.diff'), Buffer.from(x.diff, 'base64')); out.push(`  changed: ${at('.actual')} and ${at('.diff')} (accept it with --update-screens)`); }
  }
  return out;
}
for (const f of files) {
  const shots = screensOf(f);
  const r = await Promise.resolve().then(() => call('test_run', { ...fill(readTest(f)), strict: !args.includes('--lenient'), slow_ms: slow, format: 'json', baselines: readBaselines(shots), update_screens: update })).catch((e) => ({ error: true, text: `FAIL ${path.basename(f)}: ${e.message}` }));
  let res = null;
  if (!r.error) { try { res = JSON.parse(r.text); } catch { /* an older Sqiril answers with text only */ } }
  if (res?.images) { const lines = saveScreens(shots, res.images); if (lines.length) res.text += '\n' + lines.join('\n'); res.screens = shots; }
  const text = res ? res.text : r.text;
  const pass = !r.error && text.startsWith('PASS');
  if (!pass) failed++;
  results.push({ file: path.basename(f), pass, text, res });
  lastRun[keyOf(f)] = pass ? 'pass' : 'fail';
  console.log(text + '\n');
}
console.log(failed ? `${failed} of ${files.length} test(s) failed. Run only those again with: sqiril-copilot test --failed` : `all ${files.length} test(s) passed`);
if (lastRunFile) { try { fs.writeFileSync(lastRunFile, JSON.stringify(lastRun, null, 1) + '\n'); } catch { /* --failed just finds nothing next time */ } }
if (reportFile) { fs.writeFileSync(reportFile, htmlReport(results, Date.now() - t0)); console.log(`Report: ${path.resolve(reportFile)}`); }
if (junitFile) { fs.writeFileSync(junitFile, junit(results, Date.now() - t0)); console.log(`JUnit results: ${path.resolve(junitFile)}`); }
const publishTo = flag('publish');
if (publishTo != null || args.includes('--publish')) await publish(publishTo || 'public');
if (startedHere) await rpc('connect:set', false).catch(() => {}); // put the endpoint back the way it was
ui.close();
process.exit(failed ? 1 : 0);

// ---- Publishing ----
/** Write <project>/<folder>/.well-known/sqiril.json when every test passed. Sets the exit code to 1 when it cannot. */
async function publish(folder) {
  const sq = flowsDir ? path.dirname(flowsDir) : findUp(fs.statSync(target).isDirectory() ? target : path.dirname(target), '.sqiril');
  const fail = (m) => { console.error(`Not published: ${m}`); failed = failed || 1; };
  if (!sq) return fail('there is no .sqiril folder here.');
  if (failed) return fail(`${failed} test(s) failed.`);
  const root = path.dirname(sq), out = path.resolve(root, folder);
  if (!out.startsWith(root + path.sep) || !fs.existsSync(out)) return fail(`there is no folder ${folder} in ${root} (give the folder your site serves as is: --publish=public).`);
  const md = (d) => { try { return Object.fromEntries(fs.readdirSync(path.join(sq, d)).filter((x) => x.endsWith('.md')).map((x) => [x.slice(0, -3), fs.readFileSync(path.join(sq, d, x), 'utf8')])); } catch { return {}; } };
  const read = (f) => { try { return fs.readFileSync(path.join(sq, f), 'utf8'); } catch { return ''; } };
  const r = await call('site_publish', { parts: { site: read('site.json'), guide: read('GUIDE.md'), flows: md('flows'), tests: md('tests') }, passed: files.length, total: files.length }).catch((e) => ({ error: true, text: e.message }));
  if (r.error) return fail(r.text);
  const file = path.join(out, '.well-known', 'sqiril.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, r.text + '\n');
  const site = JSON.parse(r.text);
  console.log(`Published ${site.flows.length} flow(s)${site.guide ? ' and the guide' : ''} to ${file}\nDeploy it, and Sqiril users get it from ${site.matches[0].replace('*.', '').replace(/\/\*$/, '')}/.well-known/sqiril.json`);
}

// ---- Reports ----
function esc(v) { return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }

function htmlReport(results, ms) {
  const passed = results.filter((r) => r.pass).length;
  const img = (file) => { try { return `<img alt="The page when the step failed" src="data:image/png;base64,${fs.readFileSync(file).toString('base64')}">`; } catch { return `<p class="muted">Screenshot not readable: ${esc(file)}</p>`; } };
  const test = (r) => {
    const x = r.res;
    if (!x) return `<details class="t fail" open><summary><span class="badge">FAIL</span> ${esc(r.file)}</summary><pre>${esc(r.text)}</pre></details>`;
    const steps = x.steps.map((s) => `<tr class="${s.skipped ? 'skip' : s.ok ? 'ok' : 'bad'}"><td>${s.skipped ? '–' : s.ok ? '✓' : '✗'}</td><td>${s.n}. ${esc(s.step)}${s.healed ? `<div class="note">healed: ${esc(s.healed)}</div>` : ''}${s.note ? `<div class="note">${esc(s.note)}</div>` : ''}${s.error ? `<div class="err">${esc(s.error)}</div>` : ''}${s.page ? `<div class="note">the page shows: ${esc(s.page)}</div>` : ''}${s.candidates ? `<div class="note">on the page: ${esc(s.candidates.join('; '))}</div>` : ''}${s.file ? `<div class="note">screenshot: ${esc(s.file)}</div>` : ''}</td><td class="num">${s.skipped ? '' : s.ms + ' ms'}</td></tr>`).join('');
    const reqs = x.requests?.length ? `<h4>Last requests</h4><table class="net"><tr><th>Method</th><th>Address</th><th>Status</th><th>Time</th></tr>${x.requests.map((q) => `<tr class="${q.status >= 400 || q.status === 0 ? 'bad' : ''}"><td>${esc(q.method)}</td><td class="url">${esc(q.url)}</td><td>${esc(q.status || q.error || '')}${q.faked ? ' <span class="muted">(faked)</span>' : ''}</td><td class="num">${q.ms != null ? q.ms + ' ms' : ''}</td></tr>`).join('')}</table>` : '';
    const pic = (b64, label) => `<figure><img alt="${esc(label)}" src="data:image/png;base64,${b64}"><figcaption>${esc(label)}</figcaption></figure>`;
    const base = (n) => { try { return fs.readFileSync(path.join(x.screens, n + '.png')).toString('base64'); } catch { return ''; } };
    const looks = Object.entries(x.images || {}).filter(([, v]) => v.status !== 'same').map(([n, v]) => `<h4>Screenshot “${esc(n)}”: ${v.status === 'new' ? 'new baseline' : `changed${v.ratio != null ? ` (${(v.ratio * 100).toFixed(2)}% of pixels)` : ''}`}</h4><div class="pics">${v.status === 'new' ? pic(v.png, 'saved as the baseline') : [base(n) && !update ? pic(base(n), 'baseline') : '', v.png ? pic(v.png, 'now') : '', v.diff ? pic(v.diff, 'difference (red)') : ''].join('')}</div>`).join('');
    const cons = x.console?.length ? `<h4>Console</h4><ul class="console">${x.console.map((c) => `<li class="${c.level}">${esc(c.level)}: ${esc(c.msg)}</li>`).join('')}</ul>` : '';
    return `<details class="t ${r.pass ? 'pass' : 'fail'}"${r.pass ? '' : ' open'}><summary><span class="badge">${r.pass ? 'PASS' : 'FAIL'}</span> ${esc(x.name)}<span class="muted">${x.device ? ` on ${esc(x.device)}` : ''} · ${esc(r.file)} · ${x.ms} ms${x.healed ? ` · ${x.healed} healed` : ''}</span></summary>
<table class="steps">${steps}</table>${x.url ? `<p class="muted">Ended at ${esc(x.url)}</p>` : ''}${looks}${x.screenshot ? img(x.screenshot) : ''}${reqs}${cons}</details>`;
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Sqiril tests: ${passed} of ${results.length} passed</title>
<style>
:root{color-scheme:light dark;--fg:#1c1c1e;--muted:#6b6b72;--line:#e4e4e8;--bg:#fff;--card:#f7f7f9;--ok:#1a7f37;--bad:#c62828}
@media (prefers-color-scheme:dark){:root{--fg:#ececf0;--muted:#9a9aa3;--line:#33333a;--bg:#161618;--card:#1f1f23;--ok:#4cc26b;--bad:#ff6b6b}}
body{font:14px/1.5 system-ui,sans-serif;color:var(--fg);background:var(--bg);max-width:1000px;margin:0 auto;padding:24px}
h1{font-size:20px;margin:0 0 4px}.muted{color:var(--muted);font-weight:400}
.t{border:1px solid var(--line);border-radius:10px;margin:10px 0;background:var(--card)}
summary{cursor:pointer;padding:10px 14px;font-weight:600}
.badge{font-size:11px;padding:2px 7px;border-radius:999px;color:#fff;margin-right:6px}.pass .badge{background:var(--ok)}.fail .badge{background:var(--bad)}
table{border-collapse:collapse;width:calc(100% - 28px);margin:0 14px 10px}td,th{border-top:1px solid var(--line);padding:5px 8px;text-align:left;vertical-align:top}
td:first-child{width:18px}.ok td:first-child{color:var(--ok)}.bad td:first-child,.bad td{color:var(--bad)}.skip{color:var(--muted)}
.num{text-align:right;white-space:nowrap;color:var(--muted)}.url{word-break:break-all}.note{color:var(--muted);font-size:12px}.err{color:var(--bad);font-size:13px;white-space:pre-wrap}
img{display:block;max-width:calc(100% - 28px);margin:0 14px 12px;border:1px solid var(--line);border-radius:6px}
h4{margin:6px 14px}.console{margin:0 14px 12px;font:12px ui-monospace,monospace}.console .error{color:var(--bad)}pre{margin:0 14px 12px;white-space:pre-wrap}
p{margin:0 14px 10px}
.pics{display:flex;gap:10px;flex-wrap:wrap;margin:0 14px 12px}.pics figure{margin:0;flex:1 1 200px}.pics img{margin:0;max-width:100%}figcaption{font-size:12px;color:var(--muted)}
</style></head><body>
<h1>${failed ? `${results.length - passed} of ${results.length} tests failed` : `All ${results.length} tests passed`}</h1>
<p class="muted" style="margin:0 0 16px">${esc(new Date().toLocaleString())} · ${(ms / 1000).toFixed(1)} s · Sqiril Copilot</p>
${results.map(test).join('\n')}
</body></html>
`;
}

function junit(results, ms) {
  const x = (v) => esc(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  const cases = results.map((r) => {
    const name = r.res?.name || r.file, time = ((r.res?.ms || 0) / 1000).toFixed(3);
    const bad = r.res?.steps?.find((s) => !s.ok && !s.skipped);
    const why = bad ? `step ${bad.n}: ${bad.step}: ${bad.error || 'failed'}` : r.text.split('\n')[0];
    return `  <testcase classname="sqiril.${x(r.file.replace(/\.(md|json)$/, ''))}" name="${x(name)}" time="${time}">${r.pass ? '' : `<failure message="${x(why)}">${x(r.text)}</failure>`}</testcase>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites tests="${results.length}" failures="${failed}" time="${(ms / 1000).toFixed(3)}">\n <testsuite name="sqiril" tests="${results.length}" failures="${failed}" time="${(ms / 1000).toFixed(3)}">\n${cases}\n </testsuite>\n</testsuites>\n`;
}
