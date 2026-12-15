// Drive the browser with a locally installed coding agent (Claude Code, Codex, Antigravity, OpenCode or Gemini CLI) over MCP.
// Uses that tool's own login/subscription - Sqiril never holds an API key.
import { spawn, spawnSync, execFile } from 'node:child_process';
import { args as modelArgs } from './models.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMcpServer } from './mcp-server.js';
import { runApi } from './api-agent.js';
import { SYSTEM, historyBlock, recallFor } from './agent.js';
import { dbg } from '../base/debug.js';

// The agents Sqiril can run, and the command each one is started with.
export const PROVIDERS = {
  'claude-code': { cmd: 'claude', name: 'Claude Code' },
  codex: { cmd: 'codex', name: 'Codex' },
  antigravity: { cmd: 'agy', name: 'Antigravity' },
  opencode: { cmd: 'opencode', name: 'OpenCode' },
  gemini: { cmd: 'gemini', name: 'Gemini CLI' },
  api: { cmd: null, name: 'Model API' }, // no program: Sqiril calls an OpenAI-compatible chat API itself (api-agent.js)
};
import { resolveCommand, envFor, fitArg, killTree } from '../base/bin.js';
import { pathReady } from '../base/shell-path.js';
import { lockFile } from '../base/private-file.js';
import { defang } from '../safety/action-guard.js';
import * as siteKnowledge from '../sites/site-packs.js';
import * as apiDiscovery from './api-discovery.js';
import { load as loadSettings } from '../base/settings.js';
const run = (cmd, args) => new Promise((resolve) => { let r; try { r = resolveCommand(cmd, args); } catch { return resolve(false); } execFile(r.cmd, r.args, { timeout: 15000, env: envFor(r) }, (err, out) => resolve(!err)); });
const AGY_SERVER = 'sqiril-browser'; // Antigravity has no per-run MCP flag, so the server is added for the run and removed after

const NO_SHELL = 'Use ONLY the Sqiril tools (the "sqiril" MCP server) to do the task. To use the user\'s terminal call its run_command tool (the user approves each command); do not use any other shell, file or web tool.';

// Antigravity and OpenCode get the prompt as a command-line argument, which has a size limit (see fitArg in bin.js).
const ON_COMMAND_LINE = new Set(['antigravity', 'opencode', 'gemini']);
function fitCommandLine(head, history, memory, tail, emit, name) {
  const { text, note } = fitArg({ head, history, format: historyBlock, memory, tail });
  if (note) emit('status', `Long chat: ${note}, because ${name} takes its instructions on the command line, which has a size limit. Start a new chat (or use Claude Code or Codex) to keep everything.`);
  return text;
}

function lines(stream, onLine) {
  let buf = '';
  stream.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); } });
  stream.on('end', () => buf.trim() && onLine(buf));
}

// True when the message points at the page in front of the user, so reading it first saves a step.
const PAGE_WORDS = /\b(this|these|here|current|above|below|on (the )?(screen|page))\b|\b(summari[sz]e|tl;?dr|translate|explain|extract|fill( in| out)?|scroll|click|reply|proofread|highlight|compare)\b/i;
export function aboutThisPage(goal, url) {
  if (!/^https?:/i.test(url || '')) return false; // a blank tab, a new tab page or chrome:// has nothing to read
  return PAGE_WORDS.test(String(goal || ''));
}

let pureOk;
// Newer OpenCode versions can run without plugins (--pure). Asked once, only after a plugin failure.
function openCodeHasPure() {
  if (pureOk === undefined) {
    try { const r = resolveCommand('opencode', ['run', '--help']); pureOk = /--pure/.test(String(spawnSync(r.cmd, r.args, { encoding: 'utf8', timeout: 8000 }).stdout || '')); } catch { pureOk = false; }
  }
  return pureOk;
}

export async function runCli({ provider, model, goal, history = [], page, emit, confirm, signal, persona = '', deny = [], noMemory = false }) {
  const SYS = persona ? `${SYSTEM}\n\n${persona}` : SYSTEM; // the chosen agent's focus (Research, Work, Teach) goes after the base prompt
  const T = Date.now(); let lap = T; const stage = (n) => { const now = Date.now(); dbg(`[timing] before the agent: ${n} ${now - lap} ms (total ${now - T} ms)`); lap = now; };
  await pathReady(); // right after start-up the terminal's PATH may still be being read (shell-path.js)
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-'));
  stage('path+temp');
  const server = await startMcpServer({ page, confirm, emit, deny });
  stage('tool server');
  let host = ''; try { host = page.hostOf(page.wc.getURL()); } catch { /* no web page open */ }
  const memory = noMemory ? '' : await recallFor(goal, emit, host); // memory off for this chat: nothing from memory goes to the AI
  stage('memory lookup');
  // Claude Code and Codex read the prompt from stdin, so the current page goes in with it and the first step can act at once.
  // The others take the prompt on the command line, which has a length limit (small on Windows), so they ask for it.
  // The page is read up front only when the message is about it ("summarize this", "fill this form"). Otherwise the AI
  // gets just the open tabs' titles and addresses and decides: read this page, go to another site, or use no page at all.
  let url = '', tabs = '';
  try { url = page.wc.getURL(); } catch { /* no tab */ }
  try { tabs = defang(page.listTabs()); } catch { /* Chrome not connected */ }
  // A saved flow that fits the request goes in with it, so the AI starts on step 1 instead of spending a turn on read_flow.
  let flow = '', flowHere = false, flowMeta = null;
  let finalText = ''; const rawEmit = emit; emit = (k, ...a) => { if (k === 'final') finalText = String(a[0] || ''); return rawEmit(k, ...a); };
  try {
    const f = siteKnowledge.findFlows(url, goal);
    let best = f.here[0] || f.other[0];
    const site = String(best?.host || host || '').replace(/^(www|web|app|m)\./, '').split('.')[0];
    const named = site.length > 2 && new RegExp(`\\b${site.replace(/[^\w-]/g, '')}\\b`, 'i').test(goal); // "…on whatsapp"
    if (best && best.enabled !== false && (best.score >= 0.5 || (named && best.score >= 0.34))) {
      // The flow's site is open in another tab: go to it now, in code, rather than spend a turn on switch_tab.
      if (best.host && page.hostOf(url) !== best.host) {
        try {
          await page.browser.sync?.();
          const i = (page.browser.listTabs?.() || []).findIndex((t) => { try { return new URL(t.url).hostname === best.host; } catch { return false; } });
          if (i >= 0) { await page.switchTab(i); url = page.wc.getURL(); tabs = defang(page.listTabs()); }
        } catch { /* the AI switches or navigates itself */ }
      }
      flowHere = !best.host || page.hostOf(url) === best.host;
      const at = best.host ? `https://${best.host}/` : url;
      const keys = (Array.isArray(best.inputs) ? best.inputs : String(best.inputs || '').split(/[,\s]+/)).map((k) => String(k).replace(/[^\w-]/g, '')).filter(Boolean);
      // The text is here so the AI knows the whole flow, but the plain steps should run in code: that is the point of run_flow, and without this line the AI just does them one tool call at a time.
      const how = `\n\nRun it with run_flow first: {"name":"${best.name}","inputs":{${keys.map((k) => `"${k}":"<value from the request>"`).join(',')}}}. Its plain steps (going to a page, clicks, typing) run at once in code, and it tells you which step to carry on from; then do the rest yourself.`;
      flow = `\n\nThis saved flow fits the request, already read for you (no need to call read_flow; ${!flowHere ? `the site is ${best.host}: switch to its tab if one is open, otherwise navigate there` : 'it is for this site'}):\n${siteKnowledge.readFlow(at, best.name)}${how}`;
      flowMeta = { name: best.name, host: best.host || host, keys: (Array.isArray(best.inputs) ? best.inputs : String(best.inputs || '').split(/[,\s]+/)).map((k) => String(k).replace(/[^\w-]/g, '')).filter(Boolean) };
    }
  } catch (e) { dbg(`[flow] lookup failed: ${e.message}`); }
  dbg(flowMeta ? `[flow] using "${flowMeta.name}" on ${flowMeta.host}` : flow ? '' : '[flow] no saved flow fits this request');
  // A connected API for this site is worth knowing before the first click. Local lookups only: no network, no delay.
  let apiNote = '';
  try {
    const h = apiDiscovery.hostOf(page.hostOf(url)); // '' for localhost, addresses and non-sites
    const k = h ? apiDiscovery.knownFor(h) : null;
    const c = h ? apiDiscovery.cached(h) : null;
    if (k?.connected) apiNote = `\n\n<site_api>${k.name} is connected (id "${k.id}"): use api_request with connector "${k.id}" instead of the website where it can do the job.</site_api>`;
    else if (c?.found?.length) apiNote = `\n\n<site_api>An earlier look found public API material for ${h} (${c.found.map((f) => f.kind).join(', ')}). Call find_api for the details if the task could use it; it answers from its saved copy.</site_api>`;
    else if (!c && h && !flowHere) apiNote = `\n\n<site_api>Not checked yet: call find_api for ${h} in the same reply as your first page action.</site_api>`;
  } catch { /* no hint */ }
  stage('tabs + flow');
  let first = '';
  if ((provider === 'claude-code' || provider === 'codex' || provider === 'api') && (flowHere || aboutThisPage(goal, url))) { try { first = await page.snapshot(); } catch { /* no readable page: the AI calls snapshot */ } }
  stage('page read');
  const tail = `Goal (the user's latest message): ${goal}${flow}${apiNote}\n\n${first
    ? `This is the current page, read just now (the same as the snapshot tool returns), so act on it directly; only call snapshot again if you need a fresh look without acting:\n${first}`
    : `${tabs ? `Open tabs (* = active), titles and addresses only:\n<tabs>\n${tabs}\n</tabs>\n` : ''}The current page has NOT been read. Decide from the goal and the address: call snapshot only if the goal needs what is on this page; if it is about another site, navigate there directly; if it needs no web page (a question you can answer, memory, files, a connector), do not touch the browser.`}`;
  const prompt = ON_COMMAND_LINE.has(provider) ? fitCommandLine(`${SYS}\n\n${NO_SHELL}\n\n`, history, memory, tail, emit, PROVIDERS[provider].name) : `${historyBlock(history)}${memory}${tail}`;
  if (provider === 'api') {
    try { await runApi({ cfg: loadSettings(), system: `${SYS}\n\n${NO_SHELL}`, prompt, server, emit, signal }); }
    finally { await server.close(); fs.rmSync(work, { recursive: true, force: true }); }
    return;
  }
  let cmd, args, env = { ...process.env };

  if (provider === 'claude-code') {
    const cfg = path.join(work, 'mcp.json'); // token in a 0600 file, not on the command line
    fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { sqiril: { type: 'http', url: server.url, headers: { Authorization: `Bearer ${server.token}` } } } }), { mode: 0o600 });
    lockFile(cfg);
    cmd = 'claude';
    args = ['-p', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--disable-slash-commands',
      '--tools', '', // no built-in tools; the only shell is Sqiril's approval-gated run_command
      '--strict-mcp-config', '--mcp-config', cfg, '--allowedTools', 'mcp__sqiril__*',
      '--append-system-prompt', `${SYS}\n\n${NO_SHELL}`];
    const speed = loadSettings().speed || 'fast'; // browsing steps rarely need deep reasoning: low effort answers much sooner
    args.push('--effort', speed === 'thorough' ? 'high' : speed === 'balanced' ? 'medium' : 'low');
  } else if (provider === 'codex') {
    env.SQIRIL_MCP_TOKEN = server.token;
    cmd = 'codex';
    args = ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '-C', work, '-s', 'read-only',
      '-c', `mcp_servers.sqiril.url="${server.url}"`,
      '-c', 'mcp_servers.sqiril.bearer_token_env_var="SQIRIL_MCP_TOKEN"',
      // Non-interactive runs can't ask Codex's own approval question, so pre-approve ONLY the sqiril tools.
      // Sensitive actions are still gated by Sqiril's own confirm_with_user dialog; shell stays read-only sandboxed.
      '-c', 'mcp_servers.sqiril.default_tools_approval_mode="approve"',
      '-'];
  } else if (provider === 'antigravity') {
    // Added for this run only (the secret changes every run) and removed in `finally`.
    await run('agy', ['mcp', 'remove', AGY_SERVER]);
    if (!(await run('agy', ['mcp', 'add', '--header', `Authorization: Bearer ${server.token}`, AGY_SERVER, server.url]))) { await server.close(); fs.rmSync(work, { recursive: true, force: true }); return emit('error', 'Could not set up Antigravity. Is "agy" installed and signed in?'); }
    cmd = 'agy';
    // Headless mode auto-denies everything not allowed here, so only the sqiril tools can run; its shell and file tools stay blocked.
    args = ['-p', `${SYS}\n\n${NO_SHELL}\n\n${prompt}`, '--output-format', 'stream-json', '--sandbox', '--settings', JSON.stringify({ permissions: { allow: [`mcp(${AGY_SERVER}/*)`] } })];
  } else if (provider === 'opencode') {
    cmd = 'opencode';
    // Config goes in the environment (not on the command line). Everything except the sqiril tools is denied.
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify({
      mcp: { sqiril: { type: 'remote', url: server.url, headers: { Authorization: `Bearer ${server.token}` }, enabled: true } },
      permission: { bash: 'deny', edit: 'deny', webfetch: 'deny', external_directory: 'deny' },
    });
    args = ['run', '--format', 'json', `${SYS}\n\n${NO_SHELL}\n\n${prompt}`];
  } else if (provider === 'gemini') {
    // Gemini CLI reads .gemini/settings.json from its working folder (this run's private folder). The token sits in a 0600 file.
    // tools.core is an allowlist: only the sqiril tools (mcp_sqiril_*) exist, so its shell, file and web tools are not offered at all.
    // (An empty list would remove the MCP tools too, and a system settings file is ignored unless root owns it.)
    const dir = path.join(work, '.gemini'); fs.mkdirSync(dir);
    const cfg = path.join(dir, 'settings.json');
    fs.writeFileSync(cfg, JSON.stringify({
      mcpServers: { sqiril: { httpUrl: server.url, headers: { Authorization: `Bearer ${server.token}` }, trust: true } }, // Sqiril asks the user itself before anything sensitive
      mcp: { allowed: ['sqiril'] },
      tools: { core: ['mcp_sqiril_*'] },
      general: { enableAutoUpdate: false, checkForUpdates: false },
      telemetry: { enabled: false },
    }), { mode: 0o600 });
    lockFile(cfg);
    env.GEMINI_CLI_TRUST_WORKSPACE = 'true'; // this private folder is trusted, or its settings would be skipped
    cmd = 'gemini';
    args = ['-p', `${SYS}\n\n${NO_SHELL}\n\n${prompt}`, '--output-format', 'stream-json'];
  } else throw new Error(`Unknown provider ${provider}`);

  args.push(...modelArgs(provider, model)); // after the prompt-bearing args; flags are order-independent
  const stdinText = provider === 'codex' ? `${SYS}\n\n${NO_SHELL}\n\n${prompt}` : provider === 'claude-code' ? prompt : '';

  try {
   for (let attempt = 0; attempt < 2; attempt++) {
    let retry = false;
    if (signal.aborted) { emit('status', 'Stopped.'); return; } // Stop was pressed while the run was being set up: do not start the agent at all
    await new Promise((resolve) => {
      const r0 = resolveCommand(cmd, args);
      const t0 = Date.now(); let firstOut = 0;
      const child = spawn(r0.cmd, r0.args, { cwd: work, env: envFor(r0, env), stdio: ['pipe', 'pipe', 'pipe'] });
      const stop = () => {
        killTree(child); // on Windows the whole tree, or the agent's own children keep running
        // an agent that is busy may not act on the polite request: make sure it is gone after a few seconds
        const t = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) killTree(child, { signal: 'SIGKILL' }); }, 3000);
        child.once('close', () => clearTimeout(t));
      };
      signal.addEventListener('abort', stop, { once: true });
      if (signal.aborted) stop();
      let sawFinal = false, stderr = '';
      const oc = { text: '', err: '' };
      const gm = { text: '' };

      child.on('error', (e) => { emit('error', e.code === 'ENOENT' ? `"${cmd}" was not found on PATH. Install it and sign in, then try again.` : String(e)); resolve(); });
      child.stderr.on('data', (d) => { stderr += d; });
      child.on('close', (code) => {
        signal.removeEventListener('abort', stop);
        if (provider === 'opencode' && !signal.aborted && oc.text.trim()) { sawFinal = true; emit('final', oc.text.trim()); }
        if (provider === 'gemini' && !signal.aborted && !sawFinal && gm.text.trim()) { sawFinal = true; emit('final', gm.text.trim()); }
        if (signal.aborted) emit('status', 'Stopped.');
        else if (!sawFinal) {
          // A crashing plugin (often an old OpenCode with a plugin built for a newer one): try once more without plugins, if this OpenCode can.
          if (provider === 'opencode' && attempt === 0 && !firstOut && /is not a function|plugin/i.test(stderr) && openCodeHasPure()) {
            console.log('[opencode] a plugin failed to load; trying again without plugins');
            emit('status', 'An OpenCode plugin failed to load. Trying again without plugins…');
            args = [...args, '--pure']; retry = true; resolve(); return;
          }
          const hint = provider === 'gemini'
            ? (/auth|sign.?in|log.?in|credential|api key|GEMINI_API_KEY|not logged/i.test(stderr) ? '\nGemini CLI is not signed in. In a terminal run "gemini" once and sign in (or set GEMINI_API_KEY), then try again.' : '')
            : provider !== 'opencode' ? '' : /refresh tokens?|auth login|reauthenticate|not authenticated|unauthorized/i.test(stderr + ' ' + oc.err)
            ? '\nOpenCode needs you to sign in again. In a terminal run "opencode auth login", then try again.'
            : /is not a function|plugin/i.test(stderr)
              ? '\nOpenCode failed while loading a plugin (see "plugin" in ~/.config/opencode/opencode.json). This usually means the plugin is newer than your OpenCode: run "opencode upgrade", or pin the plugin to an older version (for example opencode-antigravity-auth@1.6.0). Then try again.' : '';
          emit('error', `${cmd} exited (${code}) without an answer.${stderr ? '\n' + stderr.trim().slice(-600) : ''}${hint}`);
        }
        resolve();
      });

      lines(child.stdout, (line) => {
        let ev; try { ev = JSON.parse(line); } catch { return; }
        if (!firstOut) { firstOut = Date.now(); dbg(`[timing] ${cmd} started in ${firstOut - t0} ms`); }
        if (provider === 'claude-code' && ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
          const blocks = ev.message.content, acting = blocks.some((b) => b.type === 'tool_use');
          for (const b of blocks) {
            if (b.type === 'thinking' && b.thinking?.trim()) emit('thinking', b.thinking.trim());
            else if (b.type === 'text' && acting && b.text?.trim()) emit('thinking', b.text.trim());
          }
        } else if (provider === 'codex' && ev.type === 'item.completed' && ev.item?.type === 'reasoning' && ev.item.text?.trim()) {
          emit('thinking', ev.item.text.trim());
        } else if (provider === 'claude-code' && ev.type === 'result') {
          sawFinal = true;
          const u = ev.usage || {};
          dbg(`[timing] ${cmd} done in ${Date.now() - t0} ms: ${ev.num_turns ?? '?'} model turns, ${ev.duration_api_ms ?? '?'} ms waiting for the model`);
          emit('usage', JSON.stringify({ input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens, cost: ev.total_cost_usd }));
          ev.is_error ? emit('error', String(ev.result || 'Claude Code reported an error')) : emit('final', String(ev.result || ''));
        } else if (provider === 'codex' && ev.type === 'item.completed' && ev.item?.type === 'agent_message') {
          sawFinal = true; emit('final', ev.item.text);
        } else if (provider === 'codex' && ev.type === 'turn.completed' && ev.usage) {
          const cached = ev.usage.cached_input_tokens || 0; // Codex counts cached tokens inside input_tokens
          emit('usage', JSON.stringify({ input: Math.max((ev.usage.input_tokens || 0) - cached, 0), output: ev.usage.output_tokens, cacheRead: cached }));
        } else if (provider === 'codex' && ev.type === 'error') {
          emit('error', String(ev.message || line));
        } else if (provider === 'antigravity' && ev.event === 'result') {
          sawFinal = true;
          const r = ev.result || {}, u = r.usage || {};
          emit('usage', JSON.stringify({ input: u.input_tokens, output: (u.output_tokens || 0) + (u.thinking_tokens || 0), cacheRead: u.cache_read_tokens }));
          if (r.status !== 'SUCCESS') emit('error', String(r.error || r.response || `Antigravity ended with status ${r.status}`));
          else if (!String(r.response || '').trim()) emit('error', r.denied_actions?.length ? 'Antigravity was blocked from using the browser tools.' : 'Antigravity finished without an answer.');
          else emit('final', String(r.response).trim());
        } else if (provider === 'gemini') {
          // Text between tool calls is the model thinking aloud; the text after the last tool call is the answer.
          if (ev.type === 'message' && ev.role === 'assistant' && ev.content) gm.text += ev.content;
          else if (ev.type === 'tool_use') { if (gm.text.trim()) emit('thinking', gm.text.trim()); gm.text = ''; }
          else if (ev.type === 'result') {
            const st = ev.stats || {};
            emit('usage', JSON.stringify({ input: st.input_tokens, output: st.output_tokens, cacheRead: st.cached }));
            if (ev.status === 'error') { sawFinal = true; emit('error', String(ev.error?.message || 'Gemini CLI stopped with an error.')); }
            else if (gm.text.trim()) { sawFinal = true; emit('final', gm.text.trim()); }
            else { sawFinal = true; emit('error', 'Gemini CLI finished without an answer.'); }
          }
        } else if (provider === 'opencode') {
          // Text between tool calls is the model thinking aloud; the text after the last tool call is the answer.
          if (ev.type === 'text' && ev.part?.text) oc.text += ev.part.text;
          else if (ev.type === 'tool_use') { if (oc.text.trim()) emit('thinking', oc.text.trim()); oc.text = ''; }
          else if (ev.type === 'step_finish' && ev.part?.tokens) {
            const t = ev.part.tokens;
            emit('usage', JSON.stringify({ input: t.input, output: (t.output || 0) + (t.reasoning || 0), cacheRead: t.cache?.read, cacheWrite: t.cache?.write, cost: ev.part.cost || undefined }));
          } else if (ev.type === 'error') {
            sawFinal = true;
            const m = String(ev.error?.data?.message || ev.error?.message || ev.error?.name || line); oc.err = m;
            emit('error', /refresh tokens?|auth login|reauthenticate/i.test(m) ? `${m}\nOpenCode needs you to sign in again. In a terminal run "opencode auth login", then try again.` : m);
          }
        }
      });
      child.stdin.on('error', () => {});
      child.stdin.end(stdinText);
    });
    if (!retry) break;
   }
  } finally {
    if (provider === 'antigravity') await run('agy', ['mcp', 'remove', AGY_SERVER]);
    await server.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}
