#!/usr/bin/env node
// Speed benchmark for the browser actions of Sqiril Copilot.
//
//   node scripts/bench.mjs [--runs 3] [--gap 2200] [--out results.json] [--only form,long-text] [--keep]
//
// What it does: starts a throwaway core (own data folder, own ports), a throwaway Chromium with the extension, and a small local
// test site; then runs fixed tasks through the core's real MCP endpoint, the same path an outside agent uses, and times every call.
// Each task runs in three styles: one tool call per action ("single"), grouped with do_steps ("batch"), one run_script call ("script").
//
// What it measures: browser-side time (what Sqiril controls) and the NUMBER OF CALLS a task needs. It cannot measure a model's thinking
// time, because no model is involved. "est. total" adds calls x --gap (default 2200 ms, the median pause between calls in a real
// ~/.sqiril-copilot/timing.jsonl); that is an estimate and is labelled as one. Nothing here touches ~/.sqiril-copilot.
import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : (process.argv[i + 1]?.startsWith('--') || process.argv[i + 1] === undefined ? true : process.argv[i + 1]); };
const RUNS = Math.max(1, Number(arg('runs', 3)) || 3);
const GAP = Number(arg('gap', 2200)) || 2200;
const ONLY = arg('only', '') === true ? [] : String(arg('only', '')).split(',').filter(Boolean);
const OUT = arg('out', '');
const STYLE = arg('style', '') === true ? '' : String(arg('style', '')); // single, batch or script: only that way of calling the tools
const VERBOSE = arg('verbose', false) === true; // print every call's time as it finishes
const KEEP = arg('keep', false) === true;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const log = (...a) => console.error('[bench]', ...a);

// ---------------------------------------------------------------- the local test site
const LONG = process.env.BENCH_LONG || 'The quick brown fox jumps over the lazy dog. '.repeat(24).trim(); // ~1,080 characters
const page = (title, body, head = '') => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>${head}</head><body style="font:16px system-ui;margin:2rem">${body}</body></html>`;
function site(req, res) {
  const u = new URL(req.url, 'http://x'); const p = u.pathname;
  const send = (html) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(html);
  let m;
  if ((m = /^\/item\/(\d+)$/.exec(p))) { const n = +m[1]; return send(page(`Item ${n}`, `<h1>Item ${n}</h1><p>Price: $${n}9.99</p><p>A plain static page with some text about item ${n}. `.concat('Lorem ipsum dolor sit amet. '.repeat(20), `</p><a href="/item/${n + 1}">Next item</a>`))); }
  // An "app-like" page: draws its content after load and keeps an infinite-scroll sentinel at the bottom, as many web apps do.
  if ((m = /^\/app\/(\d+)$/.exec(p))) { const n = +m[1]; return send(page(`App ${n}`, `<div id="root"></div><div class="loading-more" style="height:12px;margin-top:40px;background:#eee">Loading more...</div>
    <script>setTimeout(()=>{document.getElementById('root').innerHTML='<h1>Report ${n}</h1><p>Total: ${n}42</p><button>Refresh</button>'},400)</script>`)); }
  if (p === '/form') return send(page('Form', `<h1>Sign up</h1><form onsubmit="event.preventDefault();document.getElementById('out').textContent='Thanks, '+document.getElementById('n').value">
    <p><label>Name <input id="n"></label></p><p><label>Email <input id="e" type="email"></label></p><p><label>City <input id="c"></label></p>
    <p><label>Notes <textarea id="t"></textarea></label></p><button type="submit">Submit</button></form><p id="out"></p>`));
  if (p === '/search') return send(page('Search', `<h1>Catalogue</h1><label>Search <input id="q"></label><ul id="r"></ul>
    <script>const q=document.getElementById('q');q.addEventListener('keydown',e=>{if(e.key==='Enter'){const v=q.value.toLowerCase();document.getElementById('r').innerHTML=
    [1,2,3,4,5,6,7,8,9,10].filter(n=>('item '+n).includes(v)).map(n=>'<li><a href="/item/'+n+'">Item '+n+'</a></li>').join('')}})</script>`));
  if (p === '/note') return send(page('Note', `<h1>Note</h1><label>Your note <textarea id="t" rows="8" cols="60" oninput="document.getElementById('len').textContent=this.value.length"></textarea></label><p>Length: <span id="len">0</span></p>`));
  // A change-your-plan flow like a billing page (its buttons avoid words like cancel or confirm, which make Sqiril ask the person first, and this rig has none): each click draws the next screen after `delay` ms (default 700), and with ?hang=1 the page also keeps
  // a picture that never finishes loading and a request that is never answered, as pages with analytics or live chat do. For the "why is each click slow" question.
  if (p === '/hang.png') { res.writeHead(200, { 'content-type': 'image/png', 'content-length': '70' }); res.write(Buffer.from([0x89])); return; } // never ends
  if (p === '/hang.json') { res.writeHead(200, { 'content-type': 'application/json' }); return; } // never ends
  if (p === '/cancel') {
    const delay = Math.max(0, Number(u.searchParams.get('delay') ?? 700)), hang = u.searchParams.get('hang') === '1';
    return send(page('Subscription', `<div id="root"></div>${hang ? '<img src="/hang.png" width="1" height="1" alt="">' : ''}
      <script>
      const views = {
        start: '<h1>Subscription</h1><p>Starter plan</p><button data-go="billing">Billing</button>',
        billing: '<h1>Billing</h1><p>Starter plan, renews Jan 18</p><button data-go="reason">Manage plan</button>',
        reason: '<h1>Before you go</h1><p>You will lose your credits.</p><button data-go="why">Next step</button>',
        why: '<h1>Why are you leaving?</h1><button data-go="confirm">Low usage</button>',
        confirm: '<h1>Are you sure?</h1><button data-go="done">Finish</button>',
        done: '<h1>Plan changed</h1><p>Your Starter plan is changed.</p>'
      };
      const root = document.getElementById('root'); root.innerHTML = views.start;
      document.addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if (b) setTimeout(() => { root.innerHTML = views[b.dataset.go]; }, ${delay}); });
      ${hang ? "fetch('/hang.json').catch(() => {});" : ''}
      </script>`));
  }
  res.writeHead(404).end('not found');
}

// ---------------------------------------------------------------- tasks: lists of tool steps
const items = (pre, ns) => ns.flatMap((n) => [{ tool: 'navigate', url: `{base}/${pre}/${n}` }, { tool: 'read_elements', selector: 'h1' }]);
const cancel = (q) => [{ tool: 'navigate', url: `{base}/cancel${q}` }, ...['Billing', 'Manage plan', 'Next step', 'Low usage', 'Finish'].map((name) => ({ tool: 'click', name }))];
const TASKS = [
  { id: 'cancel-flow', title: 'Click through a 5-step change-your-plan flow (each click draws the next screen after 700 ms)', expect: /Plan changed/, steps: cancel('') },
  { id: 'cancel-hang', title: 'The same flow on a page that never finishes loading a picture and keeps a request open', expect: /Plan changed/, steps: cancel('?hang=1') },
  { id: 'read-8-static', title: 'Open 8 plain pages and read each title', expect: /Item 8/, steps: items('item', [1, 2, 3, 4, 5, 6, 7, 8]) },
  { id: 'read-5-app', title: 'Open 5 app-like pages (draw after load, keep a "Loading more" bar) and read each title', expect: /Report 5/, steps: items('app', [1, 2, 3, 4, 5]) },
  { id: 'form', title: 'Fill a 4-field form and submit', expect: /Thanks, Ada Lovelace/, steps: [
    { tool: 'navigate', url: '{base}/form' }, { tool: 'type', field: 'Name', text: 'Ada Lovelace' }, { tool: 'type', field: 'Email', text: 'ada@example.org' },
    { tool: 'type', field: 'City', text: 'London' }, { tool: 'type', field: 'Notes', text: 'Please call after 5.' }, { tool: 'click', name: 'Submit' }, { tool: 'snapshot' }] },
  { id: 'search-open', title: 'Search, open the first result and read it', expect: /Item 1\b[\s\S]*Price: \$19\.99/, steps: [
    { tool: 'navigate', url: '{base}/search' }, { tool: 'type', field: 'Search', text: 'item 1', submit: true }, { tool: 'click', name: 'Item 1' }, { tool: 'read_elements', selector: 'h1' }] },
  { id: 'long-text', title: 'Type a ~1,000 character note with key presses (type_keys)', expect: /Length: 1079/, steps: [
    { tool: 'navigate', url: '{base}/note' }, { tool: 'click', name: 'Your note' }, { tool: 'type_keys', text: LONG }, { tool: 'snapshot' }] },
  { id: 'long-text-set', title: 'Put the same ~1,000 character note into the field with type', expect: /Length: 1079/, steps: [
    { tool: 'navigate', url: '{base}/note' }, { tool: 'type', field: 'Your note', text: LONG }, { tool: 'snapshot' }] },
];
const SCRIPT_OK = new Set(['navigate', 'click', 'type', 'press_key', 'select_option', 'fill_form', 'scroll', 'back', 'wait', 'read_elements', 'page_map', 'read_network', 'snapshot']); // the same list as SCRIPT_TOOLS in script-tool.js
const BATCHABLE = new Set(['navigate', 'click', 'type', 'press_key', 'select_option', 'fill_form', 'scroll', 'back', 'wait']);
const fill = (o, base) => JSON.parse(JSON.stringify(o).replaceAll('{base}', base));

// ---------------------------------------------------------------- the rig
function chromePath() {
  if (process.env.BENCH_CHROME) return process.env.BENCH_CHROME;
  const dir = path.join(os.homedir(), '.cache', 'ms-playwright');
  const found = fs.existsSync(dir) ? fs.readdirSync(dir).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse() : [];
  for (const d of found) { const c = path.join(dir, d, 'chrome-linux64', 'chrome'); if (fs.existsSync(c)) return c; }
  throw new Error('No Chromium found. Set BENCH_CHROME=/path/to/chromium (a Chromium or Chrome that still accepts --load-extension / Extensions.loadUnpacked).');
}
class Pipe { // a tiny Chrome DevTools client over --remote-debugging-pipe (messages are JSON ending in a NUL byte)
  constructor(child) { this.n = 0; this.w = new Map(); this.buf = ''; this.out = child.stdio[3];
    child.stdio[4].on('data', (d) => { this.buf += d; let i; while ((i = this.buf.indexOf('\0')) >= 0) { const m = JSON.parse(this.buf.slice(0, i)); this.buf = this.buf.slice(i + 1);
      const w = m.id && this.w.get(m.id); if (w) { this.w.delete(m.id); m.error ? w.rej(new Error(m.error.message)) : w.res(m.result); } } }); }
  send(method, params = {}, sessionId) { const id = ++this.n; return new Promise((res, rej) => { this.w.set(id, { res, rej }); this.out.write(JSON.stringify({ id, method, params, sessionId }) + '\0'); }); }
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-bench-'));
  const dataDir = path.join(tmp, 'data'); fs.mkdirSync(dataDir);
  fs.writeFileSync(path.join(dataDir, 'timing.on'), '');
  const token = crypto.randomBytes(24).toString('hex'); // hex, or the core ignores it
  const procs = []; let siteServer;
  const cleanup = () => { for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* gone */ } } try { siteServer?.close(); } catch { /* gone */ } if (!KEEP) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ } } };
  process.on('exit', cleanup); process.on('SIGINT', () => process.exit(130));

  // 1. the test site
  siteServer = http.createServer(site); await new Promise((r) => siteServer.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${siteServer.address().port}`;

  // 2. the core, with the outside-agent endpoint and scripts switched on in its own scratch settings
  const port = 20000 + Math.floor(Math.random() * 20000), mcpPort = port + 1;
  const env = { ...process.env, SQIRIL_DATA: dataDir, SQIRIL_TOKEN: token, SQIRIL_PORT: String(port), SQIRIL_MCP_PORT: String(mcpPort), SQIRIL_NO_KEYCHAIN: '1' };
  execFileSync(process.execPath, ['--input-type=module', '-e', `import * as s from ${JSON.stringify(path.join(ROOT, 'packages/core/lib/base/settings.js'))}; await s.save({ allowExternal: true, allowScripts: true, onboarded: true });`], { env, stdio: 'inherit' });
  const core = spawn(process.execPath, [path.join(ROOT, 'packages/core/server.js')], { env, stdio: ['ignore', 'ignore', 'inherit'] }); procs.push(core);
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/status`, { headers: { authorization: `Bearer ${token}` } })).ok) break; } catch { /* starting */ } await sleep(200); }

  // 3. Chromium with the extension, paired to the core
  const extDir = path.join(tmp, 'extension'); fs.cpSync(path.join(ROOT, 'apps/extension'), extDir, { recursive: true });
  if (!fs.existsSync(path.join(extDir, 'panel', 'sidepanel.html'))) { fs.mkdirSync(path.join(extDir, 'panel'), { recursive: true }); fs.writeFileSync(path.join(extDir, 'panel', 'sidepanel.html'), '<!doctype html><title>stub</title>'); } // the real panel is a build output, not needed here
  const chrome = spawn(chromePath(), ['--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--headless=new', '--no-sandbox', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${path.join(tmp, 'profile')}`, 'about:blank'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] }); procs.push(chrome);
  const cdp = new Pipe(chrome);
  const { id: extId } = await cdp.send('Extensions.loadUnpacked', { path: extDir });
  let sw; for (let i = 0; i < 50 && !sw; i++) { const { targetInfos } = await cdp.send('Target.getTargets'); sw = targetInfos.find((t) => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${extId}/`)); if (!sw) await sleep(200); }
  if (!sw) throw new Error('The extension did not start');
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: sw.targetId, flatten: true });
  await cdp.send('Runtime.evaluate', { expression: `chrome.storage.local.set({ token: ${JSON.stringify(token)}, port: ${port} })`, awaitPromise: true }, sessionId);
  let linked = false; for (let i = 0; i < 60 && !linked; i++) { try { linked = (await (await fetch(`http://127.0.0.1:${port}/status`, { headers: { authorization: `Bearer ${token}` } })).json()).chrome; } catch { /* retry */ } if (!linked) await sleep(250); }
  if (!linked) throw new Error('The extension did not connect to the core');
  log('rig ready: core', port, 'site', base);

  // 4. the MCP client
  const client = new Client({ name: 'sqiril-bench', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${mcpPort}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  const call = async (name, args = {}) => {
    const t0 = performance.now(); let r;
    try { r = await client.callTool({ name, arguments: args }, undefined, { timeout: 130000 }); } catch (e) { return { ms: performance.now() - t0, ok: false, text: String(e.message || e) }; }
    const out = { ms: performance.now() - t0, ok: !r.isError, text: (r.content || []).map((c) => c.text || '').join('\n') };
    if (VERBOSE) log(`${name} ${JSON.stringify(args).slice(0, 60)} ${Math.round(out.ms)} ms ${out.ok ? 'ok' : 'FAILED'} ${out.text.replace(/\s+/g, ' ').slice(0, 90)}`);
    return out;
  };
  const reset = async () => { const r = await call('new_tab', { url: `${base}/` }); if (!r.ok) throw new Error('new_tab failed: ' + r.text.slice(0, 200)); };
  await reset();

  // 5. run the tasks
  const styles = {
    single: async (steps) => { const calls = []; for (const s of steps) { const { tool, ...a } = s; calls.push({ tool, ...(await call(tool, a)) }); if (!calls.at(-1).ok) break; } return calls; },
    batch: async (steps) => { const calls = []; let group = [];
      const flush = async () => { if (!group.length) return; for (let i = 0; i < group.length; i += 15) { const part = group.slice(i, i + 15); calls.push({ tool: 'do_steps', ...(await call('do_steps', { steps: part })) }); } group = []; };
      for (const s of steps) { if (BATCHABLE.has(s.tool)) group.push(s); else { await flush(); if (calls.length && !calls.at(-1).ok) break; const { tool, ...a } = s; calls.push({ tool, ...(await call(tool, a)) }); } }
      await flush(); return calls; },
    script: async (steps) => { const body = steps.map((s) => { const { tool, ...a } = s; return `out.push(await tools.${tool}(${JSON.stringify(a)}));`; }).join('\n');
      return [{ tool: 'run_script', ...(await call('run_script', { code: `const out=[];\n${body}\nreturn out.length;` })) }]; },
  };
  const results = [];
  for (const task of TASKS.filter((t) => !ONLY.length || ONLY.includes(t.id))) {
    for (const [style, run] of Object.entries(styles).filter(([k]) => !STYLE || k === STYLE)) {
      // run_script only offers some tools (see SCRIPT_TOOLS); it refuses the rest with a message, so a task that needs one is not a fair "script" run.
      if (style === 'script' && task.steps.some((s) => !SCRIPT_OK.has(s.tool))) { results.push({ task: task.id, title: task.title, style, ok: true, skipped: true, runs: 0, calls: 0, browserMs: 0, estTotalMs: 0, slowest: 'not available in run_script: ' + [...new Set(task.steps.map((s) => s.tool).filter((t) => !SCRIPT_OK.has(t)))].join(', '), error: '' }); log(task.id, style, 'skipped (a tool is not available in run_script)'); continue; }
      const runs = [];
      for (let i = 0; i < RUNS; i++) {
        await reset();
        const t0 = performance.now(); const calls = await run(task.steps.map((s) => fill(s, base))); const ms = performance.now() - t0;
        let wrong = ''; if (calls.length && calls.every((c) => c.ok) && task.expect) { const v = await call('snapshot'); if (!task.expect.test(v.text)) wrong = 'finished, but the page does not show the expected result. Page says: ' + String(v.text).replace(/\s+/g, ' ').slice(-260); } // checked outside the timing
        runs.push({ ms, calls: calls.length, ok: calls.length > 0 && calls.every((c) => c.ok) && !wrong, wrong, failed: wrong || calls.find((c) => !c.ok)?.text?.slice(0, 160) || '', slowest: calls.reduce((m, c) => (c.ms > m.ms ? c : m), { ms: 0 }) });
      }
      const ok = runs.every((r) => r.ok);
      results.push({ task: task.id, title: task.title, style, ok, runs: RUNS, calls: runs[0].calls, browserMs: Math.round(median(runs.map((r) => r.ms))), estTotalMs: Math.round(median(runs.map((r) => r.ms)) + runs[0].calls * GAP),
        slowest: `${runs[0].slowest.tool || ''} ${Math.round(runs[0].slowest.ms)} ms`, error: ok ? '' : (runs.find((r) => !r.ok)?.failed || 'a call failed') });
      log(task.id, style, ok ? 'ok' : 'FAILED', Math.round(median(runs.map((r) => r.ms))) + ' ms');
    }
  }

  // 6. report
  const pad = (s, n) => String(s).padEnd(n), num = (s, n) => String(s).padStart(n);
  console.log(`\nSqiril browser-action benchmark (${RUNS} run${RUNS > 1 ? 's' : ''} each, median; est. = browser time + calls x ${GAP} ms of model pause)\n`);
  console.log(pad('task', 16) + pad('style', 8) + num('calls', 6) + num('browser ms', 12) + num('est. total ms', 15) + '  slowest call / note');
  for (const r of results) console.log(pad(r.task, 16) + pad(r.style, 8) + num(r.calls, 6) + num(r.browserMs, 12) + num(r.estTotalMs, 15) + '  ' + (r.skipped ? r.slowest : r.ok ? r.slowest : 'FAILED: ' + r.error));
  console.log('\nbrowser ms is measured. est. total is an estimate: no model is involved here, and a real model\'s pauses differ per model and per step.');
  if (OUT) { fs.writeFileSync(OUT, JSON.stringify({ when: new Date().toISOString(), runs: RUNS, gapMs: GAP, base: 'local test site', results }, null, 2)); log('wrote', OUT); }
  await client.close().catch(() => {});
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}
main().catch((e) => { console.error('[bench] failed:', e.message); process.exit(2); });
