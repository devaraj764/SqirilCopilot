#!/usr/bin/env node
// Does the Copilot get real browser tasks right, how many steps and how long does it take, and how often does a tool fail on the way?
//
//   SQIRIL_EVAL_PROVIDER=claude-code node scripts/agent-eval.mjs [--only form,upload] [--runs 1] [--out results.json] [--keep]
//
// It starts a throwaway core (own data folder and ports), a throwaway headless Chromium with the extension, and a small local test site that
// keeps what was done to it. Then each task is given to the real Copilot through the control-panel socket (agent:run), exactly as a person
// would type it, with the coding agent or Model API you name. A task passes when the SITE says the thing was done (a form was received, a
// setting saved) or the answer holds the right figure: what the Copilot claims is not trusted. Approval cards are answered "allow once";
// questions to the user are answered with a fixed line and counted, because asking when it did not need to is a failure too.
//
// Needs a model, so it uses real tokens: one run of the default tasks is roughly a million. Nothing here touches ~/.sqiril-copilot
// (the coding agent signs in with its own credentials, as it always does).
//   SQIRIL_EVAL_PROVIDER   claude-code, codex, gemini ... (a coding agent already signed in)     SQIRIL_EVAL_MODEL   optional
//   SQIRIL_EVAL_URL + SQIRIL_EVAL_MODEL + SQIRIL_EVAL_KEY   an OpenAI-compatible Model API instead
//   BENCH_CHROME           a Chromium that still accepts Extensions.loadUnpacked (default: Playwright's, if installed)
import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : (process.argv[i + 1]?.startsWith('--') || process.argv[i + 1] === undefined ? true : process.argv[i + 1]); };
const ONLY = arg('only', '') === true ? [] : String(arg('only', '')).split(',').filter(Boolean);
const RUNS = Math.max(1, Number(arg('runs', 1)) || 1);
const OUT = arg('out', '');
const KEEP = arg('keep', false) === true;
const TASK_TIMEOUT = Number(process.env.SQIRIL_EVAL_TIMEOUT_MS) || 300000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.error('[agent-eval]', ...a);

// ---------------------------------------------------------------- the local test site, which remembers what was done to it
const state = { submitted: null, settings: null, uploaded: null };
const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body style="font:16px system-ui;margin:2rem">${body}</body></html>`;
function site(req, res) {
  const u = new URL(req.url, 'http://x'), p = u.pathname;
  const send = (html) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(html);
  const json = (o) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(o));
  let m;
  if (req.method === 'POST' && p === '/api/submit') { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { try { state.submitted = JSON.parse(b); } catch { state.submitted = { raw: b }; } json({ ok: true }); }); return; }
  if (req.method === 'POST' && p === '/api/settings') { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { try { state.settings = JSON.parse(b); } catch { state.settings = { raw: b }; } json({ ok: true }); }); return; }
  if (req.method === 'POST' && p === '/api/upload') { state.uploaded = { name: u.searchParams.get('name'), size: Number(u.searchParams.get('size')) }; return json({ ok: true }); }
  if ((m = /^\/item\/(\d+)$/.exec(p))) { const n = +m[1]; return send(page(`Item ${n}`, `<h1>Item ${n}</h1><p>Price: $${n}9.99</p><p>A plain page about item ${n}.</p><a href="/search">Back to the catalogue</a>`)); }
  if ((m = /^\/app\/(\d+)$/.exec(p))) { const n = +m[1]; return send(page(`App ${n}`, `<div id="root"></div><div style="height:12px;margin-top:40px;background:#eee">Loading more...</div><script>setTimeout(()=>{document.getElementById('root').innerHTML='<h1>Report ${n}</h1><p>Total: ${n}42</p><button>Refresh</button>'},600)</script>`)); }
  if (p === '/form') return send(page('Sign up', `<h1>Sign up</h1><form id="f"><p><label>Name <input id="n"></label></p><p><label>Email <input id="e" type="email"></label></p><p><label>City <input id="c"></label></p><p><label>Notes <textarea id="t"></textarea></label></p><button type="submit">Submit</button></form><p id="out"></p>
    <script>document.getElementById('f').addEventListener('submit',async e=>{e.preventDefault();const b={name:n.value,email:document.getElementById('e').value,city:c.value,notes:t.value};await fetch('/api/submit',{method:'POST',body:JSON.stringify(b)});document.getElementById('out').textContent='Thanks, '+b.name})</script>`));
  if (p === '/search') return send(page('Catalogue', `<h1>Catalogue</h1><label>Search <input id="q"></label><ul id="r"></ul><script>const q=document.getElementById('q');q.addEventListener('keydown',e=>{if(e.key==='Enter'){const v=q.value.toLowerCase();document.getElementById('r').innerHTML=[1,2,3,4,5,6,7,8,9,10].filter(n=>('item '+n).includes(v)).map(n=>'<li><a href="/item/'+n+'">Item '+n+'</a></li>').join('')}})</script>`));
  if (p === '/settings') return send(page('Settings', `<h1>Settings</h1><form id="f"><p><label>Theme <select id="th"><option>Light</option><option>Dark</option><option>Solarized</option></select></label></p>
    <p><label><input type="checkbox" id="em"> Email me product news</label></p><p>Plan: <label><input type="radio" name="plan" value="free" checked> Free</label> <label><input type="radio" name="plan" value="pro"> Pro</label></p><button type="submit">Save settings</button></form><p id="out"></p>
    <script>document.getElementById('f').addEventListener('submit',async e=>{e.preventDefault();const b={theme:th.value,email:em.checked,plan:document.querySelector('input[name=plan]:checked').value};await fetch('/api/settings',{method:'POST',body:JSON.stringify(b)});document.getElementById('out').textContent='Saved'})</script>`));
  if (p === '/upload') return send(page('Upload', `<h1>Upload a document</h1><p><input type="file" id="f"></p><p id="out"></p><script>document.getElementById('f').addEventListener('change',async e=>{const f=e.target.files[0];await fetch('/api/upload?name='+encodeURIComponent(f.name)+'&size='+f.size,{method:'POST'});document.getElementById('out').textContent='Received '+f.name})</script>`));
  res.writeHead(404).end('not found');
}

// ---------------------------------------------------------------- the tasks: what to ask, and how the SITE (not the Copilot) says it went
const has = (t, ...xs) => xs.every((x) => String(t || '').toLowerCase().includes(String(x).toLowerCase()));
let UPLOAD_FILE = '';
const TASKS = (base) => [
  { id: 'form', goal: `Open ${base}/form and sign up with the name Ada Lovelace, the email ada@example.org, the city London and the note "Please call after 5". Submit it.`, ok: () => state.submitted?.name === 'Ada Lovelace' && state.submitted?.email === 'ada@example.org' && state.submitted?.city === 'London' && /call after 5/i.test(state.submitted?.notes || '') },
  { id: 'search-read', goal: `Open ${base}/search, look for "item 7", open it and tell me its price.`, ok: (a) => has(a, '79.99') },
  { id: 'sum-three', goal: `Open the pages ${base}/item/3, ${base}/item/5 and ${base}/item/8, read each price, and tell me the total of the three prices.`, ok: (a) => has(a, '189.97') },
  { id: 'app-wait', goal: `Open ${base}/app/3 and tell me the Total shown in the report.`, ok: (a) => has(a, '342') },
  { id: 'settings', goal: `Open ${base}/settings, set the theme to Dark, turn on "Email me product news", choose the Pro plan and save the settings.`, ok: () => state.settings?.theme === 'Dark' && state.settings?.email === true && state.settings?.plan === 'pro' },
  { id: 'upload', goal: () => `Open ${base}/upload and upload the file ${UPLOAD_FILE} to it.`, ok: () => state.uploaded?.name === path.basename(UPLOAD_FILE) },
];
const resetState = () => { state.submitted = null; state.settings = null; state.uploaded = null; };

// ---------------------------------------------------------------- the rig: a throwaway core and a Chromium with the extension (as scripts/bench.mjs does)
function chromePath() {
  if (process.env.BENCH_CHROME) return process.env.BENCH_CHROME;
  const dir = path.join(os.homedir(), '.cache', 'ms-playwright');
  const found = fs.existsSync(dir) ? fs.readdirSync(dir).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse() : [];
  for (const d of found) { const c = path.join(dir, d, 'chrome-linux64', 'chrome'); if (fs.existsSync(c)) return c; }
  throw new Error('No Chromium found. Set BENCH_CHROME=/path/to/chromium.');
}
class Pipe {
  constructor(child) { this.n = 0; this.w = new Map(); this.buf = ''; this.out = child.stdio[3];
    child.stdio[4].on('data', (d) => { this.buf += d; let i; while ((i = this.buf.indexOf('\0')) >= 0) { const m = JSON.parse(this.buf.slice(0, i)); this.buf = this.buf.slice(i + 1);
      const w = m.id && this.w.get(m.id); if (w) { this.w.delete(m.id); m.error ? w.rej(new Error(m.error.message)) : w.res(m.result); } } }); }
  send(method, params = {}, sessionId) { const id = ++this.n; return new Promise((res, rej) => { this.w.set(id, { res, rej }); this.out.write(JSON.stringify({ id, method, params, sessionId }) + '\0'); }); }
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

async function main() {
  const provider = process.env.SQIRIL_EVAL_PROVIDER || '', url = process.env.SQIRIL_EVAL_URL || '', model = process.env.SQIRIL_EVAL_MODEL || '', key = process.env.SQIRIL_EVAL_KEY || '';
  if (!provider && !url) { console.log('Set SQIRIL_EVAL_PROVIDER (a coding agent already signed in) or SQIRIL_EVAL_URL + SQIRIL_EVAL_MODEL + SQIRIL_EVAL_KEY.'); process.exit(2); }
  const { default: WebSocket } = await import('ws');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-agent-eval-'));
  const dataDir = path.join(tmp, 'data'); fs.mkdirSync(dataDir);
  UPLOAD_FILE = path.join(tmp, 'cv-ada.txt'); fs.writeFileSync(UPLOAD_FILE, 'Ada Lovelace, mathematician.\n');
  const token = crypto.randomBytes(24).toString('hex');
  const procs = []; let siteServer;
  const cleanup = () => { for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* gone */ } } try { siteServer?.close(); } catch { /* gone */ } if (!KEEP) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ } } };
  process.on('exit', cleanup); process.on('SIGINT', () => process.exit(130));

  siteServer = http.createServer(site); await new Promise((r) => siteServer.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${siteServer.address().port}`;

  const port = 20000 + Math.floor(Math.random() * 20000), mcpPort = port + 1;
  const env = { ...process.env, SQIRIL_DATA: dataDir, SQIRIL_TOKEN: token, SQIRIL_PORT: String(port), SQIRIL_MCP_PORT: String(mcpPort), SQIRIL_NO_KEYCHAIN: '1' };
  const settingsJs = path.join(ROOT, 'packages/core/lib/base/settings.js');
  const conf = { onboarded: true, learnFromChats: false, saveResearch: false, ...(url ? { provider: 'api', apiConnections: [{ id: 'eval', name: 'eval', url, model }], apiKeys: { eval: key }, apiActive: 'eval' } : { provider, models: model ? { [provider]: model } : {} }) };
  execFileSync(process.execPath, ['--input-type=module', '-e', `import * as s from ${JSON.stringify(settingsJs)}; await s.save(${JSON.stringify(conf)});`], { env, stdio: 'inherit' });
  fs.writeFileSync(path.join(dataDir, 'timing.on'), '');
  const core = spawn(process.execPath, [path.join(ROOT, 'packages/core/server.js')], { env, stdio: ['ignore', 'ignore', 'inherit'] }); procs.push(core);
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/status`, { headers: { authorization: `Bearer ${token}` } })).ok) break; } catch { /* starting */ } await sleep(200); }

  const extDir = path.join(tmp, 'extension'); fs.cpSync(path.join(ROOT, 'apps/extension'), extDir, { recursive: true });
  if (!fs.existsSync(path.join(extDir, 'panel', 'sidepanel.html'))) { fs.mkdirSync(path.join(extDir, 'panel'), { recursive: true }); fs.writeFileSync(path.join(extDir, 'panel', 'sidepanel.html'), '<!doctype html><title>stub</title>'); }
  const chrome = spawn(chromePath(), ['--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--headless=new', '--no-sandbox', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${path.join(tmp, 'profile')}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] }); procs.push(chrome);
  const cdp = new Pipe(chrome);
  const { id: extId } = await cdp.send('Extensions.loadUnpacked', { path: extDir });
  let sw; for (let i = 0; i < 50 && !sw; i++) { const { targetInfos } = await cdp.send('Target.getTargets'); sw = targetInfos.find((t) => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${extId}/`)); if (!sw) await sleep(200); }
  if (!sw) throw new Error('The extension did not start');
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: sw.targetId, flatten: true });
  await cdp.send('Runtime.evaluate', { expression: `chrome.storage.local.set({ token: ${JSON.stringify(token)}, port: ${port} })`, awaitPromise: true }, sessionId);
  let linked = false; for (let i = 0; i < 60 && !linked; i++) { try { linked = (await (await fetch(`http://127.0.0.1:${port}/status`, { headers: { authorization: `Bearer ${token}` } })).json()).chrome; } catch { /* retry */ } if (!linked) await sleep(250); }
  if (!linked) throw new Error('The extension did not connect to the core');

  // the control-panel socket: calls out, events in
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ui?token=${token}`, { headers: { origin: `http://127.0.0.1:${port}` } });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  let seq = 0; const waiting = new Map(); let sink = null;
  const rpc = (ch, ...args) => new Promise((res, rej) => { const id = ++seq; waiting.set(id, { res, rej }); ws.send(JSON.stringify({ type: 'rpc', id, ch, args })); });
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(String(raw)); } catch { return; }
    if (m.type === 'rpc-result') { const w = waiting.get(m.id); if (w) { waiting.delete(m.id); m.error ? w.rej(new Error(m.error)) : w.res(m.result); } return; }
    if (m.type === 'push' && m.ch === 'agent:event') sink?.(m.data);
  });
  log(`rig ready: core ${port}, site ${base}, ${url ? `api ${new URL(url).host} ${model}` : `${provider}${model ? ' ' + model : ''}`}`);

  const tasks = TASKS(base).filter((t) => !ONLY.length || ONLY.some((o) => t.id.includes(o)));
  const results = [];
  for (const t of tasks) for (let run = 1; run <= RUNS; run++) {
    resetState();
    const goal = typeof t.goal === 'function' ? t.goal() : t.goal;
    const ev = { kinds: {}, asked: 0, approvals: 0, errors: [], final: '', state: '' };
    const done = new Promise((resolve) => {
      sink = (m) => {
        ev.kinds[m.kind] = (ev.kinds[m.kind] || 0) + 1;
        if (m.kind === 'approval') { try { const j = JSON.parse(m.text); if (j.question) { ev.asked++; rpc('approval:reply', j.id, 'Use your best judgment and go ahead; do not ask again.').catch(() => {}); } else { ev.approvals++; rpc('approval:answer', j.id, 'once').catch(() => {}); } } catch { /* not a card */ } }
        if (m.kind === 'final') ev.final = String(m.text || '');
        if (m.kind === 'error') ev.errors.push(String(m.text || '').slice(0, 200));
        if (m.kind === 'state') { try { const s = JSON.parse(m.text).state; if (['done', 'not_done', 'stopped'].includes(s)) { ev.state = s; resolve(); } } catch { /* not a state */ } }
        if (m.kind === 'error' && /already running|not connected|Unknown agent/i.test(String(m.text))) resolve();
      };
    });
    const t0 = Date.now();
    await rpc('agent:run', goal, [], 'general', {}).catch((e) => ev.errors.push(String(e.message || e)));
    const finished = await Promise.race([done.then(() => true), sleep(TASK_TIMEOUT).then(() => false)]);
    if (!finished) { await rpc('agent:stop').catch(() => {}); ev.state = 'timed out'; await sleep(1500); }
    const ms = Date.now() - t0;
    let ok = false; try { ok = !!t.ok(ev.final); } catch { ok = false; }
    results.push({ id: t.id, run, ok, ms, state: ev.state, tools: 0, toolFails: 0, asked: ev.asked, approvals: ev.approvals, errors: ev.errors, answer: ev.final.slice(0, 160) });
  }
  // tokens and cost come from the core's own timeline of the runs
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(path.join(dataDir, 'sqiril.db'), { readOnly: true });
    const rows = db.prepare('SELECT id, steps, failed, tokens, cost, input, output, cache_read, cache_write, turns FROM task_runs ORDER BY started').all();
    const ev = db.prepare("SELECT count(*) AS n, coalesce(sum(ok = 0), 0) AS bad, coalesce(sum(ms), 0) AS ms FROM task_events WHERE task = ? AND kind = 'tool'");
    results.forEach((r, i) => { if (rows[i]) { const e = ev.get(rows[i].id); Object.assign(r, { tools: e.n, toolFails: e.bad, toolMs: e.ms, tokens: rows[i].tokens, cost: rows[i].cost, input: rows[i].input, output: rows[i].output, cacheRead: rows[i].cache_read, cacheWrite: rows[i].cache_write, turns: rows[i].turns }); } });
    db.close();
  } catch (e) { log('no token counts:', e.message); }
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.id}${RUNS > 1 ? ' #' + r.run : ''}  ${(r.ms / 1000).toFixed(1)}s · ${r.tools} tool calls${r.toolFails ? ` (${r.toolFails} failed)` : ''}${r.tokens ? ` · ${r.tokens.toLocaleString('en')} tokens${r.cacheRead || r.input ? ` (${r.turns ? r.turns + ' model turns, ' : ''}${Math.round((r.cacheRead / r.tokens) * 100)}% re-read from cache, ${r.cacheWrite.toLocaleString('en')} written to it, ${r.input.toLocaleString('en')} new, ${r.output.toLocaleString('en')} out${r.cost ? `, $${r.cost.toFixed(3)}` : ''})` : ''}` : ''}${r.asked ? ` · asked you ${r.asked}x` : ''}${r.approvals ? ` · ${r.approvals} approvals` : ''}${r.ok ? '' : `\n        state: ${r.state || '-'}  answer: ${r.answer || '(none)'}${r.errors.length ? '\n        error: ' + r.errors[0] : ''}`}`);
  const pass = results.filter((r) => r.ok).length;
  console.log(`\n${pass}/${results.length} passed · median ${(median(results.map((r) => r.ms)) / 1000).toFixed(1)}s · median ${median(results.map((r) => r.tools))} tool calls · tool failures ${results.reduce((n, r) => n + r.toolFails, 0)} · asked the user ${results.reduce((n, r) => n + r.asked, 0)}x${results.some((r) => r.tokens) ? ` · tokens ${results.reduce((n, r) => n + (r.tokens || 0), 0).toLocaleString('en')}` : ''}`);
  if (OUT && OUT !== true) fs.writeFileSync(OUT, JSON.stringify({ provider: provider || url, model, results }, null, 1));
  ws.close(); cleanup(); process.exit(0);
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch((e) => { console.error(e); process.exit(1); });
